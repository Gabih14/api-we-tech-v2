export type DiscountPaymentMethod = 'online' | 'transfer';
export type DiscountRuleKind =
  | 'CATEGORY'
  | 'CATEGORY_QUANTITY'
  | 'INDIVIDUAL'
  | 'COMBO';

export type DiscountSelectorClause = {
  skus?: string[];
  skuPrefixes?: string[];
  parentSkus?: string[];
  attributes?: Record<string, string>;
  netWeightGrams?: number;
};

export type DiscountSelector = {
  category?: string;
  anyOf?: DiscountSelectorClause[];
};

export type DiscountProductInput = {
  key: string;
  sku: string;
  parentSku?: string | null;
  category?: string | null;
  attributes?: Record<string, string | null | undefined>;
  netWeightGrams?: number | null;
  quantity: number;
  unitPrice: number;
  couponPercentage?: number;
  legacyParts: Array<{
    quantity: number;
    percentage: number;
    subtotal: number;
    origin?: string;
  }>;
};

export type DiscountEvaluationLine = {
  key: string;
  sku: string;
  quantity: number;
  percentage: number;
  subtotal: number;
  origin: 'none' | 'coupon' | 'rule' | 'combo';
  ruleId: number | null;
};

export type DiscountEvaluationResult = {
  lines: DiscountEvaluationLine[];
  subtotal: number;
  savings: number;
};
