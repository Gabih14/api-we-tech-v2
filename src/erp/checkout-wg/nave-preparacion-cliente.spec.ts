import {
  PagoNaveSandboxV401,
  type ConfigPreparacionNaveV401,
} from './nave-preparacion-cliente';
import type { PreparacionPagoWg } from './pago-wg.port';

const config: ConfigPreparacionNaveV401 = {
  contratoDocumentalAceptado: true,
  authUrl: 'https://auth.sandbox.invalid/oauth/token',
  authOriginAutorizado: 'https://auth.sandbox.invalid',
  intencionUrl: 'https://api.sandbox.invalid/payment_request/external',
  intencionOriginAutorizado: 'https://api.sandbox.invalid',
  checkoutOriginAutorizado: 'https://checkout.sandbox.invalid',
  callbackUrl: 'https://tienda.sandbox.invalid/pago/retorno',
  callbackOriginAutorizado: 'https://tienda.sandbox.invalid',
  clientId: 'client-fixture',
  clientSecret: 'secret-fixture',
  audience: 'audience-fixture',
  platform: 'platform-fixture',
  storeId: 'store-fixture',
};
const solicitud = (): PreparacionPagoWg => ({
  externalId: 'test-' + 'a'.repeat(32),
  operacion: '11111111-1111-4111-8111-111111111111',
  medio: 'NAVE',
  moneda: 'ARS',
  totalCentavos: '24999',
  reservaVenceEnMs: '1797364804000',
  nave: {
    productos: [
      {
        id: 'LAPIZ-1',
        nombre: 'LAPIZ-1',
        descripcion: 'LAPIZ-1',
        cantidad: 1,
        precioUnitarioCentavos: '24999',
      },
    ],
    comprador: {
      usuarioId: 'buyer@example.invalid',
      tipoDocumento: 'DNI',
      numeroDocumento: '12345678',
      email: 'buyer@example.invalid',
      nombre: 'Comprador Prueba',
      telefono: 'N/A',
      domicilio: {
        calle1: 'N/A',
        calle2: 'N/A',
        ciudad: 'N/A',
        region: 'N/A',
        pais: 'AR',
        codigoPostal: 'N/A',
      },
    },
  },
});
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const altaOk = () => ({
  data: {
    transaction_id: 'transaction-fixture',
    payment_request_id: 'request-fixture',
    checkout_url: 'https://checkout.sandbox.invalid/pay/request-fixture',
    amount: { currency: 'ARS', value: '249.99' },
  },
  success: true,
  message: 'fixture',
});

describe('Nave v4.0.1: preparacion aislada y simulada', () => {
  it('permanece cerrada sin transporte explicito', async () => {
    const client = new PagoNaveSandboxV401(config);
    expect(client.habilitado).toBe(false);
    await expect(client.preparar(solicitud())).rejects.toMatchObject({
      status: 503,
    });
  });

  it('autentica y crea una intencion con el contrato documentado', async () => {
    const solicitar = jest
      .fn()
      .mockResolvedValueOnce(response({ access_token: 'token-fixture' }))
      .mockResolvedValueOnce(response(altaOk()));
    const client = new PagoNaveSandboxV401(config, {
      habilitado: true,
      solicitar,
    });
    await expect(client.preparar(solicitud())).resolves.toEqual({
      tipo: 'PREPARADO',
      referencia: 'request-fixture',
      transaccionId: 'transaction-fixture',
      checkoutUrl: 'https://checkout.sandbox.invalid/pay/request-fixture',
      importeCentavos: '24999',
      moneda: 'ARS',
    });
    expect(solicitar).toHaveBeenCalledTimes(2);
    const auth = solicitar.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(auth[1].body as string)).toEqual({
      client_id: 'client-fixture',
      client_secret: 'secret-fixture',
      audience: 'audience-fixture',
      cache: true,
    });
    const alta = solicitar.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(alta[1].body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      platform: 'platform-fixture',
      store_id: 'store-fixture',
      callback_url: 'https://tienda.sandbox.invalid/pago/retorno',
      order_id: solicitud().externalId,
      mobile: false,
      payment_request: {
        transactions: [
          {
            products: [
              {
                id: 'LAPIZ-1',
                quantity: 1,
                unit_price: { currency: 'ARS', value: '249.99' },
              },
            ],
            amount: { currency: 'ARS', value: '249.99' },
          },
        ],
      },
    });
    expect(JSON.stringify(body)).not.toContain(solicitud().operacion);
  });

  it('un timeout queda incierto y consultar no reenvia el alta', async () => {
    const solicitar = jest
      .fn()
      .mockResolvedValueOnce(response({ access_token: 'token-fixture' }))
      .mockRejectedValueOnce(new Error('timeout-fixture'));
    const client = new PagoNaveSandboxV401(config, {
      habilitado: true,
      solicitar,
    });
    await expect(client.preparar(solicitud())).rejects.toThrow(
      'Nave no confirmo la preparacion',
    );
    await expect(client.consultar(solicitud())).resolves.toEqual({
      tipo: 'INCIERTO',
    });
    expect(solicitar).toHaveBeenCalledTimes(2);
  });

  it.each([
    { amount: { currency: 'ARS', value: '250.00' } },
    { amount: { currency: 'USD', value: '249.99' } },
    { checkout_url: 'https://evil.invalid/pay/request-fixture' },
  ])('rechaza identidad financiera discrepante: %j', async (patch) => {
    const raw = altaOk();
    raw.data = { ...raw.data, ...patch };
    const solicitar = jest
      .fn()
      .mockResolvedValueOnce(response({ access_token: 'token-fixture' }))
      .mockResolvedValueOnce(response(raw));
    const client = new PagoNaveSandboxV401(config, {
      habilitado: true,
      solicitar,
    });
    await expect(client.preparar(solicitud())).rejects.toMatchObject({
      status: expect.any(Number),
    });
  });

  it('rechaza productos cuyo total no coincide antes de enviar secretos', async () => {
    const solicitar = jest.fn();
    const client = new PagoNaveSandboxV401(config, {
      habilitado: true,
      solicitar,
    });
    const input = solicitud();
    input.nave!.productos[0].precioUnitarioCentavos = '1';
    await expect(client.preparar(input)).rejects.toMatchObject({ status: 400 });
    expect(solicitar).not.toHaveBeenCalled();
  });
});
