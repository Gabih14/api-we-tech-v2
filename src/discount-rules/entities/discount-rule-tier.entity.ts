import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { DiscountRule } from './discount-rule.entity';

const decimalNumber = {
  to: (value: number | null) => value,
  from: (value: string | null) => (value == null ? null : Number(value)),
};

@Entity('discount_rule_tier')
export class DiscountRuleTier {
  @PrimaryGeneratedColumn({ type: 'int' })
  id: number;

  @Column({ name: 'rule_id', type: 'int' })
  ruleId: number;

  @ManyToOne(() => DiscountRule, (rule) => rule.tiers, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rule_id' })
  rule: DiscountRule;

  @Column({ name: 'minimum_quantity', type: 'int' })
  minimumQuantity: number;

  @Column({ name: 'maximum_quantity', type: 'int', nullable: true })
  maximumQuantity: number | null;

  @Column({
    name: 'online_percentage',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
    transformer: decimalNumber,
  })
  onlinePercentage: number | null;

  @Column({
    name: 'transfer_percentage',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
    transformer: decimalNumber,
  })
  transferPercentage: number | null;
}
