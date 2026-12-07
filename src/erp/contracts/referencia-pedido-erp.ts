export interface ReferenciaPedidoERP {
  external_id: string;
  cliente_cuit: string;
  total: number;
}

export interface ReferenciaPedidoParaCobroERP extends ReferenciaPedidoERP {
  cliente_mail: string;
  creado: Date;
}
