import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import {
  TiendaContextService,
  type TiendaRequest,
} from './tienda-context.service';

@Injectable()
export class TiendaGuard implements CanActivate {
  constructor(private readonly contexts: TiendaContextService) {}
  canActivate(context: ExecutionContext): boolean {
    this.contexts.verify(context.switchToHttp().getRequest<TiendaRequest>());
    return true;
  }
}
