import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import {
  AUTH_TYPE_KEY,
  AuthType,
  AuthTypeRequirement,
} from '../decorators/auth-type.decorator';

@Injectable()
export class ApiTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly configService: ConfigService,
  ) {}
  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<{ headers: { authorization?: string } }>();
    const metadata =
      this.reflector.getAllAndOverride<AuthTypeRequirement>(AUTH_TYPE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'default';
    const types: AuthType[] = Array.isArray(metadata) ? metadata : [metadata];
    if (types.includes('public')) return true;
    const match = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '');
    if (!match)
      throw new UnauthorizedException('Credencial de servidor requerida');
    // API_TOKEN y READ_API_TOKEN publicados por Vite dejan de autorizar rutas privadas.
    // No hay fallback: una configuracion sin credencial independiente falla cerrada.
    const exposed = [
      this.configService.get<string>('API_TOKEN'),
      this.configService.get<string>('READ_API_TOKEN'),
    ].filter(Boolean);
    const privateToken = (name: string) => {
      const value = this.configService.get<string>(name);
      return value && !exposed.includes(value) ? value : undefined;
    };
    const accepted: Partial<Record<AuthType, string | undefined>> = {
      default: privateToken('DASHBOARD_API_TOKEN'),
      dashboard: privateToken('DASHBOARD_API_TOKEN'),
      read: privateToken('DASHBOARD_API_TOKEN'),
      write: privateToken('WRITE_API_TOKEN'),
      nave: privateToken('NAVE_WEBHOOK_TOKEN'),
    };
    if (
      !types.some((t) => accepted[t] !== undefined && match[1] === accepted[t])
    ) {
      throw new UnauthorizedException('Credencial no autorizada');
    }
    return true;
  }
}
