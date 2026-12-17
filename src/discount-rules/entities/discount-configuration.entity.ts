import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('discount_configuration')
export class DiscountConfiguration {
  @PrimaryColumn({ type: 'tinyint' })
  id: number;

  @Column({ name: 'published_rule_set_id', type: 'int', nullable: true })
  publishedRuleSetId: number | null;
}
