export {
  kwachaToMinor,
  minorToKwacha,
  minorToKwachaString,
  formatMinor,
  bpsOf,
} from './money';
export type { Ngwee } from './money';

export {
  buildSchedule,
  totalDueMinor,
  addMonthsUtc,
  addFrequency,
  firstDueDateFrom,
} from './loans/schedule';
export type {
  Schedule,
  ScheduleInput,
  ScheduleInstallment,
  Frequency,
  Structure,
} from './loans/schedule';

export {
  businessNow,
  businessDate,
  startOfBusinessDay,
  endOfBusinessDay,
  startOfBusinessMonth,
  startOfNextBusinessMonth,
  startOfBusinessMonthsAgo,
  businessMonthBounds,
  businessMonthLabels,
daysBetween,
subtractBusinessDays,
BUSINESS_TIME_ZONE,
  BUSINESS_UTC_OFFSET_MINUTES,
} from './time/clock';

export { allocateRepayment } from './loans/allocation';
export type {
  AllocationChange,
  AllocationResult,
  AllocatableInstallment,
  InstallmentState,
} from './loans/allocation';

export { originationFee } from './loans/fees';
export type { FeePlan, FeeTreatment } from './loans/fees';

export {
  dailyPenalty,
  penaltyCap,
  nextPenalty,
} from './loans/penalties';
export type { PenaltyTerms } from './loans/penalties';

export { rolloverPlan, rolloverBulletPlan } from './loans/rollover';
export type {
  RolloverPlan,
  RolloverInput,
  RolloverInstallment,
  BulletRolloverPlan,
} from './loans/rollover';

export {
  LOAN_TERMS_VERSION,
  buildLoanTerms,
  loanTermsCanonicalJson,
  describeLoanTerms,
  dateOnly,
} from './loans/terms';
export type {
  LoanTerms,
  LoanTermsInstallment,
  BuildLoanTermsInput,
} from './loans/terms';

export { repaymentPerformance, combinePerformance } from './loans/performance';
export { scoreBorrower } from './loans/behaviour';
export type {
  BorrowerBehaviour,
  BorrowerBand,
  BorrowerLoanHistory,
} from './loans/behaviour';
export type {
  RepaymentPerformance,
  PerformanceInstallment,
} from './loans/performance';

export {
  nominalInterestMinor,
  distributeInterest,
  interestPaidOnInstallment,
  remainingInterestMinor,
} from './loans/interest';

export {
  resolveCreditLimit,
  orderedTiers,
  DEFAULT_CREDIT_POLICY,
} from './policy';
export type {
  BorrowerStats,
  CreditPolicy,
  CreditPolicyRules,
  CreditResolution,
  CreditTier,
  LimitOverride,
} from './policy';

export {
  internalScore,
  bandFromScore,
  creditLimitKwacha,
  SCORE_MIN,
  SCORE_MAX,
} from './risk/score';
export type { RepaymentHistory, RiskBand } from './risk/score';

export {
  ALL_PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLES,
} from './permissions';
export type { PermissionKey } from './permissions';

export {
  DEFAULT_BILLING_PLAN,
  clientPassActive,
  clientPassPrice,
  trialClients,
  capacityStatus,
  validateBillingPlan,
  passExpiry,
} from './billing/capacity';
export type {
  BillingPlanShape,
  SubscriptionShape,
  CapacityStatus,
} from './billing/capacity';

export {
  PAYMENT_STATUSES,
  PAYMENT_PURPOSES,
  PAYMENT_METHODS,
  PAYMENT_PROVIDERS,
  canTransition,
  assertTransition,
  isTerminal,
  isSettled,
  requiresPhone,
  providerFromPhone,
  isWalletPurpose,
  WALLET_PURPOSES,
} from './payments/state-machine';
export type { WalletPurpose } from './payments/state-machine';

export { railFeeMinor, DEFAULT_LIPILA_FEES } from './payments/rail-fees';
export type { RailFeeSchedule, RailFeeTable } from './payments/rail-fees';
export type {
  PaymentStatus,
  PaymentPurpose,
  PaymentMethod,
  PaymentProvider,
} from './payments/state-machine';
