export type FacturaWgV3 = 'X' | 'A' | 'B';
export type MedioWgV3 = 'online' | 'transfer';

export interface DireccionWgV3 {
  calle: string;
  numero: string | null;
  sinNumero: boolean;
  localidad: string;
  departamento: string;
  provincia: string;
  pais: string;
  codigoPostal: string | null;
  referencia?: string;
}

export interface SolicitudCotizacionWgV3 {
  version: 1;
  productos: { sku: string; cantidad: number }[];
  medio: MedioWgV3;
  factura: FacturaWgV3;
  documento: { tipo: 'CUIT' | 'DNI'; numero: string };
  codigoCupon?: string;
  entrega:
    | { modo: 'pickup' }
    | {
        modo: 'shipping';
        direccion: DireccionWgV3;
        pin: { latitud: string; longitud: string };
        revision: number;
      };
}

export interface LineaCotizacionWgV3 {
  sku: string;
  descripcion: string | null;
  cantidad: number;
  monedaOrigen: 'PES' | 'DOL';
  precioMinoristaOrigen: string;
  cotizacionDolar: string | null;
  /** MINORISTA en pesos, antes de IVA. */
  precioUnitarioPesos: string;
  /** Con el IVA que corresponda; es el precio de contratoWg.items. */
  precioUnitarioFinalPesos: string;
  alicuota: string;
  descuentoPorcentaje: string;
  descuentoOrigen: 'ninguno' | 'producto' | 'cupon' | 'combo';
  pesoEstado: 'DETERMINADO' | 'PESO_NO_DETERMINABLE';
  pesoNetoUnitarioMiligramos: string | null;
  subtotalCentavos: string;
}

export interface CotizacionWgV3 {
  contrato: 'WG_COTIZACION_V1';
  version: 1;
  cotizacionId: string;
  huellaSolicitud: string;
  emitidaEn: string;
  venceEn: string;
  compraHabilitada: false;
  lista: 'MINORISTA';
  factura: FacturaWgV3;
  medio: MedioWgV3;
  moneda: 'PES';
  lineas: LineaCotizacionWgV3[];
  entrega: null | {
    revision: number;
    direccion: DireccionWgV3;
    textoConfirmable: string;
    pin: { latitud: string; longitud: string };
    distanciaMetros: string;
    kilometrosTarifarios: number;
  };
  /** Null si algun producto no tiene peso neto determinable. */
  pesoTotalMiligramos: string | null;
  /** Suma de los pesos conocidos; unica base del envio gratuito. */
  pesoConocidoMiligramos: string;
  envio: {
    tarifaBaseCentavos: string;
    bonificacionCentavos: string;
    costoCentavos: string;
    costo: string;
    gratuitoPorPeso: boolean;
  };
  subtotalProductosCentavos: string;
  totalCentavos: string;
  contratoWg: {
    items: { item: string; cantidad: number; precio: string; ajuste: number }[];
    envio: { costo: string };
  };
}

export interface RevalidacionCotizacionWgV3 {
  cotizacionId: string;
  solicitud: SolicitudCotizacionWgV3;
}
