import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

@Entity('discount_shadow_evaluation')
export class DiscountShadowEvaluation {
  @PrimaryColumn({ type: 'char', length: 36 })
  id: string;

  @Column({ type: 'enum', enum: ['PEDIDO', 'WG_QUOTE'] })
  source: 'PEDIDO' | 'WG_QUOTE';

  @Column({ name: 'rule_set_id', type: 'int', nullable: true })
  ruleSetId: number | null;

  @Column({ name: 'payment_method', type: 'enum', enum: ['online', 'transfer'] })
  paymentMethod: 'online' | 'transfer';

  @Column({ type: 'enum', enum: ['MATCH', 'DIFF', 'ERROR'] })
  status: 'MATCH' | 'DIFF' | 'ERROR';

  @Column({ name: 'legacy_subtotal', type: 'decimal', precision: 14, scale: 2 })
  legacySubtotal: number;

  @Column({ name: 'shadow_subtotal', type: 'decimal', precision: 14, scale: 2 })
  shadowSubtotal: number;

  @Column({
    name: 'difference_amount',
    type: 'decimal',
    precision: 14,
    scale: 2,
  })
  differenceAmount: number;

  @Column({ type: 'json', nullable: true })
  detail: unknown;

  @Column({ type: 'varchar', length: 500, nullable: true })
  error: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;
}
