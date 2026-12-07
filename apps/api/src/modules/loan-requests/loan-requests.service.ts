import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  buildLoanTerms,
  buildSchedule,
  distributeInterest,
  firstDueDateFrom,
  kwachaToMinor,
  loanTermsCanonicalJson,
  minorToKwacha,
  nominalInterestMinor,
  originationFee,
  type Frequency,
} from '@kumvwa/core';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';

import type { TokenClaims } from '../../common/crypto/token.service';
import {
  missingRequirements,
  resolveRequirements,
} from '../../common/requirements/profile-requirements';
import { ENV, type Env } from '../../config/env';
import { PrismaService } from '../../infra/prisma.module';
import { AuditService } from '../audit/audit.service';
import { AuditTrailService } from '../audit-trail/audit-trail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { WalletService } from '../payments/wallet.service';
import { PlatformService } from '../admin/platform.service';
import { PolicyService } from '../policy/policy.service';
import type {
  ApproveRequestDto,
  CreateLoanRequestDto,
  RejectRequestDto,
} from './dto/loan-requests.dto';

type Claims = {
  role?: string | null;
  tenantId?: string | null;
  clientId?: string | null;
};

/**
 * The borrower-facing wording depends on whether the money actually left. A
 * loan that is approved but undisbursed must not tell the borrower the loan is
 * "active" — from their side nothing has happened yet.
 */
/**
 * The only thing a borrower is ever told when their lender cannot fund a loan.
 * Deliberately free of any hint about the lender's balance: a borrower must
 * not be able to infer, or probe, another business's finances through this
 * endpoint. The lender sees the real reason in their own console.
 */
const CANT_PROCESS_LOAN = 'This loan cannot be processed right now. Please try again later.';

function disbursedErrorText(disbursed: boolean): string {
  return disbursed
    ? 'Your loan request was approved and the funds have been sent to your mobile-money number.'
    : 'Your loan request was approved. We are releasing the funds to your mobile-money number.';
}

