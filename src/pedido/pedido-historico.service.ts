import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Pedido } from './entities/pedido.entity';
import { WgErpAdapter } from '../erp/wg/wg-erp.adapter';
import { objetoWg, WgApiError } from '../erp/wg/wg-api-error';

@Injectable()
export class PedidoHistoricoService {
  constructor(
    @InjectRepository(Pedido, 'back')
    private readonly pedidos: Repository<Pedido>,
    private readonly wg: WgErpAdapter,
  ) {}

  async consultar(externalId: string) {
    const local = await this.pedidos.findOneBy({ external_id: externalId });
    if (!local) throw new NotFoundException('Pedido no encontrado');
    if (local.erp_camino !== 'NG')
      throw new ConflictException(
        'Esta consulta corresponde a pedidos históricos NG',
      );
    try {
      const remoto = await this.wg.consultarPedido(externalId);
      if (remoto.caminoViejo !== true) {
        return { consulta: 'REQUIERE_REVISION', estadoLocal: local.estado };
      }
      const factura = objetoWg(remoto.factura);
      const camposDocumento = (valor: unknown) => {
        const doc = objetoWg(valor);
        if (!doc) return null;
        return Object.fromEntries(
          ['tipo', 'comprobante', 'total']
            .filter(
              (k) => typeof doc[k] === 'string' || typeof doc[k] === 'number',
            )
            .map((k) => [k, doc[k]]),
        );
      };
      return {
        consulta: 'HISTORICO',
        estadoLocal: local.estado,
        estado: remoto.estado,
        factura: camposDocumento(factura),
        saldo:
          typeof remoto.saldo === 'string' || typeof remoto.saldo === 'number'
            ? remoto.saldo
            : null,
        notaCredito: camposDocumento(remoto.notaCredito),
        reemplazaA: camposDocumento(remoto.reemplazaA),
      };
    } catch (error) {
      if (
        error instanceof WgApiError &&
        error.status === 404 &&
        error.motivo === 'recurso inexistente'
      ) {
        return { consulta: 'NO_ENCONTRADO_EN_WG', estadoLocal: local.estado };
      }
      // Red, autenticación, sinPedidos y contratos desconocidos no equivalen a 404 histórico.
      throw new ServiceUnavailableException({
        code: 'ERR_CONSULTA_HISTORICO',
        message: 'No se pudo verificar el pedido en el sistema de gestión.',
        retryable: true,
      });
    }
  }
}
