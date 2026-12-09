import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { exigirEscrituraErp } from './erp-write-policy';

export function rutaEscribeErp(method: string, path: string): boolean {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return false;
  // Estas operaciones sólo consultan ERP o escriben back.
  if (
    /^\/vta-cliente\/[^/]+\/direccion-link\/?$/.test(path) ||
    (method === 'DELETE' && /^\/colors\/[^/]+\/?$/.test(path)) ||
    (method === 'POST' && /^\/vta-cliente\/consulta\/?$/.test(path)) ||
    (method === 'POST' &&
      /^\/admin\/taxonomia\/arboles\/[^/]+\/atributos\/preview\/?$/.test(
        path,
      )) ||
    /^\/colors\/(legacy\/|migrate-legacy\/?$)/.test(path)
  )
    return false;
  return /^\/(stk-item|stk-existencia|stk-precio|stk-deposito|stk-familia|stk-atributo|sys-image|bas-moneda|vta-cliente|vta-comprobante|vta-comprobante-item|vta-comprobante-asiento|vta-cobro|vta-cobro-factura|vta-cobro-medio|cnt-asiento|cnt-movimiento|colors|admin\/taxonomia|espera)(\/|$)/.test(
    path,
  );
}

@Injectable()
export class ErpWriteGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    if (rutaEscribeErp(req.method, req.path)) exigirEscrituraErp();
    return true;
  }
}
