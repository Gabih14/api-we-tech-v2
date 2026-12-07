import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Like, Repository } from 'typeorm';
import { StkItem } from '../stk-item/entities/stk-item.entity';
import {
  LecturasEnvioERP,
  type ItemEnvioERP,
} from './contracts/lecturas-envio-erp';

const RELACIONES_PRECIO = ['stkPrecios', 'stkPrecios.moneda'];

@Injectable()
export class NgLecturasEnvio extends LecturasEnvioERP {
  constructor(
    @InjectRepository(StkItem) private readonly items: Repository<StkItem>,
  ) {
    super();
  }

  async listarItemsPorDistancia(): Promise<ItemEnvioERP[]> {
    const items = await this.items.find({
      where: { id: Like('ENV-%K-GM-DELIVERY') },
      relations: RELACIONES_PRECIO,
    });
    return items.map((item) => this.proyectar(item));
  }

  async leerItemEnvio(itemId: string): Promise<ItemEnvioERP | null> {
    const item = await this.items.findOne({
      where: { id: itemId },
      relations: RELACIONES_PRECIO,
    });
    return item ? this.proyectar(item) : null;
  }

  private proyectar(item: StkItem): ItemEnvioERP {
    return {
      id: item.id,
      descripcion: item.descripcion,
      precios: item.stkPrecios?.map(({ lista, precioVta, moneda }) => ({
        lista,
        precioVta,
        moneda: moneda && { id: moneda.id, cotizacion: moneda.cotizacion },
      })),
    };
  }
}
