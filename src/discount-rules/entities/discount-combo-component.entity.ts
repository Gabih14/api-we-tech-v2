import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { DiscountSelector } from '../discount-rule.types';
import { DiscountRule } from './discount-rule.entity';

@Entity('discount_combo_component')
export class DiscountComboComponent {
  @PrimaryGeneratedColumn({ type: 'int' })
  id: number;

  @Column({ name: 'rule_id', type: 'int' })
  ruleId: number;

  @ManyToOne(() => DiscountRule, (rule) => rule.components, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'rule_id' })
  rule: DiscountRule;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'json' })
  selector: DiscountSelector;

  @Column({ name: 'required_quantity', type: 'int' })
  requiredQuantity: number;
}
