import { Controller, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthType } from '../common/decorators/auth-type.decorator';
import { TiendaContextService } from './tienda-context.service';

@Controller('tienda')
export class TiendaController {
  constructor(private readonly contexts: TiendaContextService) {}
  @Post('contexto')
  @AuthType('public')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  crear(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.contexts.issue(req, res);
  }
}
