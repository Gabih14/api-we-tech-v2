import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { DiscountRule } from './discount-rule.entity';

export type DiscountRuleSetStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

@Entity('discount_rule_set')
export class DiscountRuleSet {
  @PrimaryGeneratedColumn({ type: 'int' })
  id: number;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'enum', enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] })
  status: DiscountRuleSetStatus;

  @Column({ name: 'version_number', type: 'int' })
  versionNumber: number;

  @CreateDateColumn({ name: 'created_at', type: 'datetime' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime' })
  updatedAt: Date;

  @Column({ name: 'published_at', type: 'datetime', nullable: true })
  publishedAt: Date | null;

  @OneToMany(() => DiscountRule, (rule) => rule.ruleSet, { cascade: true })
  rules: DiscountRule[];
}
