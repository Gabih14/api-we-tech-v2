import { Column, Entity, PrimaryColumn } from 'typeorm';
import type {
  CotizacionCheckoutWg,
  ErrorLocalCheckoutWg,
  EstadoIntentoCheckoutWg,
  PagoLocalCheckoutWg,
  PresupuestoCongeladoWg,
  ReservaLocalCheckoutWg,
  SolicitudIntentoCheckoutWg,
  SolicitudIntentoPresupuestoWg,
} from './checkout-wg.types';

/** Dormida: no registrada en AppModule, sin FK a pedido, stock ni outbox. */
@Entity('checkout_wg_intento')
export class CheckoutWgIntento {
  @PrimaryColumn({ type: 'char', length: 36 }) id: string;
  @Column({ type: 'char', length: 64 }) ambito_hash: string;
  @Column({ type: 'char', length: 64, unique: true }) clave_hash: string;
  @Column({ type: 'char', length: 64 }) solicitud_hash: string;
  @Column({ type: 'varchar', length: 64, unique: true }) external_id: string;
  @Column({ type: 'int', nullable: true, unique: true }) pedido_id?:
    | number
    | null;
  @Column({ type: 'varchar', length: 24 }) estado: EstadoIntentoCheckoutWg;
  @Column({ type: 'json' }) solicitud:
    | SolicitudIntentoCheckoutWg
    | SolicitudIntentoPresupuestoWg;
  @Column({ type: 'json' }) cotizacion:
    | CotizacionCheckoutWg
    | PresupuestoCongeladoWg;
  @Column({ type: 'decimal', precision: 32, scale: 0 }) total_centavos: string;
  @Column({ type: 'json', nullable: true })
  reserva: ReservaLocalCheckoutWg | null;
  @Column({ type: 'json', nullable: true }) pago: PagoLocalCheckoutWg | null;
  @Column({ type: 'json', nullable: true }) error: ErrorLocalCheckoutWg | null;
  @Column({ type: 'bigint', unsigned: true }) creado_ms: string;
  @Column({ type: 'bigint', unsigned: true }) actualizado_ms: string;
}
