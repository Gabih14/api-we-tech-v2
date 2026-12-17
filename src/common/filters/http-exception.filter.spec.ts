import { ArgumentsHost, BadRequestException, Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { HttpErrorFilter } from './http-exception.filter';

describe('HttpErrorFilter', () => {
  afterEach(() => jest.restoreAllMocks());

  function capture(exception: unknown) {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({
          method: 'POST', url: '/pedido', route: { path: '/pedido' },
          body: { cliente_mail: 'private@example.com' },
        }),
      }),
    } as unknown as ArgumentsHost;
    new HttpErrorFilter().catch(exception, host);
    return { status, body: json.mock.calls[0][0] };
  }

  it('logs the missing column without SQL, parameters or customer data', () => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const driver = Object.assign(
      new Error("Unknown column 'Pedido.delivery_config_id' in 'field list'"),
      { code: 'ER_BAD_FIELD_ERROR' },
    );
    const error = new QueryFailedError(
      'SELECT private_field FROM private_table', ['private@example.com'], driver,
    );

    const { status, body } = capture(error);

    expect(status).toHaveBeenCalledWith(500);
    expect(body).toMatchObject({ code: 'ERR_INTERNAL', status: 500, path: '/pedido' });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({
      event: 'HTTP_UNEXPECTED_ERROR', route: '/pedido',
      databaseCode: 'ER_BAD_FIELD_ERROR', missingColumn: 'Pedido.delivery_config_id',
    }));
    const output = JSON.stringify([log.mock.calls, body]);
    expect(output).not.toContain('private@example.com');
    expect(output).not.toContain('SELECT private_field');
    expect(output).not.toContain('private_table');
  });

  it('preserves validation responses without logging them as unexpected errors', () => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { status, body } = capture(new BadRequestException('Datos inválidos.'));

    expect(status).toHaveBeenCalledWith(400);
    expect(body.message).toBe('Datos inválidos.');
    expect(log).not.toHaveBeenCalled();
  });
});
