import type { ItemCheckoutERP } from './contracts/checkout-erp';

/** Capacidades compartidas del checkout, expresadas con datos de la tienda. */
export abstract class AdaptadorERP {
  abstract leerItemCheckout(id: string): Promise<ItemCheckoutERP | null>;
}
