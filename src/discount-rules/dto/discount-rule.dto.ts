import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import type { DiscountSelector } from '../discount-rule.types';

export class CreateDiscountRuleSetDto {
  @IsString()
  @IsNotEmpty()
  name: string;
}

export class DiscountTierDto {
  @IsInt()
  @Min(1)
  minimumQuantity: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maximumQuantity?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  onlinePercentage?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  transferPercentage?: number | null;
}

export class DiscountComboComponentDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsObject()
  selector: DiscountSelector;

  @IsInt()
  @Min(1)
  requiredQuantity: number;
}

export class UpsertDiscountRuleDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsIn(['CATEGORY', 'CATEGORY_QUANTITY', 'INDIVIDUAL', 'COMBO'])
  kind: 'CATEGORY' | 'CATEGORY_QUANTITY' | 'INDIVIDUAL' | 'COMBO';

  @IsOptional()
  @IsObject()
  selector?: DiscountSelector | null;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DiscountTierDto)
  tiers: DiscountTierDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DiscountComboComponentDto)
  components?: DiscountComboComponentDto[];
}

export class ShadowEvaluationQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsIn(['PEDIDO', 'WG_QUOTE'])
  source?: 'PEDIDO' | 'WG_QUOTE';

  @IsOptional()
  @IsIn(['MATCH', 'DIFF', 'ERROR'])
  status?: 'MATCH' | 'DIFF' | 'ERROR';

  @IsOptional()
  @IsIn(['online', 'transfer'])
  paymentMethod?: 'online' | 'transfer';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ruleSetId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 50;
}
