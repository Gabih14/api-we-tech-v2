import { catalogoPublicoWg } from './wg-catalogo-publico';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AtributoFiltros } from '../../stk-item/stk-item.service';
import { NgErpOperations } from '../ng-erp-operations';
import { validateErpConfig } from '../erp.config';
import { WgApiClient } from './wg-api.client';
import { objetoWg, WgApiError } from './wg-api-error';
import {
  mapearItemCatalogoWg,
  type ItemCatalogoWg,
  type ListaCatalogoWg,
} from './wg-catalogo.mapper';

const POR_PAGINA = 200;
const MAX_PAGINAS = 50;
const VIGENCIA_MS = 30_000;
type Snapshot = {
  desde: number;
  hasta: number;
  items: Map<string, ItemCatalogoWg>;
};

@Injectable()
export class WgCatalogoService {
  private readonly cache = new Map<ListaCatalogoWg, Snapshot>();
  private readonly pendientes = new Map<
    ListaCatalogoWg,
    Promise<Map<string, ItemCatalogoWg>>
  >();
  private bloqueadoHasta = 0;
  private requiereReinicio = false;

  constructor(
    private readonly config: ConfigService,
    private readonly ng: NgErpOperations,
    private readonly wg: WgApiClient,
  ) {}

  async leer(filtros: AtributoFiltros = {}, mayorista = false) {
    const activa = String(this.config.get('WG_LECTURAS_ACTIVAS', 'false'))
      .trim()
      .toLowerCase();
    if (activa === 'false') return this.ng.leerCatalogo(filtros, mayorista);
    if (
      mayorista &&
      this.config.get('WG_CATALOGO_MAYORISTA_AUTORIZADO') !== 'true'
    ) {
      throw new ServiceUnavailableException({
        code: 'ERR_LISTA_WG_PENDIENTE',
        message: 'Catalogo mayorista de prueba pendiente de autorizacion.',
        retryable: false,
      });
    }
    try {
      // Tambien protege composiciones del modulo fuera de AppModule.
      validateErpConfig(
        Object.fromEntries(
          [
            'WG_LECTURAS_ACTIVAS',
            'WG_API_ACTIVA',
            'WG_DESPACHO_ACTIVO',
            'APP_ENV',
            'WG_CATALOGO_MONEDA',
            'ERP_SOLO_LECTURA',
          ].map((key) => [key, this.config.get(key)]),
        ),
      );
      const minoristas = await this.obtener('MINORISTA');
      const mayoristas = mayorista
        ? await this.obtener('MAYORISTA')
        : undefined;
      const fresco = (
        lista: ListaCatalogoWg,
        esperado: Map<string, ItemCatalogoWg>,
      ) => {
        const snapshot = this.cache.get(lista);
        return snapshot?.items === esperado && snapshot.hasta > Date.now();
      };
      if (
        Date.now() < this.bloqueadoHasta ||
        !fresco('MINORISTA', minoristas) ||
        (mayoristas && !fresco('MAYORISTA', mayoristas))
      ) {
        throw new Error('La instantanea WG vencio durante el armado');
      }
      const snapshot = this.cache.get('MINORISTA')!;
      const hasta = Math.min(
        snapshot.hasta,
        mayoristas ? this.cache.get('MAYORISTA')!.hasta : snapshot.hasta,
      );
      return catalogoPublicoWg(
        minoristas,
        mayoristas,
        this.config.getOrThrow<string>('WG_CATALOGO_MONEDA'),
        snapshot.desde,
        hasta,
        filtros,
      );
    } catch {
      // Nunca exponer el cuerpo WG, credenciales, URL interna o error Axios.
      throw new ServiceUnavailableException({
        code: 'ERR_CATALOGO_WG_NO_DISPONIBLE',
        message:
          'No se pudo actualizar el catalogo de pruebas. Intenta nuevamente en unos minutos.',
        retryable: !this.requiereReinicio,
        ...(!this.requiereReinicio
          ? {
              retryAfterSeconds: Math.max(
                1,
                Math.ceil((this.bloqueadoHasta - Date.now()) / 1000),
              ),
            }
          : {}),
      });
    }
  }

