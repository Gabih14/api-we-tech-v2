import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { ErpCamino } from './erp-camino';
import { NgErpOperations } from './ng-erp-operations';

@Injectable()
export class ErpResolver {
  constructor(private readonly ng: NgErpOperations) {}

  caminoPedidoNuevo(): ErpCamino {
    return 'NG';
  }

  resolver(camino: ErpCamino): NgErpOperations {
    if (camino === 'NG') return this.ng;

    throw new ServiceUnavailableException('Camino ERP no disponible');
  }
}
