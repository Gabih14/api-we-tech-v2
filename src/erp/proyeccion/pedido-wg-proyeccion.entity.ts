import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Pedido } from '../../pedido/entities/pedido.entity';
import type {
  ComprobanteVigenteD2Wg,
  MapeoD2Wg,
  PedidoD2Wg,
} from '../wg/wg-d2-contracts';

export const FUENTES_PROYECCION_WG = ['PEDIDO', 'COMPROBANTE_VIGENTE'] as const;
export type FuenteProyeccionWg = (typeof FUENTES_PROYECCION_WG)[number];
export type ObservacionProyeccionWg =
  | MapeoD2Wg<PedidoD2Wg>
  | MapeoD2Wg<ComprobanteVigenteD2Wg>;
export const ERRORES_PROYECCION_WG = [
  'RED',
  'TLS',
  'AUTENTICACION',
  'PERMISOS',
  'HTTP',
  'SIN_RESPUESTA',
  'CONTRATO_INVALIDO',
  'CONTRATO_EN_REVISION',
  'HISTORICO_REMOTO',
] as const;
export interface ErrorProyeccionWg {
  codigo: (typeof ERRORES_PROYECCION_WG)[number];
  http?: number;
}

/** Dormida: sólo se registra en un DataSource back cuando un consumidor la incorpore. */
@Entity('pedido_wg_proyeccion')
@Index('uq_pedido_wg_proyeccion_external_fuente', ['external_id', 'fuente'], {
  unique: true,
})
export class PedidoWgProyeccion {
  @PrimaryColumn({ type: 'int' }) pedido_id: number;
  @PrimaryColumn({
    type: 'varchar',
    length: 20,
    charset: 'ascii',
    collation: 'ascii_bin',
  })
  fuente: FuenteProyeccionWg;
  @ManyToOne(() => Pedido, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({
    name: 'pedido_id',
    foreignKeyConstraintName: 'fk_pedido_wg_proyeccion_pedido',
  })
  pedido: Pedido;
  @Column({
    type: 'varchar',
    length: 64,
    charset: 'ascii',
    collation: 'ascii_bin',
  })
  external_id: string;
  @Column({ type: 'bigint', unsigned: true }) secuencia: string;
  @Column({
    type: 'char',
    length: 36,
    charset: 'ascii',
    collation: 'ascii_bin',
  })
  token: string;
  @Column({ type: 'bigint', unsigned: true }) iniciada_en_ms: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) finalizada_en_ms:
    | string
    | null;
  @Column({
    type: 'varchar',
    length: 10,
    charset: 'ascii',
    collation: 'ascii_bin',
  })
  estado: 'EN_CURSO' | 'VALIDO' | 'REVISION' | 'ERROR';
  @Column({ type: 'json', nullable: true })
  observacion: ObservacionProyeccionWg | null;
  @Column({ type: 'json', nullable: true })
  ultima_valida: ObservacionProyeccionWg | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) valida_en_ms:
    | string
    | null;
  @Column({ type: 'json', nullable: true }) error: ErrorProyeccionWg | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) error_en_ms:
    | string
    | null;
  @Column({
    type: 'char',
    length: 64,
    charset: 'ascii',
    collation: 'ascii_bin',
    nullable: true,
  })
  resultado_hash: string | null;
}