@Injectable()
export class LoanRequestsService {
  private readonly logger = new Logger(LoanRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly trail: AuditTrailService,
    private readonly notify: NotificationsService,
    private readonly platform: PlatformService,
    private readonly payments: PaymentsService,
    private readonly wallet: WalletService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ─────────────── client: create ───────────────

  async create(clientId: string, dto: CreateLoanRequestDto) {
    const link = await this.prisma.clientLenderLink.findUnique({
      where: { clientId_tenantId: { clientId, tenantId: dto.lenderId } },
    });
    if (!link) throw new NotFoundException('Lender not linked to your profile');

    // Only VERIFIED tenants receive requests (BOZ gate, same as lending).
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: dto.lenderId },
    });
    if (!tenant || tenant.status !== 'active') {
      throw new ForbiddenException('This lender is not currently accepting requests');
    }

    // ── Lender-defined profile requirements ──
    // The application screen shows this same checklist, but the server is the
    // authority: a borrower cannot reach an underwriting queue with a profile
    // the lender said it needs complete.
    const [applicant, requirementRows, answers] = await Promise.all([
      this.prisma.client.findUnique({
        where: { id: clientId },
        select: {
          email: true,
          nrcHash: true,
          dob: true,
          address: true,
          employmentStatus: true,
          educationLevel: true,
          incomeBand: true,
          kinName: true,
          kinPhone: true,
          kin2Name: true,
          kin2Phone: true,
          nrcPhotoFileId: true,
          nrcBackPhotoFileId: true,
        },
      }),
      this.prisma.lenderRequirement.findMany({
        where: { tenantId: dto.lenderId },
      }),
      this.prisma.clientRequirementValue.findMany({
        where: { clientId, tenantId: dto.lenderId },
      }),
    ]);
    if (!applicant) throw new NotFoundException('Client not found');
    const values: Record<string, string> = {};
    for (const a of answers) values[a.field] = a.value;
    const missing = missingRequirements(resolveRequirements(requirementRows), applicant, values);
    if (missing.length > 0) {
      throw new BadRequestException(
        `Before applying to ${tenant.name}, add: ` + `${missing.map((m) => m.label).join(', ')}.`,
      );
    }

    if (dto.termCount > this.env.REQUEST_MAX_TERM) {
      throw new BadRequestException(
        `Maximum repayment term is ${this.env.REQUEST_MAX_TERM} months`,
      );
    }

    // Platform-wide ceiling, set by a platform admin. It sits above the
    // per-client credit limit so it is only ever the tighter of the two, and 0
    // disables it — a lender can always lend up to the borrower's own limit.
    const platformCapMinor = await this.platform.value<number>('max_loan_amount_minor');
    if (platformCapMinor > 0 && kwachaToMinor(dto.amount) > BigInt(platformCapMinor)) {
      throw new BadRequestException(
        `Amounts above K${minorToKwacha(BigInt(platformCapMinor))} are not available on the platform`,
      );
    }

    // ── Server-enforced credit policy (the app only displays it) ──
    // The ladder is per-lender; hard blocks (overdue/defaulted) are platform-wide.
    // Refusal reads blockedReason, NOT tier, because a pending application
    // resolves with the borrower's real tier AND blockedReason set (the banner
    // keeps showing capacity; only the submit is gated).
    const resolution = await this.policy.resolve(clientId, dto.lenderId);
    const amountMinor = kwachaToMinor(dto.amount);

    if (resolution.blockedReason) {
      throw new ForbiddenException(resolution.blockedReason);
    }
    if (amountMinor < kwachaToMinor(this.env.REQUEST_MIN_KWACHA)) {
      throw new BadRequestException(`Minimum request is K${this.env.REQUEST_MIN_KWACHA}`);
    }
    if (amountMinor > kwachaToMinor(resolution.limitKwacha)) {
      throw new ForbiddenException(`Amount above your limit of K${resolution.limitKwacha}`);
    }
    if (dto.termCount > resolution.maxTermMonths) {
      throw new ForbiddenException(
        `Maximum repayment term for your tier is ${resolution.maxTermMonths} months`,
      );
    }

    // A lender with no money cannot lend. Refused here, before the borrower
    // ever sees a pending request that could not be honoured — and without
    // saying why.
    if (!(await this.payments.canFundLoan(dto.lenderId, amountMinor))) {
      throw new ForbiddenException(CANT_PROCESS_LOAN);
    }

    const request = await this.prisma.loanRequest.create({
      data: {
        tenantId: dto.lenderId,
        clientId,
        amount: amountMinor,
        termCount: dto.termCount,
        purpose: dto.purpose.trim(),
      },
    });

    // The application opens the loan's trail, so the timeline starts at the
    // borrower's own request rather than at the lender's approval.
    await this.trail.record({
      tenantId: dto.lenderId,
      streamType: 'loan_request',
      streamId: request.id,
      action: 'loan_request.submitted',
      actorType: 'client',
      actorId: clientId,
      after: {
        amountMinor,
        termCount: dto.termCount,
        purpose: request.purpose,
        tier: resolution.tier,
        policyVersion: resolution.policyVersion,
      },
      amountMinor,
      currency: 'ZMW',
    });

    const owner = await this.prisma.user.findFirst({
      where: { tenantId: dto.lenderId, role: 'tenant_owner' },
    });
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
    });
    if (owner && client) {
      await this.notify.create(
        owner.id,
        'loan_request',
        'New loan request',
        `${client.firstName} ${client.lastName} requested ` +
          `K${minorToKwacha(amountMinor)} over ${dto.termCount} months. ` +
          'Review it in Loan Requests.',
        { requestId: request.id },
      );
    }

    await this.audit.record({
      actorId: clientId,
      action: 'loan_request.create',
      trail: false, // the trail entry is the stream's first fact
      description: `Client submitted a loan request for K${minorToKwacha(amountMinor)} over ${dto.termCount} months`,
      entity: 'LoanRequest',
      entityId: request.id,
      tenantId: dto.lenderId,
      diff: {
        amountMinor: amountMinor.toString(),
        termCount: dto.termCount,
        tier: resolution.tier,
        policyVersion: resolution.policyVersion,
      },
    });

    return {
      id: request.id,
      status: request.status,
      amount: dto.amount,
      termCount: dto.termCount,
      lenderName: tenant.name,
    };
  }

  // ─────────────── reads (role-scoped) ───────────────

  async list(claims: Claims, status?: string) {
    const where =
      claims.role === 'client'
        ? {
            clientId: claims.clientId!,
            ...(status ? { status: status as never } : {}),
          }
        : {
            tenantId: claims.tenantId!,
            ...(status ? { status: status as never } : {}),
          };

    const rows = await this.prisma.loanRequest.findMany({
      where,
      include: {
        client: {
          select: {
            firstName: true,
            lastName: true,
            phone: true,
            profileCompletedAt: true,
            employmentStatus: true,
            educationLevel: true,
            incomeBand: true,
            kinName: true,
            kinPhone: true,
            kin2Name: true,
            kin2Phone: true,
          },
        },
        tenant: { select: { name: true } },
        loan: { select: { id: true } },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], // pending first
      take: 100,
    });

    return { items: rows.map((r) => this.toJson(r)) };
  }

  async get(claims: Claims, id: string) {
    const r = await this.prisma.loanRequest.findUnique({
      where: { id },
      include: {
        client: {
          select: {
            firstName: true,
            lastName: true,
            phone: true,
            profileCompletedAt: true,
            employmentStatus: true,
            educationLevel: true,
            incomeBand: true,
            kinName: true,
            kinPhone: true,
            kin2Name: true,
            kin2Phone: true,
          },
        },
        tenant: { select: { name: true } },
        loan: { select: { id: true } },
      },
    });
    if (!r) throw new NotFoundException('Request not found');
    if (claims.role === 'client' && r.clientId !== claims.clientId) {
      throw new NotFoundException('Request not found');
    }
    if (claims.role !== 'client' && r.tenantId !== claims.tenantId) {
      throw new NotFoundException('Request not found');
    }
    return this.toJson(r);
  }

  private toJson(r: {
    id: string;
    clientId: string;
    client: {
      firstName: string;
      lastName: string;
      phone: string;
      profileCompletedAt?: Date | null;
      employmentStatus?: string | null;
      educationLevel?: string | null;
      incomeBand?: string | null;
      kinName?: string | null;
      kinPhone?: string | null;
      kin2Name?: string | null;
      kin2Phone?: string | null;
    };
    tenantId: string;
    tenant: { name: string };
    amount: bigint;
    termCount: number;
    purpose: string;
    status: string;
    feedback: string | null;
    loan: { id: string } | null;
    createdAt: Date;
    reviewedAt: Date | null;
  }) {
    return {
      id: r.id,
      clientId: r.clientId,
      clientName: `${r.client.firstName} ${r.client.lastName}`.trim(),
      phone: r.client.phone,
      clientProfile: {
        completedAt: r.client.profileCompletedAt ?? null,
        employmentStatus: r.client.employmentStatus ?? null,
        educationLevel: r.client.educationLevel ?? null,
        incomeBand: r.client.incomeBand ?? null,
        nextOfKinName: r.client.kinName ?? null,
        nextOfKinPhone: r.client.kinPhone ?? null,
        secondNextOfKinName: r.client.kin2Name ?? null,
        secondNextOfKinPhone: r.client.kin2Phone ?? null,
      },
      lenderId: r.tenantId,
      lenderName: r.tenant.name,
      amount: minorToKwacha(r.amount),
      amountMinor: r.amount.toString(),
      termCount: r.termCount,
      purpose: r.purpose,
      status: r.status,
      feedback: r.feedback,
      loanId: r.loan?.id ?? null,
      requestedAt: r.createdAt,
      reviewedAt: r.reviewedAt,
    };
  }

  // ─────────────── lender: approve ───────────────

  /** `LN-YYYY-00001` — sequential per calendar year, unique per lender.
   *  Computed inside the tx so the number is picked under the same
   *  transaction that creates the loan; the unique index backs it up. */
  private async nextLoanRef(tx: {
    loan: {
      count(args: { where: { loanRef: { startsWith: string } } }): Promise<number>;
    };
  }): Promise<string> {
    const year = new Date().getUTCFullYear();
    const prefix = `LN-${year}-`;
    const count = await tx.loan.count({
      where: { loanRef: { startsWith: prefix } },
    });
    return `${prefix}${String(count + 1).padStart(5, '0')}`;
  }

  async approve(tenantId: string, actorId: string, requestId: string, dto: ApproveRequestDto) {
    // Fast, honest refusal before any row is locked: approving a loan the
    // lender cannot fund would leave the borrower waiting on a payout that can
    // never be sent. Same neutral wording as the borrower path.
    const pending = await this.prisma.loanRequest.findUnique({
      where: { id: requestId },
      select: { tenantId: true, amount: true },
    });
    if (
      pending &&
      pending.tenantId === tenantId &&
      !(await this.payments.canFundLoan(tenantId, pending.amount))
    ) {
      throw new ForbiddenException(CANT_PROCESS_LOAN);
    }

    // Serialize concurrent reviews on this request.
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "LoanRequest" WHERE id = ${requestId} FOR UPDATE`;

      const r = await tx.loanRequest.findUnique({ where: { id: requestId } });
      if (!r || r.tenantId !== tenantId) {
        throw new NotFoundException('Request not found');
      }
      if (r.status !== 'pending') {
        throw new ConflictException('Request already reviewed');
      }

      const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
      if (!tenant || tenant.status !== 'active') {
        throw new ForbiddenException('Tenant verification required');
      }

      // Product terms (first active product when none pinned) supply the
      // M4 knobs: frequency, origination fee, penalty settings.
      const product = dto.productId
        ? await tx.loanProduct.findFirst({
            where: { id: dto.productId, tenantId },
          })
        : await tx.loanProduct.findFirst({
            where: { tenantId, active: true },
            orderBy: { createdAt: 'asc' },
          });

      const fee = originationFee(
        r.amount,
        product?.originationFeeBps ?? 0,
        (product?.feeTreatment as 'add' | 'deduct') ?? 'add',
      );
      const frequency = (dto.frequency ??
        product?.frequency ??
        'monthly') as Frequency satisfies Frequency;

      // M5 repayment structure: the product's, else the platform default.
      // Products default to 'bullet' (one lump at maturity); existing
      // amortizing products stay 'installments' via their own column.
      const structure = (product?.repaymentStructure ?? 'bullet') as 'installments' | 'bullet';

      // The schedule is anchored to the day the money is released, so a
      // `termCount`-month loan matures exactly `termCount` calendar months
      // later. Anchor it to a fixed day-of-month instead and a 1-month term
      // lands wherever that date happens to fall, up to a month early or late.
      //
      // Approval and disbursement are separate events. The schedule is priced
      // from the approval date (that is when the borrower agreed to the terms)
      // and `disbursedAt` is stamped by the payments engine when the payout
      // actually settles, see the disbursement block after this transaction.
      const approvedAt = new Date();
      const schedule = buildSchedule({
        principalMinor: r.amount,
        rateBps: dto.rateBps,
        termCount: r.termCount,
        firstDueDate: firstDueDateFrom(approvedAt, frequency),
        frequency,
        feeMinor: fee.feeMinor,
        structure,
      });

      // ── Immutable terms ──
      // Freeze the agreement the borrower accepted, as canonical JSON + a
      // sha256 of it. A rollover later moves due dates and grows totalDue,
      // but THIS snapshot never moves, so "what did I agree to?" always has
      // one answer and any tampering breaks the hash.
      const terms = buildLoanTerms({
        principalMinor: r.amount,
        rateBps: dto.rateBps,
        termCount: r.termCount,
        frequency,
        repaymentStructure: structure,
        feeMinor: fee.feeMinor,
        disbursementMinor: fee.disbursementMinor,
        totalDueMinor: schedule.totalDueMinor,
        installments: schedule.installments,
      });
      const termsHash = createHash('sha256').update(loanTermsCanonicalJson(terms)).digest('hex');

      // Interest accounting: spread the flat interest over the original plan
      // so each repayment can book its exact interest component.
      const interestParts = distributeInterest(
        schedule.installments.map((i) => i.amountMinor),
        nominalInterestMinor(schedule.totalDueMinor, r.amount, fee.feeMinor),
      );

      const loan = await tx.loan.create({
        data: {
          tenantId,
          clientId: r.clientId,
          productId: dto.productId ?? null,
          loanRef: await this.nextLoanRef(tx),
          repaymentStructure: structure,
          principal: r.amount,
          rateBps: dto.rateBps,
          termCount: r.termCount,
          frequency,
          feeMinor: fee.feeMinor,
          disbursementMinor: fee.disbursementMinor,
          totalDue: schedule.totalDueMinor,
          termsSnapshot: terms as unknown as Prisma.InputJsonValue,
          termsHash,
          status: 'active',
          // NOTE: `disbursedAt` is deliberately NOT set here. It is stamped by
          // the payments engine only once a payout has actually settled.
          installments: {
            create: schedule.installments.map((i, idx) => ({
              seq: i.seq,
              dueDate: i.dueDate,
              amount: i.amountMinor,
              interestMinor: interestParts[idx] ?? 0n,
            })),
          },
        },
      });

      await tx.loanRequest.update({
        where: { id: requestId },
        data: {
          status: 'approved',
          reviewedBy: actorId,
          reviewedAt: new Date(),
          loanId: loan.id,
        },
      });

      // Two streams, one transaction: the request's review history and the
      // loan's own timeline both commit with the approval.
      await this.trail.recordInTx(tx, {
        tenantId,
        streamType: 'loan_request',
        streamId: requestId,
        action: 'loan_request.approved',
        actorId,
        before: { status: 'pending' },
        after: { status: 'approved', loanId: loan.id },
        amountMinor: r.amount,
        currency: 'ZMW',
        refs: { loanId: loan.id, rateBps: dto.rateBps },
        idempotencyKey: `approve:${requestId}`,
      });

      await this.trail.recordInTx(tx, {
        tenantId,
        streamType: 'loan',
        streamId: loan.id,
        action: 'loan.approved',
        actorId,
        after: {
          status: 'active',
          principalMinor: r.amount,
          rateBps: dto.rateBps,
          termCount: r.termCount,
          frequency,
          repaymentStructure: structure,
          totalDueMinor: schedule.totalDueMinor,
          disbursedAt: null,
        },
        amountMinor: r.amount,
        currency: 'ZMW',
        refs: {
          loanRequestId: requestId,
          termsHash,
          productId: dto.productId ?? null,
        },
        idempotencyKey: `approve:${requestId}`,
      });

      return { loanId: loan.id, clientId: r.clientId };
    });

    // ── Disbursement ──
    // Approval is not disbursement. The loan above was created undisbursed and
    // the payout is now initiated through the payments engine, which is the only
    // place that moves money over the rail, writes the Payout row, posts the
    // balanced double-entry ledger lines, and stamps `disbursedAt` on success.
    //
    // Previously approval set `disbursedAt` directly. That reported money as
    // released when nothing had moved, and it made `POST /payments/disbursements`
    // unusable because that endpoint refuses a loan it already considers
    // disbursed, so the whole payout + ledger path was dead code.
    //
    // `disburse()` records a *failed* payout instead of throwing when a rail is
    // unavailable or the borrower has no mobile-money number, so a provider
    // outage can never take the approval down with it. The lender retries from
    // the loan in the console.
    let disbursed = false;
    let disbursementError: string | null = null;
    try {
      const intent = await this.payments.disburse(
        {
          sub: actorId,
          role: 'tenant_owner',
          tenantId,
          clientId: null,
          typ: 'access',
          jti: randomUUID(),
        } satisfies TokenClaims,
        { loanId: result.loanId },
        // A request can only be approved once (guarded by the row lock above),
        // so this key can never create a second payout for one approval.
        `approve:${requestId}`,
      );
      disbursed = intent.status === 'succeeded';
      if (!disbursed) disbursementError = 'The payout did not settle';
    } catch (e) {
      disbursementError = e instanceof Error ? e.message : 'Disbursement failed';
    }

    if (disbursementError) {
      this.logger.warn(`loan ${result.loanId} approved but not disbursed: ${disbursementError}`);
    }

    // Post-tx: notify + audit (never roll back the money event).
    const clientUser = await this.prisma.user.findFirst({
      where: { clientId: result.clientId, role: 'client' },
    });
    if (clientUser) {
      await this.notify.create(
        clientUser.id,
        'request_approved',
        'Loan request approved',
        disbursedErrorText(disbursed),
        { requestId, loanId: result.loanId, disbursed },
      );
    }

    await this.audit.record({
      actorId,
      action: 'loan_request.approve',
      trail: false, // both streams are written inside the approval transaction
      description:
        `Loan request approved. Loan created at ${dto.rateBps / 100}% per month` +
        (disbursed ? ' and disbursed' : ' (disbursement pending)'),
      entity: 'LoanRequest',
      entityId: requestId,
      tenantId,
      diff: {
        loanId: result.loanId,
        rateBps: dto.rateBps,
        disbursed,
        ...(disbursementError ? { disbursementError } : {}),
      },
    });

    return { status: 'approved' as const, loanId: result.loanId, disbursed };
  }

  // ─────────────── lender: reject ───────────────

  async reject(tenantId: string, actorId: string, requestId: string, dto: RejectRequestDto) {
    const r = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "LoanRequest" WHERE id = ${requestId} FOR UPDATE`;
      const row = await tx.loanRequest.findUnique({ where: { id: requestId } });
      if (!row || row.tenantId !== tenantId) {
        throw new NotFoundException('Request not found');
      }
      if (row.status !== 'pending') {
        throw new ConflictException('Request already reviewed');
      }

      const rejected = await tx.loanRequest.update({
        where: { id: requestId },
        data: {
          status: 'rejected',
          feedback: dto.feedback.trim(),
          reviewedBy: actorId,
          reviewedAt: new Date(),
        },
      });

      await this.trail.recordInTx(tx, {
        tenantId,
        streamType: 'loan_request',
        streamId: requestId,
        action: 'loan_request.rejected',
        actorId,
        // The decline reason is the "why" an auditor asks for.
        reason: dto.feedback.trim(),
        before: { status: 'pending' },
        after: { status: 'rejected' },
        refs: { loanRequestId: requestId },
      });

      return rejected;
    });

    const clientUser = await this.prisma.user.findFirst({
      where: { clientId: r.clientId, role: 'client' },
    });
    if (clientUser) {
      await this.notify.create(
        clientUser.id,
        'request_rejected',
        'Loan request declined',
        'Your loan request was declined. Open the app to read the feedback.',
        { requestId },
      );
    }

    await this.audit.record({
      actorId,
      action: 'loan_request.reject',
      trail: false, // written inside the rejection transaction
      description: `Loan request declined: "${dto.feedback.trim()}"`,
      entity: 'LoanRequest',
      entityId: requestId,
      tenantId,
      diff: { feedback: dto.feedback.trim() },
    });

    return { status: 'rejected' as const };
  }
}
