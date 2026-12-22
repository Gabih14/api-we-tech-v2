import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { CheckoutWgV3Service } from '../../checkout-wg-v3/checkout-wg-v3.service';
import type { SolicitudCotizacionWgV3 } from '../../checkout-wg-v3/checkout-wg-v3.types';
import { CheckoutWgIntentoService } from '../checkout-wg-intento.service';
import { CheckoutWgReservaService } from '../checkout-wg-reserva.service';
import type {
  PresupuestoCongeladoWg,
  SolicitudIntentoPresupuestoWg,
} from '../checkout-wg.types';
import { reservado, ReservaWgSimulada } from './reserva-wg-simulada';

/**
 * Ensayo V3 -> V4 contra una base `back` de prueba. Catalogo, ruta, tarifa,
 * cupon y WG son ficticios y sin red. Escribe solo intentos con prefijo test-.
 *
 * - `exercise`: deja un intento reservado, uno incierto y uno con el proceso
 *   caido durante el envio, y devuelve la evidencia para la otra fase.
 * - `restart`: en otro proceso, comprueba replay y recupera ambos sin otro ALTA.
 */
export type EvidenciaV4 = {
  owner: string;
  casos: Record<
    'reservado' | 'incierto' | 'caido',
    { clave: string; body: SolicitudIntentoPresupuestoWg; id: string }
  >;
};

const venceEn = () => new Date(Date.now() + 15 * 60_000).toISOString();

function cotizaciones() {
  const variante = {
    id: 'TEST-V4',
    idPadre: null,
    disponibilidadConfirmada: true,
    comercialWg: {
      descripcion: 'Producto de ensayo. Peso neto: 1 kg',
      visible: true,
      esPadre: false,
      discontinuado: false,
      disponibleWeb: 50,
      precios: {
        MINORISTA: {
          precio: '100.0050',
          moneda: 'PES',
          fiscal: { alicuota: { estado: 'valido', valor: '21.00' } },
        },
      },
    },
  };
  return new CheckoutWgV3Service(
    {
      esWg: () => true,
      leer: () =>
        Promise.resolve([{ grupo: 'REPUESTOS', variantes: [variante] }]),
    } as never,
    {} as never,
    {
      getVerifiedDistanceToDestination: () =>
        Promise.resolve({
          destinationResolved: 'Calle de ensayo 100, Mendoza',
          raw: { distance: { value: 10_500 } },
        }),
    } as never,
    {
      cotizarEnvio: () =>
        Promise.resolve({ moneda: 'PES', costoTotalExacto: '1500.00' }),
    } as never,
    {
      validarUsoCupon: () => Promise.resolve(),
      resolverPorcentajePorModalidad: () =>
        Promise.resolve({ porcentajeAplicado: 10, categoriaAplicable: null }),
    } as never,
    {} as never,
  );
}

const compra = (): SolicitudCotizacionWgV3 => ({
  version: 1,
  productos: [{ sku: 'TEST-V4', cantidad: 3 }],
  medio: 'online',
  factura: 'A',
  documento: { tipo: 'CUIT', numero: '20123456789' },
  codigoCupon: 'ENSAYO',
  entrega: {
    modo: 'shipping',
    revision: 1,
    pin: { latitud: '-32.9', longitud: '-68.8' },
    direccion: {
      calle: 'Calle de ensayo',
      numero: '100',
      sinNumero: false,
      localidad: 'Mendoza',
      departamento: 'Capital',
      provincia: 'Mendoza',
      pais: 'AR',
      codigoPostal: '5500',
    },
  },
});

/** Orden de claves estable: MySQL JSON no conserva el original. */
const canonico = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : x,
  );

