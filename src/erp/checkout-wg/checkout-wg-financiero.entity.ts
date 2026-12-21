import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Entrada interna de un verificador de confianza; NO es el body de un webhook. */
export interface PagoVerificadoCheckoutWg {
  intentoId: string;
  externalId: string;
  medio: 'NAVE' | 'TRANSFERENCIA';
  operacion: string;
  referencia: string;
  importeCentavos: string;
  moneda: string;
  tarjeta?: 'debito' | 'credito';
  operacionPreparacion?: string;
  fueraDeTermino?: boolean;
  /** Trusted verifier only; captured funds are retained without dispatch. */
  revisionVerificacion?: 'IMPORTE_NO_COINCIDE';
  acreditado: true;
  identidadVerificada: true;
}
export type EstadoFinancieroWg =
  | 'PENDIENTE_WG'
  | 'INCIERTO_WG'
  | 'GUARDADO_WG'
  | 'RECIBIDO_WG'
  | 'REVISION';

/** Dormida, solo back. No guarda tokens, cuerpos de webhook ni datos personales. */
@Entity('checkout_wg_pago')
export class CheckoutWgPagoRegistro {
  @PrimaryColumn({ type: 'char', length: 64 }) id: string;
  @Column({ type: 'char', length: 64, nullable: true, unique: true })
  clave_operacion: string | null;
  @Column({ type: 'char', length: 64, nullable: true, unique: true })
  clave_referencia: string | null;
  @Column({ type: 'char', length: 64, nullable: true }) conflicto_con:
    | string
    | null;
  @Column({ type: 'char', length: 36, nullable: true }) intento_id:
    | string
    | null;
  @Column({ type: 'int', nullable: true }) pedido_id: number | null;
  @Column({ type: 'int', nullable: true, unique: true }) outbox_id:
    | number
    | null;
  @Column({ type: 'varchar', length: 64 }) external_id: string;
  @Column({ type: 'decimal', precision: 32, scale: 0 })
  importe_centavos: string;
  @Column({ type: 'json' }) evidencia: PagoVerificadoCheckoutWg;
  @Column({ type: 'varchar', length: 24 }) estado: EstadoFinancieroWg;
  @Column({ type: 'boolean', default: false }) recibido_wg: boolean;
  @Column({ type: 'smallint', nullable: true }) ultimo_http: number | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) ultimo_motivo:
    | string
    | null;
  @Column({ type: 'bigint', unsigned: true }) creado_ms: string;
  @Column({ type: 'bigint', unsigned: true }) actualizado_ms: string;
}
