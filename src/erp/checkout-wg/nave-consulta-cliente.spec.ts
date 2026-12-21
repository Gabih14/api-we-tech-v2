import { ClienteConsultaNaveSandbox } from './nave-consulta-cliente';
import {
  centavosExactosNave,
  leerRespuestaNaveExistente,
} from './nave-ng-reader';

const config = {
  sandboxConfirmado: true,
  authUrl: 'https://auth.sandbox-fixture.invalid/token',
  authOriginAutorizado: 'https://auth.sandbox-fixture.invalid',
  consultaOriginAutorizado: 'https://api.sandbox-fixture.invalid',
  clientId: 'client-fixture',
  clientSecret: 'secret-fixture',
  audience: 'audience-fixture',
};
const pago = () => ({
  payment: {
    id: 'payment-fixture',
    external_payment_id: 'test-pedido-fixture',
    payment_code: 'code-fixture',
    status: { name: 'APPROVED' },
    payment_method: { type: 'card_payment', card_type: 'CREDIT' },
    transactions: [
      {
        amount: { currency: 'ARS', value: '100.01' },
        auth_data: { operation_id: 'authorization-fixture' },
      },
    ],
  },
});
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
describe('Reutilizacion Nave NG: lector exacto y protocolo servidor-servidor', () => {
  it('reutiliza estados y tarjetas NG sin inferir comercio o preparacion', () => {
    expect(leerRespuestaNaveExistente(pago())).toEqual({
      estadoProveedor: 'APPROVED',
      externalId: 'test-pedido-fixture',
      pagoId: 'payment-fixture',
      codigoPago: 'code-fixture',
      operacionAutorizacion: 'authorization-fixture',
      importeCentavos: '10001',
      moneda: 'ARS',
      tarjeta: 'credito',
      comercioVerificado: false,
      preparacionVerificada: false,
    });
  });
  it.each([
    ['100', '10000'],
    ['100.1', '10010'],
    ['100.01', '10001'],
    ['9999999999999999.99', '999999999999999999'],
  ])('preserva %s exactamente', (raw, expected) =>
    expect(centavosExactosNave(raw)).toBe(expected),
  );
  it.each([100.01, '100.999', '1e2', null, '-1.00'])(
    'no convierte un importe no confirmado: %s',
    (raw) => expect(centavosExactosNave(raw)).toBeNull(),
  );
  it('no guarda campos privados ni interpreta transfer_payment como tarjeta WG', () => {
    const raw = {
      ...pago().payment,
      payment_method: { type: 'transfer_payment' },
      access_token: 'private-fixture',
      buyer: { name: 'not-returned' },
    };
    const result = leerRespuestaNaveExistente(raw);
    expect(result).not.toHaveProperty('tarjeta');
    expect(JSON.stringify(result)).not.toContain('private-fixture');
    expect(result).not.toHaveProperty('buyer');
  });
  it.each([
    {},
    { status: { name: 'UNKNOWN' } },
    { status: { name: 'APPROVED' }, error: 'failure' },
  ])('reutiliza rechazo de esquema desconocido', (raw) =>
    expect(() => leerRespuestaNaveExistente(raw)).toThrow(),
  );
  it('permanece cerrado sin transporte explicito', async () => {
    await expect(
      new ClienteConsultaNaveSandbox(config).consultar(
        'https://api.sandbox-fixture.invalid/payment',
      ),
    ).rejects.toMatchObject({ status: 503 });
  });
  it('usa exactamente el auth y GET conocidos, con destinos privados y sin redirects', async () => {
    const solicitar = jest
      .fn()
      .mockResolvedValueOnce(response({ access_token: 'token-fixture' }))
      .mockResolvedValueOnce(response(pago()));
    const result = await new ClienteConsultaNaveSandbox(config, {
      habilitado: true,
      solicitar,
    }).consultar('https://api.sandbox-fixture.invalid/payment');
    expect(result.importeCentavos).toBe('10001');
    const auth = solicitar.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(auth[1].body as string)).toEqual({
      client_id: 'client-fixture',
      client_secret: 'secret-fixture',
      audience: 'audience-fixture',
    });
    expect(solicitar.mock.calls[1][1]).toMatchObject({
      method: 'GET',
      redirect: 'error',
      headers: { Authorization: 'Bearer token-fixture', 'User-Agent': 'axios' },
    });
  });
  it.each([
    'http://api.sandbox-fixture.invalid/payment',
    'https://evil.invalid/payment',
    'https://user:pass@api.sandbox-fixture.invalid/payment',
    'https://api.sandbox-fixture.invalid:8443/payment',
    'https://api.sandbox-fixture.invalid/payment#fragment',
  ])('rechaza destino %s antes de enviar credenciales', async (url) => {
    const solicitar = jest.fn();
    await expect(
      new ClienteConsultaNaveSandbox(config, {
        habilitado: true,
        solicitar,
      }).consultar(url),
    ).rejects.toMatchObject({ status: 400 });
    expect(solicitar).not.toHaveBeenCalled();
  });
  it('sanitiza fallos del proveedor y no consulta sin token', async () => {
    const solicitar = jest
      .fn()
      .mockResolvedValueOnce(
        response({ error: 'private-provider-detail' }, 401),
      );
    await expect(
      new ClienteConsultaNaveSandbox(config, {
        habilitado: true,
        solicitar,
      }).consultar('https://api.sandbox-fixture.invalid/payment'),
    ).rejects.toThrow('Nave no confirmo autenticacion');
    expect(solicitar).toHaveBeenCalledTimes(1);
  });
});
