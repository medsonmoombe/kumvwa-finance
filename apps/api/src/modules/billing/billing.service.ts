import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { BillingPlan, TenantSubscription } from '@prisma/client';
import {
  DEFAULT_BILLING_PLAN,
  capacityStatus,
  clientPassActive,
  clientPassPrice,
  minorToKwachaString,
  passExpiry,
  validateBillingPlan,
  type BillingPlanShape,
  type CapacityStatus,
  type SubscriptionShape,
} from '@kumvwa/core';

import { PrismaService } from '../../infra/prisma.module';
import { AuditService } from '../audit/audit.service';
import type {
  CreatePlanDto,
  IssueInvoiceDto,
  SetSubscriptionDto,
  UpdatePlanDto,
} from './dto/billing.dto';

/** Days a lender has to settle an invoice before it reads as overdue. */
const INVOICE_TERM_DAYS = 14;

/** Shape used when a tenant has no subscription row yet — the free plan. */
const DEFAULT_SUB_SHAPE: SubscriptionShape = {
  status: 'active',
  includedClientsOverride: null,
  priceOverrideMinor: null,
  extraSlots: 0,
  slotsExpireAt: null,
};

function toPlanShape(p: BillingPlan): BillingPlanShape {
  return {
    key: p.key,
    name: p.name,
    includedClients: p.includedClients,
    pricePerExtraClientMinor: p.pricePerExtraClientMinor,
    interval: p.interval,
    active: p.active,
  };
}

/**
 * Normalises an invoice period to the first instant of its UTC month. Accepts
 * `2026-12` and `2026-12-01`, so a browser's date input and a hand-typed month
 * both land on the same row the worker would have written.
 */
function monthStartFromInput(raw: string): Date {
  const match = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(raw.trim());
  if (!match) {
    throw new BadRequestException('periodStart must look like 2026-12');
  }
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new BadRequestException('periodStart month must be between 01 and 12');
  }
  return new Date(Date.UTC(Number(match[1]), month - 1, 1));
}

function toSubShape(s: TenantSubscription | null): SubscriptionShape {
  if (!s) return DEFAULT_SUB_SHAPE;
  return {
    status: s.status,
    includedClientsOverride: s.includedClientsOverride,
    priceOverrideMinor: s.priceOverrideMinor,
    extraSlots: s.extraSlots,
    slotsExpireAt: s.slotsExpireAt,
  };
}

/**
 * A plan as JSON. `pricePerExtraClientMinor` is BigInt in the DB and JSON has
 * no BigInt, every response body must go through this or express 500s.
 */
function planJson(p: BillingPlan) {
  return {
    id: p.id,
    key: p.key,
    name: p.name,
    includedClients: p.includedClients,
    pricePerExtraClientMinor: p.pricePerExtraClientMinor.toString(),
    pricePerExtraClient: minorToKwachaString(p.pricePerExtraClientMinor),
    basePriceMinor: p.basePriceMinor.toString(),
    basePrice: minorToKwachaString(p.basePriceMinor),
    interval: p.interval,
    active: p.active,
    isDefault: p.isDefault,
  };
}