export async function ensayoFlujoV4(
  fase: 'exercise' | 'restart',
  [a, b]: DataSource[],
  evidencia: EvidenciaV4 | null,
): Promise<{ resumen: string; evidencia?: EvidenciaV4 }> {
  const intentosA = new CheckoutWgIntentoService(a);
  const intentosB = new CheckoutWgIntentoService(b);
  const wg = new ReservaWgSimulada(venceEn());
  const v3 = cotizaciones();
  const servicioA = new CheckoutWgReservaService(v3, intentosA, wg);
  const servicioB = new CheckoutWgReservaService(v3, intentosB, wg);

  if (fase === 'restart') {
    assert(evidencia, 'Falta la evidencia de exercise');
    const { owner, casos } = evidencia;
    // Leases de la reserva caida y del pago iniciado: vencen con el reloj MySQL.
    for (let i = 0; ; i++) {
      const caido = await servicioB.consultar(owner, casos.caido.id);
      const pago = await servicioB.consultar(owner, casos.reservado.id);
      if (
        caido.estado === 'RESERVA_INCIERTA' &&
        pago.estado === 'PAGO_INCIERTO'
      )
        break;
      assert(i < 45, 'Los leases no vencieron');
      await new Promise((r) => setTimeout(r, 1000));
    }
    // Replay en otro proceso: mismo intento, sin ALTA ni otra preparacion de pago.
    const replay = await servicioA.confirmar(
      owner,
      casos.reservado.clave,
      casos.reservado.body,
    );
    assert.equal(replay.intentoId, casos.reservado.id);
    assert.equal(replay.estado, 'PAGO_INCIERTO');
    assert.equal(
      (await intentosA.iniciarPreparacionPago(casos.reservado.id, owner))
        .adquirido,
      false,
    );
    for (const caso of [casos.incierto, casos.caido]) {
      const otra = await servicioB.confirmar(owner, caso.clave, caso.body);
      assert.equal(otra.estado, 'RESERVA_INCIERTA');
      assert.equal(
        (await servicioA.conciliar(owner, caso.id)).estado,
        'RESERVADO',
      );
    }
    assert.equal(wg.altas.length, 0, 'restart no debe enviar ALTA');
    assert.equal(wg.consultas.length, 2);
    return {
      resumen:
        'replay entre procesos, lease vencido por caida e incertidumbre conciliados sin otro ALTA',
    };
  }

  assert.equal(evidencia, null, 'Usar un directorio de evidencia nuevo');
  const owner = 'test-owner-' + randomUUID();
  const presupuestar = async () => {
    const cotizacion = await v3.quote(compra(), owner);
    const body: SolicitudIntentoPresupuestoWg = {
      version: 2,
      cotizacionId: cotizacion.cotizacionId,
      solicitud: compra(),
      cliente: { razonSocial: 'Cliente de ensayo', condicionIva: 'RI' },
    };
    return { cotizacion, body };
  };

  // 1. Doble clic desde dos conexiones: un intento, un ALTA.
  const uno = await presupuestar();
  const claveUno = 'test-key-' + randomUUID();
  const vistas = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      (i % 2 ? servicioB : servicioA).confirmar(owner, claveUno, uno.body),
    ),
  );
  assert.equal(new Set(vistas.map((v) => v.intentoId)).size, 1);
  assert.equal(wg.altas.length, 1);
  const id = vistas[0].intentoId;
  assert.equal((await servicioB.consultar(owner, id)).estado, 'RESERVADO');

  // 2. Persistencia exacta: DECIMAL como texto y ALTA identico al enviado.
  // 3 x 121,0061 = 363,0183 - 10 % = 326,71647 -> 326,72 + 1.500,00.
  const [fila] = await a.query<
    { total_centavos: string; external_id: string; cotizacion: unknown }[]
  >(
    'SELECT total_centavos, external_id, cotizacion FROM checkout_wg_intento WHERE id = ?',
    [id],
  );
  const guardado = (
    typeof fila.cotizacion === 'string'
      ? JSON.parse(fila.cotizacion)
      : fila.cotizacion
  ) as PresupuestoCongeladoWg;
  assert.equal(fila.total_centavos, '182672');
  assert.equal(
    fila.external_id,
    'test-' + uno.cotizacion.cotizacionId.replaceAll('-', ''),
  );
  assert.equal(canonico(guardado.alta), canonico(wg.altas[0]));
  assert.equal(canonico(guardado.presupuesto), canonico(uno.cotizacion));
  assert.equal(
    canonico(wg.altas[0].items),
    canonico([
      { item: 'TEST-V4', cantidad: 3, precio: '121.0061', ajuste: -10 },
    ]),
  );
  assert.equal(wg.altas[0].pago.importe, '1826.72');

  // 3. Mismo presupuesto con otra clave: lo frena el UNIQUE real.
  await assert.rejects(
    servicioB.confirmar(owner, 'test-key-' + randomUUID(), uno.body),
    (e: { response?: { code?: string; details?: { intentoId?: string } } }) =>
      e.response?.code === 'COTIZACION_YA_UTILIZADA' &&
      e.response.details?.intentoId === id,
  );
  // 4. Titularidad.
  const ajeno = 'test-owner-' + randomUUID();
  await assert.rejects(servicioA.consultar(ajeno, id), { status: 404 });
  await assert.rejects(intentosA.iniciarPreparacionPago(id, ajeno), {
    status: 404,
  });
  // 5. Presupuesto modificado: no persiste nada.
  const dos = await presupuestar();
  await assert.rejects(
    servicioA.confirmar(owner, 'test-key-' + randomUUID(), {
      ...dos.body,
      solicitud: { ...compra(), productos: [{ sku: 'TEST-V4', cantidad: 4 }] },
    }),
    { status: 409 },
  );
  // 6. Respuesta insuficiente: no habilita el pago.
  const tres = await presupuestar();
  wg.alAlta = (ext) => reservado(ext, venceEn(), { estado: 'recibido' });
  const recibido = await servicioA.confirmar(
    owner,
    'test-key-' + randomUUID(),
    tres.body,
  );
  assert.equal(recibido.estado, 'RESERVA_INCIERTA');
  assert.equal(
    (await intentosA.iniciarPreparacionPago(recibido.intentoId, owner))
      .adquirido,
    false,
  );
  // 7. Timeout del ALTA: incierto para restart.
  const cuatro = await presupuestar();
  const claveIncierto = 'test-key-' + randomUUID();
  wg.alAlta = () => Promise.reject(Error('timeout'));
  const incierto = await servicioB.confirmar(owner, claveIncierto, cuatro.body);
  assert.equal(incierto.estado, 'RESERVA_INCIERTA');
  // 8. Caida durante el envio: reclamo persistido sin respuesta.
  const cinco = await presupuestar();
  const claveCaido = 'test-key-' + randomUUID();
  const creado = await intentosA.crearDesdePresupuesto(
    owner,
    claveCaido,
    cinco.body,
    cinco.cotizacion,
  );
  assert((await intentosB.iniciarReserva(creado.id, owner)).adquirido);
  // 9. Puerta de pago con la reserva confirmada y vigente.
  assert.equal(
    (await intentosB.iniciarPreparacionPago(id, owner)).adquirido,
    true,
  );
  assert.equal(wg.altas.length, 3);

  return {
    resumen:
      'V3 -> V4 con doble clic, UNIQUE, titularidad, ALTA persistido, presupuesto modificado y puerta de pago',
    evidencia: {
      owner,
      casos: {
        reservado: { clave: claveUno, body: uno.body, id },
        incierto: {
          clave: claveIncierto,
          body: cuatro.body,
          id: incierto.intentoId,
        },
        caido: { clave: claveCaido, body: cinco.body, id: creado.id },
      },
    },
  };
}
