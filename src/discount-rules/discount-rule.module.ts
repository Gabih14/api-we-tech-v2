import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DiscountRuleAdminService } from './discount-rule-admin.service';
import {
  DiscountRuleController,
  DiscountShadowEvaluationController,
} from './discount-rule.controller';
import { DiscountShadowService } from './discount-shadow.service';
import { DiscountComboComponent } from './entities/discount-combo-component.entity';
import { DiscountConfiguration } from './entities/discount-configuration.entity';
import { DiscountRuleSet } from './entities/discount-rule-set.entity';
import { DiscountRuleTier } from './entities/discount-rule-tier.entity';
import { DiscountRule } from './entities/discount-rule.entity';
import { DiscountShadowEvaluation } from './entities/discount-shadow-evaluation.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature(
      [
        DiscountRuleSet,
        DiscountRule,
        DiscountRuleTier,
        DiscountComboComponent,
        DiscountConfiguration,
        DiscountShadowEvaluation,
      ],
      'back',
    ),
  ],
  controllers: [DiscountRuleController, DiscountShadowEvaluationController],
  providers: [DiscountRuleAdminService, DiscountShadowService],
  exports: [DiscountShadowService],
})
export class DiscountRuleModule {}