  async respuesta(filtros: AtributoFiltros = {}) {
    const productos = await this.leer(filtros);
    return this.esWg()
      ? { fuente: 'WG' as const, productos, compraHabilitada: false as const }
      : productos;
  }

  esWg(): boolean {
    return (
      String(this.config.get('WG_LECTURAS_ACTIVAS', 'false'))
        .trim()
        .toLowerCase() !== 'false'
    );
  }

  async facetas() {
    if (!this.esWg()) return this.ng.getFacetasAtributos();
    const products = await this.leer();
    const values = [
      ...new Set(
        products.map((p) => p.grupoWeb).filter((v): v is string => !!v),
      ),
    ];
    return values.length
      ? [
          {
            clase: 'Grupo Web',
            valores: values.sort().map((valor) => ({ valor, color: null })),
          },
        ]
      : [];
  }

  async ficha(id: string) {
    if (!this.esWg()) {
      const item = await this.ng.leerItem(id, false);
      return item ? { id: item.id, idPadre: item.idPadre ?? null } : null;
    }
    const products = await this.leer();
    const variant = products
      .flatMap((p) => p.variantes)
      .find((v) => v.id === id);
    return variant
      ? {
          id: variant.id,
          idPadre: (variant as { idPadre?: string | null }).idPadre ?? null,
        }
      : null;
  }

  async colores() {
    await this.leer();
    return [];
  }

  private obtener(
    lista: ListaCatalogoWg,
  ): Promise<Map<string, ItemCatalogoWg>> {
    if (this.requiereReinicio)
      return Promise.reject(new Error('Revisar credencial/permisos/TLS WG'));
    if (Date.now() < this.bloqueadoHasta)
      return Promise.reject(new Error('Espera de reintento'));
    const vigente = this.cache.get(lista);
    if (vigente && vigente.hasta > Date.now())
      return Promise.resolve(vigente.items);
    const pendiente = this.pendientes.get(lista);
    if (pendiente) return pendiente;
    const iniciado = Date.now();
    const lectura = this.leerTodo(lista)
      .then((items) => {
        if (Date.now() - iniciado >= VIGENCIA_MS)
          throw new Error('Lectura WG demasiado antigua');
        this.cache.set(lista, {
          items,
          desde: iniciado,
          hasta: iniciado + VIGENCIA_MS,
        });
        return items;
      })
      .catch((error) => {
        this.cache.clear();
        if (
          error instanceof WgApiError &&
          (error.status === 401 ||
            error.status === 403 ||
            (error.status === undefined && error.clase === 'configuracion'))
        ) {
          this.requiereReinicio = true;
        }
        const espera =
          error instanceof WgApiError && error.status === 429
            ? (error.retryAfterMs ?? 60_000)
            : 5000;
        this.bloqueadoHasta = Math.max(
          this.bloqueadoHasta,
          Date.now() + Math.max(1000, espera),
        );
        throw error;
      })
      .finally(() => this.pendientes.delete(lista));
    this.pendientes.set(lista, lectura);
    return lectura;
  }

  private async leerTodo(lista: ListaCatalogoWg) {
    const items = new Map<string, ItemCatalogoWg>();
    let total: number | undefined;
    for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
      const body = objetoWg(await this.wg.leerItems(pagina, POR_PAGINA, lista));
      if (
        !body ||
        !Number.isSafeInteger(body.total) ||
        Number(body.total) < 0 ||
        Number(body.total) > MAX_PAGINAS * POR_PAGINA ||
        body.pagina !== pagina ||
        body.porPagina !== POR_PAGINA ||
        !Array.isArray(body.items) ||
        body.items.length > POR_PAGINA ||
        (total !== undefined && total !== body.total)
      ) {
        throw new Error(
          'Paginacion WG invalida o cambio de total durante la lectura',
        );
      }
      total = Number(body.total);
      for (const raw of body.items) {
        const item = mapearItemCatalogoWg(raw);
        if (items.has(item.id)) throw new Error('SKU duplicado en catalogo WG');
        items.set(item.id, item);
      }
      if (items.size === total) return items;
      if (items.size > total || body.items.length < POR_PAGINA) {
        throw new Error('Catalogo WG incompleto');
      }
    }
    throw new Error('Limite de paginas WG excedido');
  }
}
