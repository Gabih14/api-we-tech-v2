import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { AltaPedidoWg } from '../wg/wg-contracts';
import type { CobroWg } from '../wg/wg-payment';
import type { ResultadoPedidoERP } from '../contracts/pedido-erp';

export type EstadoOutbox =
  | 'PENDIENTE'
  | 'PROCESANDO'
  | 'COMPLETADA'
  | 'BLOQUEADA'
  | 'REVISION';
export type AccionOutbox =
  | 'ENVIAR'
  | 'CONCILIAR'
  | 'VERIFICAR_PAGO'
  | 'V5_ENVIAR'
  | 'V5_CONCILIAR'
  | 'V5_VERIFICAR';
export type EventoPagoWg = {
  medio: CobroWg['medio'];
  referencia: string | null;
  operacion: string | null;
  importeCentavos: number | null;
  moneda?: string | null;
  importeOriginal?: string | null;
  tarjeta?: CobroWg['tarjeta'];
  fueraDeTermino?: boolean;
  identidadVerificada: boolean;
};

export type PayloadOutbox =
  | { tipo: 'ALTA'; cuerpo: AltaPedidoWg }
  | { tipo: 'COBRO'; evento: EventoPagoWg; cuerpo: CobroWg | null };

@Entity('erp_outbox')
export class ErpOutbox {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'int', nullable: true }) pedido_id: number | null;
  @Column({ type: 'varchar', length: 64 }) external_id: string;
  @Column({ type: 'varchar', length: 2, nullable: true }) erp_camino:
    | 'NG'
    | 'WG'
    | null;
  @Column({ type: 'varchar', length: 5 }) tipo: PayloadOutbox['tipo'];
  @Column({ type: 'char', length: 64, unique: true }) clave: string;
  @Column({ type: 'char', length: 64, unique: true, nullable: true })
  clave_pago: string | null;
  @Column({ type: 'char', length: 64 }) hash_payload: string;
  @Column({ type: 'simple-json' }) payload: PayloadOutbox;
  @Column({ type: 'int', nullable: true }) depende_de: number | null;
  @Column({ type: 'varchar', length: 12 }) estado: EstadoOutbox;
  @Column({ type: 'varchar', length: 14 }) accion: AccionOutbox;
  @Column({ type: 'int', default: 0 }) intentos: number;
  @Column({ type: 'datetime' }) proximo_intento: Date;
  @Column({ type: 'datetime', nullable: true }) vence_lease: Date | null;
  @Column({ type: 'char', length: 36, nullable: true }) token_reclamo:
    | string
    | null;
  @Column({ type: 'smallint', nullable: true }) ultimo_http: number | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) ultimo_motivo:
    | string
    | null;
  @Column({ type: 'simple-json', nullable: true }) detalle: unknown;
  @Column({ type: 'simple-json', nullable: true })
  respuesta: ResultadoPedidoERP | null;
  @Column({ type: 'datetime' }) creado: Date;
}
