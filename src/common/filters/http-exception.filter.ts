import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    const timestamp = new Date().toISOString();
    const path = request?.url;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let payload: any = {
      code: 'ERR_INTERNAL',
      message: 'Ocurrió un error inesperado. Vuelve más tarde.',
      retryable: false,
    };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        payload.message = res;
      } else if (typeof res === 'object' && res) {
        payload = {
          code: (res as any).code || payload.code,
          message: (res as any).message || payload.message,
          retryable:
            (res as any).retryable !== undefined
              ? (res as any).retryable
              : payload.retryable,
          details: (res as any).details,
        };
      }
    } else {
      // Log diagnostic metadata only: database errors can carry SQL, parameters
      // and customer data in their message. Keep those out of logs and responses.
      const error = exception as {
        code?: unknown;
        driverError?: { code?: unknown };
      } | null;
      const code = error?.driverError?.code ?? error?.code;
      const databaseCode = typeof code === 'string' && /^[A-Z0-9_]{1,80}$/.test(code)
        ? code
        : undefined;
      const missingColumn = exception instanceof Error
        ? /^Unknown column '([a-zA-Z0-9_.]+)' in 'field list'$/.exec(exception.message)?.[1]
        : undefined;
      this.logger.error({
        event: 'HTTP_UNEXPECTED_ERROR',
        method: request?.method,
        route: request?.route?.path,
        timestamp,
        type: exception instanceof Error ? exception.constructor.name : typeof exception,
        databaseCode,
        missingColumn,
        frames: exception instanceof Error
          ? exception.stack?.split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 8)
          : undefined,
      });
    }

    response.status(status).json({
      ...payload,
      status,
      timestamp,
      path,
    });
  }
}
