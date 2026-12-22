import { ConfigService } from '@nestjs/config';
import axios, { type AxiosInstance } from 'axios';
import * as fs from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { rootCertificates } from 'node:tls';
import type { PedidoParaERP } from '../contracts/pedido-erp';
import { WgApiClient } from './wg-api.client';
import { WgErpAdapter } from './wg-erp.adapter';
import { WgApiError } from './wg-api-error';

const token = 'credencial-wg-de-prueba';
const externalId = 'test-http-01';
const pedido: PedidoParaERP = {
  externalId,
  fecha: new Date('2026-11-28T18:00:00Z'),
  factura: null,
  ivaPorcentaje: 0,
  totalCentavos: 500,
  cliente: { documento: { tipo: 'DNI', numero: '12345678' } },
  productos: [{ sku: 'SKU', cantidad: 1, subtotalCentavos: 500 }],
  envio: { modo: 'pickup' },
  pago: { medio: 'transfer' },
};

function json(res: ServerResponse, status: number, body: unknown) {
  res
    .writeHead(status, { 'Content-Type': 'application/json' })
    .end(JSON.stringify(body));
}

describe('Contrato WG sobre HTTP simulado', () => {
  let baseUrl: string;
  let responder: (req: IncomingMessage, res: ServerResponse) => void;
  let requests: Array<{
    method?: string;
    url?: string;
    headers: IncomingMessage['headers'];
  }>;
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers });
    responder(req, res);
  });

  beforeAll(async () => {
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    requests = [];
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  });

  function adapter(config: Record<string, string> = {}) {
    return new WgErpAdapter(
      new WgApiClient(
        new ConfigService({
          WG_API_URL: baseUrl,
          WG_API_TOKEN: token,
          ...config,
        }),
      ),
    );
  }

  function altaAdapter(config: Record<string, string> = {}) {
    const wg = adapter(config);
    // Estos casos ejercitan el POST; el preflight histórico se prueba por separado.
    jest
      .spyOn(wg, 'consultarPedido')
      .mockRejectedValue(
        new WgApiError('definitivo', 'recurso inexistente', 404),
      );
    return wg;
  }

  it('envía el token de servicio, un alta reservada y consulta el mismo externalId', async () => {
    const body = jest.fn();
    responder = (req, res) => {
      const respuesta = {
        pedido: { id: 57, origen: 'tienda', externalId },
        estado: 'reservado',
        cliente: { email: 'dato-no-proyectado@example.invalid' },
        presupuesto: { tipo: 'PRE', comprobante: 'PRE 57' },
        reservaMinutos: 20,
      };
      if (req.method === 'POST') {
        req.setEncoding('utf8');
        let contenido = '';
        req.on('data', (parte: string) => {
          contenido += parte;
        });
        req.on('end', () => {
          body(JSON.parse(contenido));
          json(res, 200, respuesta);
        });
      } else {
        json(res, 200, respuesta);
      }
    };
    const wg = adapter({ WG_API_URL: `${baseUrl}/api/servicio/` });
    const creado = await wg.crearPedido(pedido);
    expect(creado).toMatchObject({
      id: 57,
      externalId,
      estado: 'reservado',
      reservaMinutos: 20,
    });
    expect(creado).not.toHaveProperty('cliente');
    expect(await wg.consultarPedido(externalId)).toEqual(creado);
    expect(body).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId,
        origen: 'tienda',
        reservar: true,
        pago: { medio: 'TRANSFERENCIA', estado: 'pendiente', importe: '5.00' },
      }),
    );
    expect(requests.map(({ method, url }) => [method, url])).toEqual([
      ['GET', `/api/servicio/pedidos/tienda/${externalId}`],
      ['POST', '/api/servicio/pedidos'],
      ['GET', `/api/servicio/pedidos/tienda/${externalId}`],
    ]);
    for (const { headers } of requests) {
      expect(headers['x-wetech-service-token']).toBe(token);
      expect(headers.authorization).toBeUndefined();
    }
  });

  it('lee paginas de catalogo con lista explicita solo por GET, sin desde', async () => {
    responder = (_req, res) =>
      json(res, 200, { total: 0, pagina: 2, porPagina: 200, items: [] });
    const client = new WgApiClient(
      new ConfigService({ WG_API_URL: baseUrl, WG_API_TOKEN: token }),
    );
    await client.leerItems(2, 200, 'MAYORISTA');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: 'GET',
      url: '/api/servicio/items?lista=MAYORISTA&pagina=2&porPagina=200',
    });
    expect(requests[0].headers['x-wetech-service-token']).toBe(token);
  });

  it.each([401, 403, 429, 500, 503])(
    'catalogo clasifica HTTP %s sin reintentar ni escribir',
    async (status) => {
      responder = (_req, res) => json(res, status, {});
      const client = new WgApiClient(
        new ConfigService({ WG_API_URL: baseUrl, WG_API_TOKEN: token }),
      );
      await expect(client.leerItems(1, 200, 'MINORISTA')).rejects.toMatchObject(
        { status },
      );
      expect(requests).toHaveLength(1);
      expect(requests[0].method).toBe('GET');
    },
  );

  it('catalogo trata timeout como lectura recuperable', async () => {
    responder = () => undefined;
    const client = new WgApiClient(
      new ConfigService({
        WG_API_URL: baseUrl,
        WG_API_TOKEN: token,
        WG_API_TIMEOUT_MS: 20,
      }),
    );
    await expect(client.leerItems(1, 200, 'MINORISTA')).rejects.toMatchObject({
      clase: 'recuperable',
    });
  });

  it('catalogo no evade un error TLS ni expone el token', async () => {
    const transporte = jest.spyOn(axios, 'create').mockReturnValue({
      request: jest.fn().mockRejectedValue({
        isAxiosError: true,
        code: 'CERT_HAS_EXPIRED',
        config: { headers: { 'X-Wetech-Service-Token': token } },
      }),
    } as unknown as AxiosInstance);
    try {
      const client = new WgApiClient(
        new ConfigService({
          WG_API_URL: 'https://wg.example.invalid',
          WG_API_TOKEN: token,
        }),
      );
      let error: unknown;
      try {
        await client.leerItems(1, 200, 'MINORISTA');
      } catch (caught) {
        error = caught;
      }
      expect(error).toMatchObject({
        clase: 'configuracion',
        motivo: 'verificación TLS fallida',
      });
      expect(JSON.stringify(error)).not.toContain(token);
      expect(requests).toHaveLength(0);
    } finally {
      transporte.mockRestore();
    }
  });

  it.each([
    [0, 200],
    [1, 201],
    [1.5, 200],
  ])('rechaza paginacion invalida antes de conectar', (p, n) => {
    const client = new WgApiClient(new ConfigService());
    expect(() => client.leerItems(p, n, 'MINORISTA')).toThrow('invalida');
    expect(requests).toHaveLength(0);
  });

  it('usa el endpoint documentado por-id para SKU con barra y trata 404 como ausencia de ítem', async () => {
    responder = (req, res) =>
      req.url?.includes('por-id')
        ? json(res, 200, {
            id: 'A/B',
            descripcion: 'Ítem',
            precios: { MINORISTA: { moneda: 'DOL', precio: '50.55' } },
          })
        : json(res, 404, {});
    const wg = adapter();
    await expect(wg.leerItemCheckout('A/B')).resolves.toMatchObject({
      id: 'A/B',
      precios: [
        {
          lista: 'MINORISTA',
          precioVta: '50.55',
          moneda: { id: 'DOL', cotizacion: null },
        },
      ],
    });
    await expect(wg.leerItemCheckout('inexistente')).resolves.toBeNull();
    expect(requests[0].url).toBe('/api/servicio/items/por-id?id=A%2FB');
  });

  it.each([
    [401, {}, 'configuracion'],
    [403, {}, 'configuracion'],
    [423, {}, 'recuperable'],
    [404, {}, 'definitivo'],
    [404, { detalle: { sinPedidos: true } }, 'definitivo'],
    [404, { detalle: { pagoGuardado: true } }, 'pago_guardado'],
    [409, { detalle: { campo: 'items' } }, 'definitivo'],
    [409, { bloqueo: true }, 'recuperable'],
    [422, { detalle: { noHay: true, item: 'SKU' } }, 'definitivo'],
    [
      422,
      { detalle: { pagoGuardado: true, pagadoSinStock: true } },
      'pago_guardado',
    ],
    [429, {}, 'recuperable'],
    [503, { ocupado: true }, 'recuperable'],
    [503, { sinBase: true }, 'recuperable'],
    [503, {}, 'configuracion'],
    [502, {}, 'ambiguo'],
  ])(
    'clasifica el POST HTTP %i con %j como %s sin reintentar',
    async (status, payload, clase) => {
      responder = (_req, res) => {
        res.setHeader('Retry-After', '5');
        json(res, status, payload);
      };
      await expect(altaAdapter().crearPedido(pedido)).rejects.toMatchObject({
        status,
        clase,
        detalle: payload,
        retryAfterMs: 5000,
      });
      expect(requests).toHaveLength(1);
    },
  );

  it('sanea el token si el upstream lo repite en un detalle de error', async () => {
    responder = (_req, res) =>
      json(res, 422, {
        error: `Error de campo: ${token}`,
        detalle: {
          campo: 'cliente.cuit',
          'X-Wetech-Service-Token': 'otro-token',
        },
      });
    await expect(altaAdapter().crearPedido(pedido)).rejects.toMatchObject({
      detalle: {
        error: 'Error de campo: [redactado]',
        detalle: {
          campo: 'cliente.cuit',
          'X-Wetech-Service-Token': '[redactado]',
        },
      },
    });
  });

  it('no sigue una redirección que podría reenviar credenciales', async () => {
    responder = (_req, res) =>
      res.writeHead(302, { Location: `${baseUrl}/otro` }).end();
    await expect(adapter().consultarPedido(externalId)).rejects.toMatchObject({
      status: 302,
    });
    expect(requests).toHaveLength(1);
  });

  it('distingue timeout y respuestas inválidas de una negativa definitiva de WG', async () => {
    responder = () => {};
    await expect(
      altaAdapter({ WG_API_TIMEOUT_MS: '120' }).crearPedido(pedido),
    ).rejects.toMatchObject({ clase: 'ambiguo' });
    responder = (_req, res) =>
      json(res, 200, { pedido: { id: 57 }, estado: 'reservado' });
    await expect(altaAdapter().crearPedido(pedido)).rejects.toMatchObject({
      clase: 'ambiguo',
      status: 200,
    });
    await expect(adapter().consultarPedido(externalId)).rejects.toMatchObject({
      clase: 'recuperable',
      status: 200,
    });
  });

  it('rechaza una CA ilegible, HTTP fuera de loopback y un ID que escapa la ruta', async () => {
    await expect(
      adapter({ WG_CA_CERT: 'archivo-ca-que-no-existe.pem' }).crearPedido(
        pedido,
      ),
    ).rejects.toMatchObject({ clase: 'configuracion' });
    await expect(
      adapter({ WG_API_URL: 'http://wg.example.invalid' }).crearPedido(pedido),
    ).rejects.toMatchObject({ clase: 'configuracion' });
    await expect(adapter().consultarPedido('..')).rejects.toThrow(
      'externalId inválido',
    );
    expect(requests).toHaveLength(0);
  });

  it('configura HTTPS con la CA indicada y mantiene la verificación TLS', async () => {
    const leer = fs.readFileSync;
    const ca = Buffer.from(rootCertificates[0]);
    const archivo = jest
      .spyOn(fs, 'readFileSync')
      .mockImplementation((path, opciones) =>
        path === 'wg-prueba-ca.pem' ? ca : leer(path, opciones),
      );
    const transporte = jest.spyOn(axios, 'create').mockReturnValue({
      request: jest.fn().mockRejectedValue({
        isAxiosError: true,
        code: 'ERR_TLS_CERT_ALTNAME_INVALID',
        config: { headers: { 'X-Wetech-Service-Token': token } },
      }),
    } as unknown as AxiosInstance);
    try {
      await expect(
        adapter({
          WG_API_URL: 'https://wg.example.invalid',
          WG_CA_CERT: 'wg-prueba-ca.pem',
        }).consultarPedido(externalId),
      ).rejects.toMatchObject({
        clase: 'configuracion',
        motivo: 'verificación TLS fallida',
      });
      const config = transporte.mock.calls[0]?.[0];
      const agent = config?.httpsAgent as
        | { options?: { ca?: Buffer; rejectUnauthorized?: boolean } }
        | undefined;
      expect(config?.baseURL).toBe('https://wg.example.invalid/api/servicio/');
      expect(agent?.options).toMatchObject({ ca, rejectUnauthorized: true });
      expect(requests).toHaveLength(0);
    } finally {
      transporte.mockRestore();
      archivo.mockRestore();
    }
  });
});
