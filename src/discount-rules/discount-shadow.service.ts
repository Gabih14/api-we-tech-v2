import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { Repository } from 'typeorm';
import { evaluateDiscountRules } from './discount-rule.evaluator';
import type {
  DiscountPaymentMethod,
  DiscountProductInput,
} from './discount-rule.types';
import { DiscountConfiguration } from './entities/discount-configuration.entity';
import { DiscountRule } from './entities/discount-rule.entity';
import { DiscountShadowEvaluation } from './entities/discount-shadow-evaluation.entity';

@Injectable()
export class DiscountShadowService {
  private readonly logger = new Logger(DiscountShadowService.name);
  private readonly cache = new Map<number, DiscountRule[]>();

  constructor(
    @InjectRepository(DiscountConfiguration, 'back')
    private readonly configuration: Repository<DiscountConfiguration>,
    @InjectRepository(DiscountRule, 'back')
    private readonly rules: Repository<DiscountRule>,
    @InjectRepository(DiscountShadowEvaluation, 'back')
    private readonly evaluations: Repository<DiscountShadowEvaluation>,
  ) {}

  async compare(input: {
    source: 'PEDIDO' | 'WG_QUOTE';
    paymentMethod: DiscountPaymentMethod;
    products: DiscountProductInput[];
    rounding?: 'integer' | 'cents';
  }): Promise<void> {
    let ruleSetId: number | null = null;
    try {
      const current = await this.configuration.findOneBy({ id: 1 });
      ruleSetId = current?.publishedRuleSetId ?? null;
      if (!ruleSetId) return;
      let rules = this.cache.get(ruleSetId);
      if (!rules) {
        rules = await this.rules.find({
          where: { ruleSetId, enabled: true },
          relations: { tiers: true, components: true },
          order: { id: 'ASC', tiers: { minimumQuantity: 'ASC' } },
        });
        this.cache.clear();
        this.cache.set(ruleSetId, rules);
      }
      const shadow = evaluateDiscountRules(
        input.products,
        rules,
        input.paymentMethod,
        input.rounding,
      );
      const legacySubtotal = input.products.reduce(
        (sum, product) =>
          sum +
          product.legacyParts.reduce(
            (partSum, part) => partSum + part.subtotal,
            0,
          ),
        0,
      );
      const difference =
        Math.round((shadow.subtotal - legacySubtotal) * 100) / 100;
      await this.save({
        id: randomUUID(),
        source: input.source,
        ruleSetId,
        paymentMethod: input.paymentMethod,
        status: Math.abs(difference) < 0.01 ? 'MATCH' : 'DIFF',
        legacySubtotal,
        shadowSubtotal: shadow.subtotal,
        differenceAmount: difference,
        detail: {
          legacy: input.products.map(({ key, sku, legacyParts }) => ({
            key,
            sku,
            parts: legacyParts,
          })),
          shadow: shadow.lines,
        },
        error: null,
      });
    } catch (error) {
      this.logger.warn(
        `Discount shadow evaluation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      await this.save({
        id: randomUUID(),
        source: input.source,
        ruleSetId,
        paymentMethod: input.paymentMethod,
        status: 'ERROR',
        legacySubtotal: 0,
        shadowSubtotal: 0,
        differenceAmount: 0,
        detail: null,
        error: (error instanceof Error ? error.message : String(error)).slice(
          0,
          500,
        ),
      }).catch(() => undefined);
    }
  }

  private async save(values: Partial<DiscountShadowEvaluation>) {
    await this.evaluations.save(this.evaluations.create(values));
  }
}
