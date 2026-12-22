// src/pedido/entities/pedido.entity.ts
import { Column, Entity, PrimaryGeneratedColumn, OneToMany } from 'typeorm';
import { PedidoItem } from './pedido-item.entity';
import { ERP_CAMINOS, type ErpCamino } from '../../erp/erp-camino';

export type PedidoEstado =
  | 'PENDIENTE'
  | 'APROBADO'
  | 'APROBADO_MANUAL'
  | 'CANCELADO'
  | 'CANCELADO_MANUAL'
  | 'ERROR_STOCK'
  | 'REQUIERE_ATENCION'
  | 'COMPROBANTE_ELIMINADO';

@Entity('pedido')
export class Pedido {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  cliente_cuit: string;

  @Column()
  cliente_nombre: string;

  @Column()
  external_id: string; // ID de Nave

  @Column({ type: 'char', length: 64, nullable: true, select: false })
  consumidor_hash: string | null;

  @Column({ type: 'enum', enum: [...ERP_CAMINOS], default: 'NG' })
  erp_camino: ErpCamino;

  @Column({ type: 'varchar', length: 36, nullable: true })
  stock_reserva_id: string | null;

  @Column()
  total: number;

  @Column({ default: 'PENDIENTE' })
  estado: PedidoEstado;

  @Column({ type: 'varchar', length: 255, nullable: true })
  motivo_cancelacion: string | null;

  @Column({ type: 'timestamp', nullable: true })
  recuperado: Date | null;

  @OneToMany(() => PedidoItem, (item) => item.pedido, { cascade: true })
  productos: PedidoItem[];

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  creado: Date;

  @Column({ type: 'timestamp', nullable: true })
  aprobado: Date | null;

  @Column()
  cliente_mail: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  telefono?: string;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  costo_envio: number;

  @Column({ type: 'decimal', precision: 8, scale: 2, nullable: true })
  distancia_envio: number | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  provincia_envio: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  departamento_envio: string | null;

  @Column({ type: 'int', nullable: true })
  delivery_config_id: number | null;

  // Información de cupón aplicado
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  descuento_cupon: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  codigo_cupon: string | null;

  @Column({
    type: 'enum',
    enum: ['pickup', 'shipping'],
    nullable: true,
    default: 'pickup',
  })
  delivery_method: 'pickup' | 'shipping';

  @Column({ type: 'varchar', length: 512, nullable: true })
  cliente_ubicacion: string;

  @Column({ type: 'varchar', length: 512, nullable: true })
  cliente_direccion: string | null;

  @Column({ type: 'varchar', length: 1024, nullable: true })
  cliente_direccion_link: string | null;

  @Column({ type: 'text', nullable: true })
  observaciones_direccion: string | null;

  @Column({
    type: 'enum',
    enum: ['online', 'transfer'],
    nullable: true,
    default: 'online',
  })
  metodo_pago: 'online' | 'transfer';

  @Column({ type: 'varchar', length: 4, nullable: true })
  comprobante_tipo: string | null;

  @Column({ type: 'varchar', length: 16, nullable: true })
  comprobante_numero: string | null;

  @Column({ type: 'varchar', length: 1, nullable: true })
  factura_tipo: 'A' | 'B' | null;

  @Column({ type: 'decimal', precision: 5, scale: 2, nullable: true })
  factura_iva_porcentaje: number | null;

  @Column({ type: 'decimal', precision: 12, scale: 2, nullable: true })
  factura_iva_importe: number | null;
}
