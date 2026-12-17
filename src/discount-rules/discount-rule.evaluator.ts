import { BadRequestException } from '@nestjs/common';
import type { DiscountRule } from './entities/discount-rule.entity';
import type {
  DiscountEvaluationLine,
  DiscountEvaluationResult,
  DiscountPaymentMethod,
  DiscountProductInput,
  DiscountSelector,
} from './discount-rule.types';

const normalize = (value?: string | null) =>
  (value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

export function selectorMatches(
  selector: DiscountSelector | null | undefined,
  product: DiscountProductInput,
): boolean {
  if (!selector) return false;
  if (
    selector.category &&
    normalize(selector.category) !== normalize(product.category)
  )
    return false;
  if (!selector.anyOf?.length) return Boolean(selector.category);
  return selector.anyOf.some((clause) => {
    if (
      clause.skus?.length &&
      !clause.skus.some((sku) => normalize(sku) === normalize(product.sku))
    )
      return false;
    if (
      clause.skuPrefixes?.length &&
      !clause.skuPrefixes.some(
        (prefix) => prefix.length > 0 && product.sku.startsWith(prefix),
      )
    )
      return false;
    if (
      clause.parentSkus?.length &&
      !clause.parentSkus.some(
        (sku) => normalize(sku) === normalize(product.parentSku),
      )
    )
      return false;
    if (
      clause.netWeightGrams !== undefined &&
      product.netWeightGrams !== clause.netWeightGrams
    )
      return false;
    for (const [name, value] of Object.entries(clause.attributes ?? {})) {
      const actual = Object.entries(product.attributes ?? {}).find(
        ([key]) => normalize(key) === normalize(name),
      )?.[1];
      if (normalize(actual) !== normalize(value)) return false;
    }
    return true;
  });
}

const tierPercentage = (
  rule: DiscountRule,
  quantity: number,
  paymentMethod: DiscountPaymentMethod,
): number | null => {
  const tier = [...(rule.tiers ?? [])]
    .sort((a, b) => b.minimumQuantity - a.minimumQuantity)
    .find(
      (candidate) =>
        quantity >= candidate.minimumQuantity &&
        (candidate.maximumQuantity == null ||
          quantity <= candidate.maximumQuantity),
    );
  return tier
    ? paymentMethod === 'transfer'
      ? tier.transferPercentage
      : tier.onlinePercentage
    : null;
};

export function evaluateDiscountRules(
  products: DiscountProductInput[],
  rules: DiscountRule[],
  paymentMethod: DiscountPaymentMethod,
  rounding: 'integer' | 'cents' = 'integer',
): DiscountEvaluationResult {
  const round = (value: number) =>
    rounding === 'integer' ? Math.round(value) : Math.round(value * 100) / 100;
  const enabled = rules.filter((rule) => rule.enabled);
  const assignments = products.map(
    (
      product,
    ): {
      product: DiscountProductInput;
      percentage: number;
      origin: DiscountEvaluationLine['origin'];
      ruleId: number | null;
      comboUnits: number;
      comboRuleId: number | null;
    } => {
      let percentage = product.couponPercentage ?? 0;
      let origin: 'none' | 'coupon' | 'rule' | 'combo' =
        percentage > 0 ? 'coupon' : 'none';
      let ruleId: number | null = null;
      for (const rule of enabled.filter(
        (candidate) => candidate.kind !== 'COMBO',
      )) {
        if (!selectorMatches(rule.selector, product)) continue;
        const aggregate =
          rule.kind === 'CATEGORY_QUANTITY'
            ? products
                .filter((candidate) =>
                  selectorMatches(rule.selector, candidate),
                )
                .reduce((sum, candidate) => sum + candidate.quantity, 0)
            : product.quantity;
        const candidate = tierPercentage(rule, aggregate, paymentMethod);
        if (candidate != null && candidate > percentage) {
          percentage = candidate;
          origin = 'rule';
          ruleId = rule.id;
        }
      }
      return {
        product,
        percentage,
        origin,
        ruleId,
        comboUnits: 0,
        comboRuleId: null as number | null,
      };
    },
  );

  const usedByCombo = new Set<number>();
  for (const rule of enabled
    .filter((candidate) => candidate.kind === 'COMBO')
    .sort((a, b) => a.id - b.id)) {
    if ((rule.components?.length ?? 0) < 2) continue;
    const capacity = rule.components.map((component) => {
      const available = assignments.reduce(
        (sum, assignment, index) =>
          !usedByCombo.has(index) &&
          selectorMatches(component.selector, assignment.product)
            ? sum + assignment.product.quantity
            : sum,
        0,
      );
      return Math.floor(available / component.requiredQuantity);
    });
    const combos = Math.min(...capacity);
    if (!combos) continue;
    const percentage = tierPercentage(rule, combos, paymentMethod);
    if (percentage == null) continue;

    const allocations: Array<{ index: number; quantity: number }> = [];
    let beneficial = true;
    for (const component of rule.components) {
      let remaining = combos * component.requiredQuantity;
      const candidates = assignments
        .map((assignment, index) => ({ assignment, index }))
        .filter(
          ({ assignment, index }) =>
            !usedByCombo.has(index) &&
            selectorMatches(component.selector, assignment.product),
        )
        .sort(
          (a, b) =>
            b.assignment.product.unitPrice *
              (percentage - b.assignment.percentage) -
              a.assignment.product.unitPrice *
                (percentage - a.assignment.percentage) ||
            a.assignment.product.sku.localeCompare(b.assignment.product.sku),
        );
      for (const candidate of candidates) {
        const quantity = Math.min(
          remaining,
          candidate.assignment.product.quantity,
        );
        if (quantity > 0)
          allocations.push({ index: candidate.index, quantity });
        remaining -= quantity;
        if (!remaining) break;
      }
      if (remaining) beneficial = false;
    }
    const saving = allocations.reduce((sum, allocation) => {
      const assignment = assignments[allocation.index];
      return (
        sum +
        (assignment.product.unitPrice *
          allocation.quantity *
          (percentage - assignment.percentage)) /
          100
      );
    }, 0);
    if (!beneficial || saving <= 0) continue;
    for (const allocation of allocations) {
      const assignment = assignments[allocation.index];
      assignment.comboUnits += allocation.quantity;
      assignment.comboRuleId = rule.id;
      usedByCombo.add(allocation.index);
    }
    for (const allocation of allocations) {
      const assignment = assignments[allocation.index];
      if (assignment.comboUnits > 0) {
        assignment.origin = 'combo';
        // Store combo percentage separately without widening the internal type.
        (
          assignment as typeof assignment & { comboPercentage: number }
        ).comboPercentage = percentage;
      }
    }
  }

  const lines = assignments.flatMap((assignment) => {
    const comboPercentage = (
      assignment as typeof assignment & { comboPercentage?: number }
    ).comboPercentage;
    const normalQuantity = assignment.product.quantity - assignment.comboUnits;
    const make = (
      quantity: number,
      percentage: number,
      origin: typeof assignment.origin,
      ruleId: number | null,
    ) => ({
      key: assignment.product.key,
      sku: assignment.product.sku,
      quantity,
      percentage,
      subtotal: round(
        assignment.product.unitPrice * quantity * (1 - percentage / 100),
      ),
      origin,
      ruleId,
    });
    return [
      ...(assignment.comboUnits
        ? [
            make(
              assignment.comboUnits,
              comboPercentage!,
              'combo',
              assignment.comboRuleId,
            ),
          ]
        : []),
      ...(normalQuantity
        ? [
            make(
              normalQuantity,
              assignment.percentage,
              assignment.origin,
              assignment.ruleId,
            ),
          ]
        : []),
    ];
  });
  const subtotal = round(lines.reduce((sum, line) => sum + line.subtotal, 0));
  const gross = round(
    products.reduce(
      (sum, product) => sum + product.unitPrice * product.quantity,
      0,
    ),
  );
  if (!Number.isFinite(subtotal))
    throw new BadRequestException('Invalid discount result');
  return { lines, subtotal, savings: round(gross - subtotal) };
}
