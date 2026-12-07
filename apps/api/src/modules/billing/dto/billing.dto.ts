import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const SUBSCRIPTION_STATUSES = [
  'active',
  'past_due',
  'grace',
  'suspended',
  'cancelled',
] as const;
export type SubscriptionStatusName = (typeof SUBSCRIPTION_STATUSES)[number];

export class CreatePlanDto {
  /** Stable slug, e.g. 'free' — referenced by subscriptions. */
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  key!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  /** Free trial: clients included once before a pass is needed. */
  @IsInt()
  @Min(0)
  @Max(100_000)
  includedClients!: number;

  /** Monthly price of the unlimited-client pass, in ngwee (K100 = 10000). */
  @IsInt()
  @Min(0)
  pricePerExtraClientMinor!: number;

  /** Flat monthly platform fee for the plan, in ngwee. 0 = none. */
  @IsOptional()
  @IsInt()
  @Min(0)
  basePriceMinor?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdatePlanDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  includedClients?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  pricePerExtraClientMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  basePriceMinor?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

/**
 * Issue one monthly invoice by hand — a backfill for a month the worker had
 * no base fee for, or a corrected period. `periodStart` accepts `YYYY-MM`
 * (or a full date, normalised to the first of that month).
 */
export class IssueInvoiceDto {
  @IsString()
  @MaxLength(40)
  tenantId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  periodStart?: string;
}

/**
 * Platform-admin override for one lender: switch plan, customise the free
 * trial size and/or the pass price (promotions), or suspend/reactivate.
 * `null` clears an override (e.g. promoting a lender back to the plan default).
 */
export class SetSubscriptionDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  planKey?: string;

  @IsOptional()
  @IsIn([...SUBSCRIPTION_STATUSES])
  status?: SubscriptionStatusName;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  includedClientsOverride?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  priceOverrideMinor?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  promoNote?: string;

  /** Audit note for the change (shown on the platform billing log). */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}
