export interface IdentificadorItemERP {
  id: string;
  idPadre: string | null;
  grupo: string | null;
}

export interface PrecioCheckoutERP {
  lista: string;
  precioVta: string | null;
  moneda?: { id: string; cotizacion: string | null } | null;
}

export interface ItemCheckoutERP extends IdentificadorItemERP {
  descripcion: string | null;
  precios?: PrecioCheckoutERP[];
}
