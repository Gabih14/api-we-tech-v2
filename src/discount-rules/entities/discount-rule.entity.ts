import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type {
  DiscountRuleKind,
  DiscountSelector,
} from '../discount-rule.types';
import { DiscountRuleSet } from './discount-rule-set.entity';
import { DiscountRuleTier } from './discount-rule-tier.entity';
import { DiscountComboComponent } from './discount-combo-component.entity';

@Entity('discount_rule')
export class DiscountRule {
  @PrimaryGeneratedColumn({ type: 'int' })
  id: number;

  @Column({ name: 'rule_set_id', type: 'int' })
  ruleSetId: number;

  @ManyToOne(() => DiscountRuleSet, (set) => set.rules, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'rule_set_id' })
  ruleSet: DiscountRuleSet;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({
    type: 'enum',
    enum: ['CATEGORY', 'CATEGORY_QUANTITY', 'INDIVIDUAL', 'COMBO'],
  })
  kind: DiscountRuleKind;

  @Column({ type: 'json', nullable: true })
  selector: DiscountSelector | null;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @OneToMany(() => DiscountRuleTier, (tier) => tier.rule, { cascade: true })
  tiers: DiscountRuleTier[];

  @OneToMany(() => DiscountComboComponent, (component) => component.rule, {
    cascade: true,
  })
  components: DiscountComboComponent[];
}
