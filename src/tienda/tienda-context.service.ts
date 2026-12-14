import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { Request, Response } from 'express';

type Claims = { v: 1; sid: string; exp: number };
export type TiendaRequest = Request & { tienda?: { propietario: string } };
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

@Injectable()
export class TiendaContextService {
  constructor(private readonly config: ConfigService) {}

  private key(): string {
    const key = this.config.get<string>('TIENDA_CONTEXTO_SECRET');
    if (
      !key ||
      !/^[\x21-\x7e]{32,512}$/.test(key) ||
      [
        'API_TOKEN',
        'READ_API_TOKEN',
        'WRITE_API_TOKEN',
        'DASHBOARD_API_TOKEN',
      ].some((name) => key === this.config.get(name))
    ) {
      throw new ServiceUnavailableException({
        code: 'ERR_CONTEXTO_NO_CONFIGURADO',
        message: 'El acceso de la tienda no está disponible.',
      });
    }
    return key;
  }

  private mac(value: string): string {
    return createHmac('sha256', this.key()).update(value).digest('hex');
  }

  private equal(a: unknown, b: string): boolean {
    return (
      typeof a === 'string' &&
      /^[a-f0-9]{64}$/.test(a) &&
      timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
    );
  }

  private get test(): boolean {
    return this.config.get('APP_ENV') === 'test';
  }
  private get cookieName(): string {
    return this.test ? 'wetech_context_test' : '__Host-wetech_context';
  }

  private origin(req: Request, required: boolean): void {
    const origin = req.headers.origin;
    const configured = [
      this.config.get<string>('FRONTEND_URL'),
      this.config.get<string>('ALLOWED_ORIGINS'),
    ]
      .flatMap((s) => s?.split(',') ?? [])
      .map((s) => s.trim())
      .filter(Boolean);
    const allowed = new Set([
      'https://shop.wetech.ar',
      ...configured,
      ...(this.test ? ['http://localhost:5173', 'http://localhost:4173'] : []),
    ]);
    if ((required && !origin) || (origin && !allowed.has(origin))) {
      throw new ForbiddenException('Origen de tienda no autorizado');
    }
  }

  private read(req: Request): Claims | null {
    const cookies = (req.headers.cookie ?? '').split(';').map((s) => s.trim());
    const matches = cookies.filter((s) => s.startsWith(this.cookieName + '='));
    if (matches.length !== 1) return null;
    const token = matches[0].slice(this.cookieName.length + 1);
    if (token.length > 512) return null;
    const [payload, signature, extra] = token.split('.');
    if (
      !payload ||
      !signature ||
      extra ||
      !this.equal(signature, this.mac('context:' + payload))
    )
      return null;
    try {
      const x = JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf8'),
      ) as Claims;
      if (
        x.v !== 1 ||
        typeof x.sid !== 'string' ||
        !/^[a-f0-9]{64}$/.test(x.sid) ||
        !Number.isSafeInteger(x.exp) ||
        x.exp <= Date.now() ||
        x.exp > Date.now() + MAX_AGE
      )
        return null;
      return x;
    } catch {
      return null;
    }
  }

  issue(req: Request, res: Response) {
    this.origin(req, true);
    this.key();
    const claims = this.read(req) ?? {
      v: 1 as const,
      sid: randomBytes(32).toString('hex'),
      exp: Date.now() + MAX_AGE,
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    res.cookie(
      this.cookieName,
      payload + '.' + this.mac('context:' + payload),
      {
        httpOnly: true,
        secure: !this.test,
        sameSite: 'lax',
        path: '/',
        maxAge: claims.exp - Date.now(),
      },
    );
    res.setHeader('Cache-Control', 'no-store');
    return {
      csrfToken: this.mac('csrf:' + claims.sid),
      expiresAt: new Date(claims.exp).toISOString(),
    };
  }

  verify(req: TiendaRequest): void {
    const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    this.origin(req, write);
    this.key();
    const claims = this.read(req);
    if (!claims)
      throw new UnauthorizedException('Contexto de tienda requerido');
    if (
      write &&
      !this.equal(req.headers['x-tienda-csrf'], this.mac('csrf:' + claims.sid))
    ) {
      throw new ForbiddenException('Confirmación de contexto inválida');
    }
    req.tienda = {
      propietario: createHash('sha256')
        .update('tienda-owner-v1:' + claims.sid)
        .digest('hex'),
    };
  }
}
