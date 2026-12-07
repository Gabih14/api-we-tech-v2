import type { ItemCheckoutERP } from './checkout-erp';

export type ItemEnvioERP = Pick<
  ItemCheckoutERP,
  'id' | 'descripcion' | 'precios'
>;

export abstract class LecturasEnvioERP {
  abstract listarItemsPorDistancia(): Promise<ItemEnvioERP[]>;
  abstract leerItemEnvio(itemId: string): Promise<ItemEnvioERP | null>;
}