/**
 * Client-access billing (the "3 free clients, then K100/month for unlimited"
 * rule) plus the entitlement guard the rest of the API calls before it lets a
 * lender add a client.
 *
 * The trial is one-time: once a lender holds 3 clients, adding a 4th is
 * blocked until a monthly CLIENT PASS is paid for. The pass has no client cap
 * while it runs; when it lapses the gate closes again for NEW clients only.
 *
 * The capacity MATH lives in @kumvwa/core/billing/capacity so the API guard,
 * the console usage bar and the mobile gate all read identical numbers. This
 * service is the storage + enforcement surface only.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ─────────────── plan + subscription reads ───────────────

  /** The platform default plan; seeds a free plan on first read if absent. */
  async defaultPlan(): Promise<BillingPlan> {
    const found = await this.prisma.billingPlan.findFirst({
      where: { isDefault: true, active: true },
    });
    if (found) return found;
    const anyActive = await this.prisma.billingPlan.findFirst({
      where: { active: true },
      orderBy: { includedClients: 'desc' },
    });
    if (anyActive) return anyActive;
    return this.prisma.billingPlan.create({
      data: {
        key: DEFAULT_BILLING_PLAN.key,
        name: DEFAULT_BILLING_PLAN.name,
        includedClients: DEFAULT_BILLING_PLAN.includedClients,
        pricePerExtraClientMinor: DEFAULT_BILLING_PLAN.pricePerExtraClientMinor,
        interval: DEFAULT_BILLING_PLAN.interval,
        isDefault: true,
        active: true,
      },
    });
  }

  private async planForSubscription(sub: TenantSubscription | null): Promise<BillingPlan> {
    if (sub) {
      const plan = await this.prisma.billingPlan.findUnique({
        where: { id: sub.planId },
      });
      if (plan) return plan;
    }
    return this.defaultPlan();
  }

  /** Everything the guard/console/app needs, in one read. */
  async statusFor(tenantId: string): Promise<{
    plan: ReturnType<typeof toPlanShape> & { id: string };
    subscription: SubscriptionShape & {
      id: string | null;
      planId: string | null;
      promoNote: string | null;
    };
    capacity: CapacityStatus;
  }> {
    const [sub, used] = await Promise.all([
      this.prisma.tenantSubscription.findUnique({ where: { tenantId } }),
      this.prisma.clientLenderLink.count({ where: { tenantId } }),
    ]);
    const plan = await this.planForSubscription(sub);
    const planShape = toPlanShape(plan);
    const subShape = toSubShape(sub);
    return {
      plan: { ...planShape, id: plan.id },
      subscription: {
        ...subShape,
        id: sub?.id ?? null,
        planId: sub?.planId ?? null,
        promoNote: sub?.promoNote ?? null,
      },
      capacity: capacityStatus(planShape, subShape, used),
    };
  }

  /** Public read for the console/app billing screen. */
  async me(tenantId: string) {
    const s = await this.statusFor(tenantId);
    return {
      plan: {
        key: s.plan.key,
        name: s.plan.name,
        /** Free clients, once, the trial floor. */
        trialClients: s.plan.includedClients,
        passPriceMinor: s.plan.pricePerExtraClientMinor.toString(),
        passPrice: minorToKwachaString(s.plan.pricePerExtraClientMinor),
        interval: s.plan.interval,
      },
      status: s.subscription.status,
      includedClientsOverride: s.subscription.includedClientsOverride,
      priceOverrideMinor: s.subscription.priceOverrideMinor?.toString() ?? null,
      passExpiresAt: s.capacity.passExpiresAt,
      promoNote: s.subscription.promoNote,
      capacity: {
        trialClients: s.capacity.trialClients,
        used: s.capacity.used,
        freeRemaining: s.capacity.freeRemaining,
        canAddClient: s.capacity.canAdd,
        atLimit: s.capacity.atLimit,
        blocked: s.capacity.blocked,
        passActive: s.capacity.passActive,
        passExpiresAt: s.capacity.passExpiresAt,
        unitPriceMinor: s.capacity.unitPriceMinor,
        unitPrice: minorToKwachaString(BigInt(s.capacity.unitPriceMinor)),
      },
    };
  }

  // ─────────────── entitlement guard ───────────────

  /**
   * Throws when a lender may not add another client. 402 with `code` =
   * CLIENT_LIMIT once the free trial is spent (buy the monthly pass to keep
   * inviting), 403 with `code` = BILLING_SUSPENDED when the subscription is
   * hard-blocked. Called from InvitesService at invite-create AND
   * invite-complete.
   */
  async assertCanAddClient(tenantId: string): Promise<CapacityStatus> {
    const { capacity } = await this.statusFor(tenantId);
    if (capacity.blocked) {
      throw new ForbiddenException({
        code: 'BILLING_SUSPENDED',
        message: 'Your account is suspended. Contact Kumvwa support to restore lending.',
      });
    }
    if (!capacity.canAdd) {
      const price = minorToKwachaString(BigInt(capacity.unitPriceMinor));
      throw new HttpException(
        {
          code: 'CLIENT_LIMIT',
          message:
            `You've used your ${capacity.trialClients} free clients. ` +
            `Pay K${price} to invite unlimited clients for a month.`,
          trialClients: capacity.trialClients,
          used: capacity.used,
          unitPriceMinor: capacity.unitPriceMinor,
          passPriceMinor: capacity.unitPriceMinor,
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return capacity;
  }

  /** Price of one monthly client pass (server-authoritative). */
  async quote(tenantId: string) {
    const sub = await this.prisma.tenantSubscription.findUnique({
      where: { tenantId },
    });
    const plan = await this.planForSubscription(sub);
    const subShape = toSubShape(sub);
    const price = clientPassPrice(toPlanShape(plan), subShape);
    return {
      priceMinor: price.toString(),
      price: minorToKwachaString(price),
      interval: plan.interval,
      /** Set when a live pass exists: a renewal extends from that expiry. */
      extendsFrom: clientPassActive(subShape) ? subShape.slotsExpireAt : null,
    };
  }

  /**
   * Grants one unlimited-client pass after a client_slots intent settles.
   * Idempotent on the payment intent (the purchase row is unique on
   * paymentIntentId). A pass bought while one is still live EXTENDS it by a
   * month from its current expiry instead of restarting the window.
   */
  async activateClientPass(input: {
    tenantId: string;
    unitPriceMinor: bigint;
    amountMinor: bigint;
    paymentIntentId: string;
    actorId?: string | null;
  }) {
    const plan = await this.defaultPlan();
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.clientSlotPurchase.findUnique({
        where: { paymentIntentId: input.paymentIntentId },
      });
      if (existing) return existing;

      const now = new Date();
      const sub = await tx.tenantSubscription.findUnique({
        where: { tenantId: input.tenantId },
      });
      const stillLive = sub?.slotsExpireAt ? sub.slotsExpireAt.getTime() > now.getTime() : false;
      const newExpiry = passExpiry(stillLive ? sub!.slotsExpireAt! : now);
      // A pass is a marker, not a count: one live pass = unlimited clients.
      const nextSlots = 1;

      const purchase = await tx.clientSlotPurchase.create({
        data: {
          tenantId: input.tenantId,
          purchasedCount: 1,
          unitPriceMinor: input.unitPriceMinor,
          amountMinor: input.amountMinor,
          periodStart: now,
          periodEnd: newExpiry,
          paymentIntentId: input.paymentIntentId,
          status: 'active',
          createdBy: input.actorId ?? null,
        },
      });

      await tx.tenantSubscription.upsert({
        where: { tenantId: input.tenantId },
        create: {
          tenantId: input.tenantId,
          planId: sub?.planId ?? plan.id,
          status: 'active',
          extraSlots: nextSlots,
          slotsExpireAt: newExpiry,
          currentPeriodStart: now,
          currentPeriodEnd: newExpiry,
          updatedBy: input.actorId ?? null,
        },
        update: {
          extraSlots: nextSlots,
          slotsExpireAt: newExpiry,
          updatedBy: input.actorId ?? null,
        },
      });

      await tx.billingEvent.create({
        data: {
          tenantId: input.tenantId,
          type: 'pass_purchased',
          toValue: {
            count: 1,
            amountMinor: input.amountMinor.toString(),
            expiresAt: newExpiry.toISOString(),
          },
          actorId: input.actorId ?? null,
        },
      });

      return purchase;
    });
  }

  /** Lender-facing client-pass purchase history. */
  async purchasesFor(tenantId: string) {
    const rows = await this.prisma.clientSlotPurchase.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return {
      items: rows.map((p) => ({
        id: p.id,
        count: p.purchasedCount,
        amountMinor: p.amountMinor.toString(),
        amount: minorToKwachaString(p.amountMinor),
        status: p.status,
        periodStart: p.periodStart,
        periodEnd: p.periodEnd,
        paymentIntentId: p.paymentIntentId,
        createdAt: p.createdAt,
      })),
    };
  }

  // ─────────────── platform admin: plans ───────────────

  async listPlans() {
    const plans = await this.prisma.billingPlan.findMany({
      orderBy: { includedClients: 'asc' },
    });
    return { items: plans.map(planJson) };
  }

  async createPlan(actorId: string, dto: CreatePlanDto) {
    const shape: BillingPlanShape = {
      key: dto.key.trim().toLowerCase(),
      name: dto.name.trim(),
      includedClients: dto.includedClients,
      pricePerExtraClientMinor: BigInt(dto.pricePerExtraClientMinor),
      interval: 'monthly',
      active: dto.active ?? true,
    };
    validateBillingPlan(shape);
    const existing = await this.prisma.billingPlan.findUnique({
      where: { key: shape.key },
    });
    if (existing) throw new BadRequestException(`Plan '${shape.key}' already exists`);
    if (dto.isDefault) {
      await this.prisma.billingPlan.updateMany({ data: { isDefault: false } });
    }
    const plan = await this.prisma.billingPlan.create({
      data: {
        ...shape,
        basePriceMinor: BigInt(dto.basePriceMinor ?? 0),
        isDefault: dto.isDefault ?? false,
      },
    });
    await this.audit.record({
      actorId,
      action: 'billing.plan_create',
      entity: 'BillingPlan',
      entityId: plan.id,
      diff: { key: plan.key },
    });
    return planJson(plan);
  }

  async updatePlan(actorId: string, id: string, dto: UpdatePlanDto) {
    const existing = await this.prisma.billingPlan.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Plan not found');
    const shape: BillingPlanShape = {
      key: existing.key,
      name: dto.name?.trim() ?? existing.name,
      includedClients: dto.includedClients ?? existing.includedClients,
      pricePerExtraClientMinor:
        dto.pricePerExtraClientMinor !== undefined
          ? BigInt(dto.pricePerExtraClientMinor)
          : existing.pricePerExtraClientMinor,
      interval: existing.interval,
      active: dto.active ?? existing.active,
    };
    validateBillingPlan(shape);
    if (dto.isDefault) {
      await this.prisma.billingPlan.updateMany({ data: { isDefault: false } });
    }
    const plan = await this.prisma.billingPlan.update({
      where: { id },
      data: {
        name: shape.name,
        includedClients: shape.includedClients,
        pricePerExtraClientMinor: shape.pricePerExtraClientMinor,
        ...(dto.basePriceMinor !== undefined ? { basePriceMinor: BigInt(dto.basePriceMinor) } : {}),
        active: shape.active,
        ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
      },
    });
    await this.audit.record({
      actorId,
      action: 'billing.plan_update',
      entity: 'BillingPlan',
      entityId: id,
      diff: { ...shape, pricePerExtraClientMinor: shape.pricePerExtraClientMinor.toString() },
    });
    return planJson(plan);
  }

  // ─────────────── platform admin: subscriptions ───────────────

  /** Every lender with their plan, overrides and live client usage. */
  async listSubscriptions(q?: string) {
    const tenants = await this.prisma.tenant.findMany({
      where: q ? { name: { contains: q, mode: 'insensitive' as const } } : {},
      select: { id: true, name: true, status: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const ids = tenants.map((t) => t.id);
    const [subs, counts, defaultPlan] = await Promise.all([
      ids.length
        ? this.prisma.tenantSubscription.findMany({
            where: { tenantId: { in: ids } },
            include: { plan: true },
          })
        : Promise.resolve([]),
      ids.length
        ? this.prisma.clientLenderLink.groupBy({
            by: ['tenantId'],
            where: { tenantId: { in: ids } },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      this.defaultPlan(),
    ]);
    const subBy = new Map(subs.map((s) => [s.tenantId, s]));
    const usedBy = new Map(counts.map((c) => [c.tenantId, c._count._all]));

    return {
      items: tenants.map((t) => {
        const sub = subBy.get(t.id) ?? null;
        const plan = sub?.plan ?? defaultPlan;
        const subShape = toSubShape(sub);
        const cap = capacityStatus(toPlanShape(plan), subShape, usedBy.get(t.id) ?? 0);
        return {
          id: t.id,
          tenantId: t.id,
          tenantName: t.name,
          tenantStatus: t.status,
          subscriptionId: sub?.id ?? null,
          planKey: plan.key,
          planName: plan.name,
          status: subShape.status,
          includedClientsOverride: subShape.includedClientsOverride,
          priceOverrideMinor: subShape.priceOverrideMinor?.toString() ?? null,
          promoNote: sub?.promoNote ?? null,
          trialClients: cap.trialClients,
          passActive: cap.passActive,
          passExpiresAt: cap.passExpiresAt,
          used: cap.used,
          freeRemaining: cap.freeRemaining,
          atLimit: cap.atLimit,
        };
      }),
    };
  }

  /**
   * Platform-admin control of the flow: switch a lender's plan, customise
   * their free floor / per-slot price (promotions), or suspend/reactivate.
   * Every change is written to BillingEvent + the audit log.
   */
  async setSubscription(actorId: string, tenantId: string, dto: SetSubscriptionDto) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');

    const before = await this.prisma.tenantSubscription.findUnique({
      where: { tenantId },
    });
    let planId = before?.planId;
    if (dto.planKey) {
      const plan = await this.prisma.billingPlan.findUnique({
        where: { key: dto.planKey },
      });
      if (!plan) throw new NotFoundException('Plan not found');
      planId = plan.id;
    }
    if (!planId) planId = (await this.defaultPlan()).id;

    const priceOverride =
      dto.priceOverrideMinor === undefined
        ? undefined
        : dto.priceOverrideMinor === null
          ? null
          : BigInt(dto.priceOverrideMinor);

    const sub = await this.prisma.tenantSubscription.upsert({
      where: { tenantId },
      create: {
        tenantId,
        planId,
        status: dto.status ?? 'active',
        includedClientsOverride: dto.includedClientsOverride ?? null,
        priceOverrideMinor: priceOverride ?? null,
        promoNote: dto.promoNote ?? null,
        updatedBy: actorId,
      },
      update: {
        planId,
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.includedClientsOverride !== undefined
          ? { includedClientsOverride: dto.includedClientsOverride }
          : {}),
        ...(priceOverride !== undefined ? { priceOverrideMinor: priceOverride } : {}),
        ...(dto.promoNote !== undefined ? { promoNote: dto.promoNote } : {}),
        updatedBy: actorId,
      },
    });

    const eventType = dto.promoNote
      ? 'promotion'
      : dto.status === 'suspended'
        ? 'suspend'
        : dto.status === 'grace'
          ? 'grant_grace'
          : 'plan_change';

    await this.prisma.billingEvent.create({
      data: {
        tenantId,
        type: eventType,
        fromValue: before
          ? {
              planId: before.planId,
              status: before.status,
              includedClientsOverride: before.includedClientsOverride,
            }
          : undefined,
        toValue: {
          planId,
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.includedClientsOverride !== undefined
            ? { includedClientsOverride: dto.includedClientsOverride }
            : {}),
          ...(dto.promoNote !== undefined ? { promoNote: dto.promoNote } : {}),
        },
        actorId,
        note: dto.note ?? null,
      },
    });

    await this.audit.record({
      actorId,
      action: 'billing.subscription_set',
      entity: 'TenantSubscription',
      entityId: sub.id,
      tenantId,
      diff: { planId, status: dto.status ?? '', note: dto.note ?? '' },
    });

    const s = await this.statusFor(tenantId);
    return {
      plan: {
        key: s.plan.key,
        name: s.plan.name,
        includedClients: s.plan.includedClients,
        pricePerExtraClientMinor: s.plan.pricePerExtraClientMinor.toString(),
        pricePerExtraClient: minorToKwachaString(s.plan.pricePerExtraClientMinor),
        interval: s.plan.interval,
        active: s.plan.active,
        id: s.plan.id,
      },
      subscription: {
        status: s.subscription.status,
        includedClientsOverride: s.subscription.includedClientsOverride,
        priceOverrideMinor: s.subscription.priceOverrideMinor?.toString() ?? null,
        passActive: s.capacity.passActive,
        passExpiresAt: s.capacity.passExpiresAt,
        id: s.subscription.id,
        planId: s.subscription.planId,
        promoNote: s.subscription.promoNote,
      },
      capacity: s.capacity,
    };
  }

  /** Platform billing overview, MRR from live passes + recent purchases. */
  async overview() {
    const now = new Date();
    const [lenders, subs, purchases] = await Promise.all([
      this.prisma.tenant.count(),
      this.prisma.tenantSubscription.findMany({ include: { plan: true } }),
      this.prisma.clientSlotPurchase.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    let activePasses = 0;
    let mrrMinor = 0n;
    let baseMrrMinor = 0n;
    let slotMrrMinor = 0n;
    const BILLABLE = new Set(['active', 'past_due', 'grace']);
    const byStatus: Record<string, number> = {};
    for (const s of subs) {
      byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
      if (!BILLABLE.has(s.status)) continue;
      // The plan's flat monthly fee recurs even with zero extra clients.
      if (s.plan.basePriceMinor > 0n) {
        baseMrrMinor += s.plan.basePriceMinor;
        mrrMinor += s.plan.basePriceMinor;
      }
      const live =
        s.extraSlots > 0 && s.slotsExpireAt ? s.slotsExpireAt.getTime() > now.getTime() : false;
      if (live) {
        // One pass = one flat monthly fee, whatever the client count.
        const pass = s.priceOverrideMinor ?? s.plan.pricePerExtraClientMinor;
        activePasses += 1;
        slotMrrMinor += pass;
        mrrMinor += pass;
      }
    }

    return {
      lenders,
      subscriptions: subs.length,
      byStatus,
      activePasses,
      mrrMinor: mrrMinor.toString(),
      mrr: minorToKwachaString(mrrMinor),
      baseMrrMinor: baseMrrMinor.toString(),
      baseMrr: minorToKwachaString(baseMrrMinor),
      slotMrrMinor: slotMrrMinor.toString(),
      slotMrr: minorToKwachaString(slotMrrMinor),
      recentPurchases: purchases.map((p) => ({
        id: p.id,
        tenantId: p.tenantId,
        count: p.purchasedCount,
        amountMinor: p.amountMinor.toString(),
        amount: minorToKwachaString(p.amountMinor),
        status: p.status,
        createdAt: p.createdAt,
        periodEnd: p.periodEnd,
      })),
    };
  }

  // ─────────────── platform admin: subscription invoices ───────────────

  /**
   * The monthly bill for a lender: the plan's flat base fee. The client pass is
   * prepaid through the payments rail, so it never appears here. Issued by the
   * worker's billing job, settled via a
   * normal `invoice` payment intent, and never deleted — a void keeps the row.
   */
  async listInvoices(opts: { status?: string; tenantId?: string; limit?: number }) {
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
    const rows = await this.prisma.subscriptionInvoice.findMany({
      where: {
        ...(opts.status ? { status: opts.status } : {}),
        ...(opts.tenantId ? { tenantId: opts.tenantId } : {}),
      },
      include: { tenant: { select: { name: true } }, plan: { select: { name: true } } },
      orderBy: [{ periodStart: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    });

    const now = new Date();
    return {
      items: rows.map((i) => {
        const overdue =
          i.status !== 'paid' && i.status !== 'void' && i.dueAt.getTime() < now.getTime();
        return {
          id: i.id,
          number: i.number,
          tenantId: i.tenantId,
          tenantName: i.tenant.name,
          plan: i.plan?.name ?? null,
          periodStart: i.periodStart,
          periodEnd: i.periodEnd,
          baseAmountMinor: i.baseAmountMinor.toString(),
          baseAmount: minorToKwachaString(i.baseAmountMinor),
          slotAmountMinor: i.slotAmountMinor.toString(),
          slotAmount: minorToKwachaString(i.slotAmountMinor),
          totalMinor: i.totalMinor.toString(),
          total: minorToKwachaString(i.totalMinor),
          status: overdue && i.status === 'open' ? 'past_due' : i.status,
          dueAt: i.dueAt,
          paidAt: i.paidAt,
          voidedAt: i.voidedAt,
          lines: i.lines,
          createdAt: i.createdAt,
        };
      }),
    };
  }

  /** Voids an invoice (wrong period, duplicate, goodwill). Audited. */
  async voidInvoice(actorId: string, id: string, note?: string) {
    const invoice = await this.prisma.subscriptionInvoice.findUnique({ where: { id } });
    if (!invoice) throw new NotFoundException('Invoice not found');
    if (invoice.status === 'paid') {
      throw new BadRequestException('A paid invoice cannot be voided: refund it instead');
    }
    if (invoice.status === 'void') return { ok: true, alreadyVoided: true };

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.subscriptionInvoice.update({
        where: { id },
        data: { status: 'void', voidedAt: new Date(), voidNote: note?.slice(0, 200) ?? null },
      });
      await tx.billingEvent.create({
        data: {
          tenantId: invoice.tenantId,
          type: 'invoice_void',
          fromValue: { status: invoice.status, totalMinor: invoice.totalMinor.toString() },
          toValue: { status: 'void' },
          actorId,
          note: note?.slice(0, 200) ?? null,
        },
      });
      return row;
    });

    await this.audit.record({
      actorId,
      action: 'billing.invoice_void',
      entity: 'SubscriptionInvoice',
      entityId: id,
      tenantId: invoice.tenantId,
      diff: { number: invoice.number, totalMinor: invoice.totalMinor.toString(), note },
    });
    void updated;
    return { ok: true };
  }

  /**
   * Marks an invoice settled outside the rails (bank transfer, cash). This is
   * a bookkeeping action, not a payment: the ledger stays untouched because no
   * provider charge happened, and the audit trail records who said so.
   */
  async markInvoicePaid(actorId: string, id: string, note?: string) {
    const invoice = await this.prisma.subscriptionInvoice.findUnique({ where: { id } });
    if (!invoice) throw new NotFoundException('Invoice not found');
    if (invoice.status === 'paid') return { ok: true, alreadyPaid: true };
    if (invoice.status === 'void') throw new BadRequestException('A void invoice cannot be paid');

    await this.prisma.$transaction(async (tx) => {
      await tx.subscriptionInvoice.update({
        where: { id },
        data: { status: 'paid', paidAt: new Date() },
      });
      await tx.billingEvent.create({
        data: {
          tenantId: invoice.tenantId,
          type: 'invoice_paid_manual',
          fromValue: { status: invoice.status },
          toValue: { status: 'paid' },
          actorId,
          note: note?.slice(0, 200) ?? null,
        },
      });
    });

    await this.audit.record({
      actorId,
      action: 'billing.invoice_mark_paid',
      entity: 'SubscriptionInvoice',
      entityId: id,
      tenantId: invoice.tenantId,
      diff: { number: invoice.number, totalMinor: invoice.totalMinor.toString(), note },
    });
    return { ok: true };
  }

  /**
   * Issues one monthly invoice by hand: a backfill for a month the worker had
   * no base fee for, or a corrected period.
   *
   * Idempotency is the same unique index the worker's job relies on
   * ([tenantId, periodStart]), so a manual issue and the monthly job can never
   * bill a lender twice, the second attempt is a 400 naming the existing
   * invoice, and a wrong one is voided first.
   */
  async issueInvoice(actorId: string, dto: IssueInvoiceDto) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: dto.tenantId },
      select: { id: true, name: true },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');

    const sub = await this.prisma.tenantSubscription.findUnique({
      where: { tenantId: tenant.id },
    });
    const plan = await this.planForSubscription(sub);
    const base = plan.basePriceMinor;
    if (base <= 0n) {
      throw new BadRequestException(
        `Plan '${plan.name}' has no monthly base fee, so there is nothing to invoice. Set one under Plans & pricing first.`,
      );
    }

    const now = new Date();
    const periodStart = dto.periodStart
      ? monthStartFromInput(dto.periodStart)
      : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const periodEnd = new Date(
      Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() + 1, 1),
    );

    const existing = await this.prisma.subscriptionInvoice.findUnique({
      where: { tenantId_periodStart: { tenantId: tenant.id, periodStart } },
    });
    if (existing) {
      throw new BadRequestException(
        `Invoice ${existing.number} already covers ${periodStart.toISOString().slice(0, 7)}. Void it first to reissue.`,
      );
    }

    const number =
      `INV-${periodStart.getUTCFullYear()}-` +
      `${String(periodStart.getUTCMonth() + 1).padStart(2, '0')}-` +
      tenant.id.slice(-6).toUpperCase();

    const invoice = await this.prisma.$transaction(async (tx) => {
      const row = await tx.subscriptionInvoice.create({
        data: {
          number,
          tenantId: tenant.id,
          planId: plan.id,
          periodStart,
          periodEnd,
          baseAmountMinor: base,
          // The client pass is prepaid through the rail, so it is never billed again here.
          slotAmountMinor: 0n,
          totalMinor: base,
          status: 'open',
          dueAt: new Date(now.getTime() + INVOICE_TERM_DAYS * 86_400_000),
          lines: {
            plan: plan.name,
            planKey: plan.key,
            baseAmountMinor: base.toString(),
            slotAmountMinor: '0',
            issuedBy: actorId,
          },
        },
      });
      await tx.billingEvent.create({
        data: {
          tenantId: tenant.id,
          type: 'invoice_issue',
          toValue: {
            number,
            periodStart: periodStart.toISOString(),
            totalMinor: base.toString(),
          },
          actorId,
        },
      });
      return row;
    });

    await this.audit.record({
      actorId,
      action: 'billing.invoice_issue',
      entity: 'SubscriptionInvoice',
      entityId: invoice.id,
      tenantId: tenant.id,
      diff: { number, periodStart: periodStart.toISOString(), totalMinor: base.toString() },
    });

    return {
      id: invoice.id,
      number: invoice.number,
      tenantId: invoice.tenantId,
      tenantName: tenant.name,
      plan: plan.name,
      periodStart: invoice.periodStart,
      periodEnd: invoice.periodEnd,
      baseAmountMinor: invoice.baseAmountMinor.toString(),
      baseAmount: minorToKwachaString(invoice.baseAmountMinor),
      slotAmountMinor: invoice.slotAmountMinor.toString(),
      slotAmount: minorToKwachaString(invoice.slotAmountMinor),
      totalMinor: invoice.totalMinor.toString(),
      total: minorToKwachaString(invoice.totalMinor),
      status: invoice.status,
      dueAt: invoice.dueAt,
      paidAt: invoice.paidAt,
      voidedAt: invoice.voidedAt,
      lines: invoice.lines,
      createdAt: invoice.createdAt,
    };
  }
}
