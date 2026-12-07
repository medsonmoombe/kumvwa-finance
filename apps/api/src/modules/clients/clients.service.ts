import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../../infra/prisma.module';
import { NrcCryptoService } from '../../common/crypto/nrc-crypto.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import {
  businessDate,
  combinePerformance,
  minorToKwacha,
  repaymentPerformance,
} from '@kumvwa/core';
import {
  missingRequirements,
  requirementSatisfied,
  resolveRequirements,
} from '../../common/requirements/profile-requirements';
import { normalizeZmPhone } from '../../common/utils/phone.util';
import type { UpdateProfileDto } from './dto/clients.dto';

/** Which face of the NRC a viewer asked for. Anything else means 'front'. */
export type NrcSide = 'front' | 'back';

/** Rows per page for the lender's client book, and the hard ceiling. */
export const CLIENT_DEFAULT_PAGE_SIZE = 25;
export const CLIENT_MAX_PAGE_SIZE = 100;

export interface TenantClientListOptions {
  q?: string;
  page?: number;
  pageSize?: number;
  /** Only clients with a loan in this state at this lender. */
  filter?: 'active' | 'overdue';
}

export function parseNrcSide(value?: string): NrcSide {
  return value === 'back' ? 'back' : 'front';
}

export function clientProfileStatus(client: {
  firstName: string;
  lastName: string;
  nrcHash: string | null;
  dob: Date | null;
  address: string | null;
}) {
  let percent = 40; // fullName + phone are minted at invite time
  if (client.nrcHash) percent += 20;
  if (client.dob) percent += 20;
  if (client.address && client.address.trim().length > 0) percent += 20;
  return {
    profileComplete: percent >= 100,
    profilePercent: Math.min(percent, 100),
    missing: [
      ...(!client.nrcHash ? ['nrc'] : []),
      ...(!client.dob ? ['dob'] : []),
      ...(!client.address || client.address.trim().length === 0 ? ['address'] : []),
    ],
  };
}

/**
 * The stepper's required fields, in the order the form asks for them. This is
 * the single source of truth for "is this borrower registered?" — both the
 * completion flag written by `submitProfile` and the gate the app renders are
 * derived from it, so the two can never drift apart.
 */
export const REGISTRATION_FIELDS = [
  'email',
  'employmentStatus',
  'incomeSource',
  'educationLevel',
  'incomeBand',
  'kinName',
  'kinPhone',
  'kin2Name',
  'kin2Phone',
] as const;

export type RegistrationField = (typeof REGISTRATION_FIELDS)[number];

/**
 * Every required registration field the borrower has not provided yet. Runs on
 * the MERGED record (stored values overlaid with the submitted body) so a
 * partial save of one step never reports fields the client filled earlier as
 * missing.
 */
export function missingRegistrationFields(client: {
  email: string | null;
  employmentStatus: string | null;
  incomeSource: string | null;
  educationLevel: string | null;
  incomeBand: string | null;
  kinName: string | null;
  kinPhone: string | null;
  kin2Name: string | null;
  kin2Phone: string | null;
}): RegistrationField[] {
  const blank = (value: string | null) => value === null || String(value).trim().length === 0;

  return REGISTRATION_FIELDS.filter((field) =>
    // Mirrors the stepper: only a formally employed borrower must name their
    // employment sector, so `incomeSource` is otherwise not required.
    field === 'incomeSource'
      ? client.employmentStatus === 'formal_employment' && blank(client.incomeSource)
      : blank(client[field]),
  );
}

export type RegistrationGateAction =
  /** Nothing outstanding — the borrower is free to use the app. */
  | 'complete'
  /** Required fields missing and no debt: bind them to the stepper. */
  | 'complete_registration'
  /**
   * Required fields missing BUT a loan still awaits repayment. Blocking here
   * would trap the borrower away from the only screen that can clear the debt,
   * so they are let in to settle it first and bound to the stepper afterwards.
   */
  | 'clear_loan_then_register';

/**
 * Decides how the app should treat a borrower: let them in, bind them to the
 * registration stepper, or let them clear an outstanding loan first and then
 * bind them. Pure — the caller supplies the merged profile and the open loans.
 */
export function evaluateRegistrationGate(
  missing: readonly RegistrationField[],
  openOutstanding: readonly bigint[],
): {
  action: RegistrationGateAction;
  missing: RegistrationField[];
  openLoanCount: number;
  openTotalOutstanding: bigint;
} {
  const openLoanCount = openOutstanding.length;
  const openTotalOutstanding = openOutstanding.reduce((sum, amount) => sum + amount, 0n);

  if (missing.length === 0) {
    return {
      action: 'complete',
      missing: [],
      openLoanCount,
      openTotalOutstanding,
    };
  }

  return {
    action: openLoanCount > 0 ? 'clear_loan_then_register' : 'complete_registration',
    missing: [...missing],
    openLoanCount,
    openTotalOutstanding,
  };
}

/**
 * Client-facing self-service reads. Clients NEVER receive tenant-scoped
 * data beyond the lender contact/list they are linked to.
 */
@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly nrc: NrcCryptoService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  async me(clientId: string) {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      include: { user: { select: { phone: true, status: true } } },
    });
    if (!client) throw new NotFoundException('Client not found');

    // Loans that still owe money. `cleared` is excluded by definition; a
    // defaulted-but-unpaid loan still counts, because the borrower still has
    // to settle it before registration is worth anything to a lender.
    const openLoans = await this.prisma.loan.findMany({
      where: { clientId, status: { not: 'cleared' } },
      select: { totalDue: true, paidAmount: true },
    });
    const openOutstanding = openLoans
      .map((l) => (l.totalDue > l.paidAmount ? l.totalDue - l.paidAmount : 0n))
      .filter((amount) => amount > 0n);

    const registration = evaluateRegistrationGate(
      missingRegistrationFields(client),
      openOutstanding,
    );

    return {
      id: client.id,
      firstName: client.firstName,
      lastName: client.lastName,
      fullName: `${client.firstName} ${client.lastName}`.trim(),
      phone: client.phone,
      // NRC is PII: the API only ever emits a masked form (the stored value is
      // AES-GCM ciphertext; de-encryption is audited in the ops tooling).
      nrcMasked: client.nrcHash ? '••••••/••/•' : null,
      dob: client.dob,
      address: client.address,
      email: client.email,
      employmentStatus: client.employmentStatus,
      educationLevel: client.educationLevel,
      incomeBand: client.incomeBand,
      incomeSource: client.incomeSource,
      kinName: client.kinName,
      kinPhone: client.kinPhone,
      kin2Name: client.kin2Name,
      kin2Phone: client.kin2Phone,
      nrcPhotoFileId: client.nrcPhotoFileId,
      nrcBackPhotoFileId: client.nrcBackPhotoFileId,
      // The stepper's completion flag is separate from the KYC percentage.
      profileCompleted: client.profileCompletedAt !== null,
      status: client.status,
      userStatus: client.user?.status ?? null,
      // Authoritative post-login routing: which required fields are still
      // missing, and whether a loan must be cleared before the stepper binds.
      registration: {
        action: registration.action,
        missing: registration.missing,
        openLoanCount: registration.openLoanCount,
        openTotalOutstanding: minorToKwacha(registration.openTotalOutstanding),
      },
      ...clientProfileStatus(client),
      createdAt: client.createdAt,
    };
  }

  /**
   * Guards `clients/me` routes: confirms the token's clientId still exists
   * and returns it. A client can only ever act on their own row.
   */
  async assertSelf(clientId: string): Promise<string> {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { id: true },
    });
    if (!client) throw new NotFoundException('Client not found');
    return client.id;
  }

  /**
   * First-login profile stepper submission — stores the richer KYC fields
   * (employment, income, next of kin, NRC photos). The profile only counts as
   * COMPLETE once every field the stepper treats as required is present, so a
   * partial submission can't sneak a client past the gate into the app.
   */
  async submitProfile(clientId: string, dto: UpdateProfileDto) {
    const existing = await this.prisma.client.findUnique({
      where: { id: clientId },
    });
    if (!existing) throw new NotFoundException('Client not found');

    // The invite already holds the address, and the app prefills it. That
    // stored address is authoritative: this wizard may fill an empty email but
    // never replace one, so a borrower cannot swap in an address the lender
    // never invited (and one person keeps one email).
    const submittedEmail = (dto.email ?? '').trim().toLowerCase();
    const onFileEmail = (existing.email ?? '').trim().toLowerCase();
    if (onFileEmail && submittedEmail && submittedEmail !== onFileEmail) {
      throw new BadRequestException(
        'Your email came from your invite and cannot be changed here. Ask your lender to update it.',
      );
    }
    const email = onFileEmail || submittedEmail;
    if (email) {
      const clash = await this.prisma.client.findFirst({
        where: { email, NOT: { id: clientId } },
        select: { id: true },
      });
      if (clash) {
        throw new ConflictException('This email is already used by another account');
      }
    }

    const kinPhone =
      dto.kinPhone === undefined
        ? existing.kinPhone
        : this.requiredZmPhone(dto.kinPhone, 'First next of kin phone');
    const kin2Phone =
      dto.kin2Phone === undefined
        ? existing.kin2Phone
        : this.requiredZmPhone(dto.kin2Phone, 'Second next of kin phone');
    if (kinPhone && kin2Phone && kinPhone === kin2Phone) {
      throw new BadRequestException('Use two different next of kin phone numbers');
    }
    if ([kinPhone, kin2Phone].includes(existing.phone)) {
      throw new BadRequestException('A next of kin phone number cannot be your own number');
    }

    for (const [field, fileId] of [
      ['NRC front photo', dto.nrcPhotoFileId],
      ['NRC back photo', dto.nrcBackPhotoFileId],
    ] as const) {
      if (!fileId) continue;
      const f = await this.prisma.file.findUnique({ where: { id: fileId } });
      // `checksum` is stamped on /files/confirm, empty means never uploaded.
      if (!f || f.kind !== 'nrc_photo' || f.tenantId !== null || f.checksum === '') {
        throw new BadRequestException(`${field} must be an uploaded nrc_photo file`);
      }
    }

    // Completeness is judged on the MERGED record: a client who saved step 0
    // and comes back for step 2 has already stored employment/education/income,
    // and the fields omitted from this body must not read as missing.
    const requiredPresent =
      missingRegistrationFields({
        email,
        employmentStatus: dto.employmentStatus ?? existing.employmentStatus,
        incomeSource: dto.incomeSource ?? existing.incomeSource,
        educationLevel: dto.educationLevel ?? existing.educationLevel,
        incomeBand: dto.incomeBand ?? existing.incomeBand,
        kinName: dto.kinName ?? existing.kinName,
        kinPhone,
        kin2Name: dto.kin2Name ?? existing.kin2Name,
        kin2Phone,
      }).length === 0;

    const updated = await this.prisma.client.update({
      where: { id: clientId },
      data: {
        email: email || undefined,
        employmentStatus: dto.employmentStatus as never,
        educationLevel: dto.educationLevel as never,
        incomeBand: dto.incomeBand as never,
        incomeSource: dto.incomeSource,
        kinName: dto.kinName,
        kinPhone: dto.kinPhone === undefined ? undefined : kinPhone,
        kin2Name: dto.kin2Name,
        kin2Phone: dto.kin2Phone === undefined ? undefined : kin2Phone,
        nrcPhotoFileId: dto.nrcPhotoFileId,
        nrcBackPhotoFileId: dto.nrcBackPhotoFileId,
        // Never un-complete a profile that already got through the gate;
        // leave `undefined` so Prisma keeps the stored value.
        profileCompletedAt: requiredPresent ? new Date() : undefined,
      },
    });
    return { profileCompleted: updated.profileCompletedAt !== null };
  }

  private requiredZmPhone(value: string | null | undefined, label: string) {
    const normalized = value ? normalizeZmPhone(value) : null;
    if (!normalized) {
      throw new BadRequestException(`${label} must be a valid Zambian mobile number`);
    }
    return normalized;
  }

  /**
   * Post-login KYC wizard: the client supplies NRC / DOB / address. NRC is
   * validated, HMAC-deduped platform-wide, and stored as ciphertext. The
   * invite only minted the account, this call is what completes the profile.
   */
  async updateProfile(
    clientId: string,
    dto: { nrc?: string; dateOfBirth?: string; address?: string },
  ) {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
    });
    if (!client) throw new NotFoundException('Client not found');

    if (dto.nrc?.trim()) {
      const nrc = dto.nrc.trim();
      if (!/^\d{6}\/\d{2}\/\d$/.test(nrc)) {
        throw new BadRequestException('Enter a valid NRC (e.g. 245711/63/1)');
      }
      const nrcHash = this.nrc.hash(nrc);
      const clash = await this.prisma.client.findFirst({
        where: { nrcHash, NOT: { id: client.id } },
        select: { id: true },
      });
      if (clash) {
        throw new ConflictException('This NRC is already registered');
      }
      await this.prisma.client.update({
        where: { id: client.id },
        data: {
          nrcHash,
          nrcEncrypted: this.nrc.encrypt(nrc),
          ...(dto.dateOfBirth ? { dob: new Date(dto.dateOfBirth) } : {}),
          ...(dto.address?.trim() ? { address: dto.address.trim() } : {}),
        },
      });
    } else {
      await this.prisma.client.update({
        where: { id: client.id },
        data: {
          ...(dto.dateOfBirth ? { dob: new Date(dto.dateOfBirth) } : {}),
          ...(dto.address?.trim() ? { address: dto.address.trim() } : {}),
        },
      });
    }

    return this.me(clientId);
  }

  /** Lenders the client can request from (linked via invite/past lending). */
  async lenders(clientId: string) {
    const links = await this.prisma.clientLenderLink.findMany({
      where: { clientId, tenant: { status: 'active' } },
      include: { tenant: { select: { id: true, name: true, status: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      items: links.map((l) => ({
        id: l.tenant.id,
        name: l.tenant.name,
        status: l.tenant.status,
        linkedAt: l.createdAt,
      })),
    };
  }

  /**
   * What each linked lender requires before this borrower may apply, and what
   * is still missing. Missing fields are computed here, not on the phone, so
   * the checklist the borrower sees is the same one the apply endpoint checks.
   */
  async profileRequirements(clientId: string) {
    const [links, client] = await Promise.all([
      this.prisma.clientLenderLink.findMany({
        // Match GET /clients/me/lenders: an inactive lender cannot be applied
        // to, so it must not appear in the borrower's lender or requirement
        // lists either.
        where: { clientId, tenant: { status: 'active' } },
        include: { tenant: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' },
      }),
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
    ]);
    if (!client) throw new NotFoundException('Client not found');

    const tenantIds = links.map((l) => l.tenant.id);
    const [rows, answers] = await Promise.all([
      this.prisma.lenderRequirement.findMany({
        where: { tenantId: { in: tenantIds } },
      }),
      this.prisma.clientRequirementValue.findMany({
        where: { clientId, tenantId: { in: tenantIds } },
      }),
    ]);

    const items = links.map((link) => {
      const requirements = resolveRequirements(rows.filter((r) => r.tenantId === link.tenant.id));
      // Answers are scoped to this lender: another lender's custom values are
      // never loaded into this checklist.
      const values: Record<string, string> = {};
      for (const a of answers) {
        if (a.tenantId === link.tenant.id) values[a.field] = a.value;
      }
      const missing = missingRequirements(requirements, client, values);
      return {
        lenderId: link.tenant.id,
        lenderName: link.tenant.name,
        fields: requirements.map((r) => ({
          field: r.field,
          label: r.label,
          required: r.required,
          note: r.note,
          custom: r.custom,
          kind: r.kind,
          satisfied: requirementSatisfied(r.field, client, values),
        })),
        missing: missing.map((m) => m.field),
        readyToApply: missing.length === 0,
      };
    });

    return { items };
  }

  /**
   * Saves a borrower's answers to a lender's own requirement fields.
   *
   * Only fields that lender actually configured are accepted, and only custom
   * ones: the catalogue fields are edited by the profile/KYC forms, where their
   * types are validated. A blank value clears the answer.
   */
  async saveRequirementValues(
    clientId: string,
    userId: string,
    dto: { tenantId: string; values: Record<string, string> },
  ) {
    const link = await this.prisma.clientLenderLink.findUnique({
      where: {
        clientId_tenantId: { clientId, tenantId: dto.tenantId },
      },
    });
    if (!link) throw new NotFoundException('Lender not linked to your profile');

    const rows = await this.prisma.lenderRequirement.findMany({
      where: { tenantId: dto.tenantId },
    });
    const requirements = resolveRequirements(rows);
    const customKeys = new Set(requirements.filter((r) => r.custom).map((r) => r.field));

    const byField = new Map(requirements.map((r) => [r.field, r]));
    const writes: Array<{ field: string; value: string }> = [];
    const clears: string[] = [];
    for (const [field, raw] of Object.entries(dto.values)) {
      if (!customKeys.has(field)) {
        throw new BadRequestException('This lender does not ask for that field');
      }
      const value = (raw ?? '').trim();
      if (value.length > 300) {
        throw new BadRequestException('That answer is too long');
      }
      // A file answer is the id of a document this borrower uploaded and
      // confirmed; a bare string must not satisfy a payslip field.
      if (value && byField.get(field)?.kind === 'file') {
        const f = await this.prisma.file.findUnique({ where: { id: value } });
        if (
          !f ||
          f.kind !== 'kyc_document' ||
          f.tenantId !== null ||
          f.checksum === '' ||
          f.uploadedById !== userId
        ) {
          throw new BadRequestException('Upload that document again before saving');
        }
      }
      if (value) writes.push({ field, value });
      else clears.push(field);
    }

    await this.prisma.$transaction([
      ...writes.map((w) =>
        this.prisma.clientRequirementValue.upsert({
          where: {
            clientId_tenantId_field: {
              clientId,
              tenantId: dto.tenantId,
              field: w.field,
            },
          },
          create: {
            clientId,
            tenantId: dto.tenantId,
            field: w.field,
            value: w.value,
          },
          update: { value: w.value },
        }),
      ),
      ...(clears.length
        ? [
            this.prisma.clientRequirementValue.deleteMany({
              where: {
                clientId,
                tenantId: dto.tenantId,
                field: { in: clears },
              },
            }),
          ]
        : []),
    ]);

    return this.profileRequirements(clientId);
  }

  /**
   * The BORROWER's own dashboard: one row per lender they are linked to.
   *
   * This is the person's view of their own money, aggregated across lenders.
   * It is not a lender surface: every figure is built from that lender's own
   * loans only, so nothing here lets one lender see or infer another's book.
   * Performances are computed per lender and never merged into one score.
   */
  async standing(clientId: string) {
    const [links, loans] = await Promise.all([
      this.prisma.clientLenderLink.findMany({
        where: { clientId },
        include: { tenant: { select: { id: true, name: true, status: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.loan.findMany({
        where: { clientId },
        select: {
          id: true,
          tenantId: true,
          status: true,
          principal: true,
          totalDue: true,
          paidAmount: true,
          termCount: true,
          installments: {
            select: {
              seq: true,
              dueDate: true,
              amount: true,
              paidAmount: true,
              penaltyMinor: true,
              paidAt: true,
            },
          },
          repayments: {
            select: { amount: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Date-only "today" from the business clock, so overdue agrees with what
    // the lender sees rather than with the phone's timezone.
    const today = businessDate();

    let outstandingTotal = 0n;
    let borrowedTotal = 0n;
    let repaidTotal = 0n;
    let overdueTotal = 0n;
    let activeLoansTotal = 0;
    let nextDueAt: Date | null = null;
    let nextDueAmount = 0n;
    let nextDueLenderName: string | null = null;
    let nextDueLoanId: string | null = null;

    const items = links.map((link) => {
      const mine = loans.filter((l) => l.tenantId === link.tenant.id);

      let outstanding = 0n;
      let borrowed = 0n;
      let repaid = 0n;
      let overdue = 0n;
      let mineNextDueAt: Date | null = null;
      let mineNextDueAmount = 0n;
      let mineNextLoanId: string | null = null;

      for (const loan of mine) {
        borrowed += loan.principal;
        repaid += loan.paidAmount;
        for (const i of loan.installments) {
          const owed = i.amount + i.penaltyMinor - i.paidAmount;
          if (owed > 0n) {
            outstanding += owed;
            // Due today is not overdue: compare date-only values, not clocks.
            if (i.dueDate.getTime() < today.getTime()) overdue += owed;
            if (!mineNextDueAt || i.dueDate.getTime() < mineNextDueAt.getTime()) {
              mineNextDueAt = i.dueDate;
              mineNextDueAmount = owed;
              // Which loan the borrower must open to clear this payment.
              mineNextLoanId = loan.id;
            } else if (i.dueDate.getTime() === mineNextDueAt.getTime()) {
              mineNextDueAmount += owed;
            }
          }
        }
      }

      if (mineNextDueAt && (!nextDueAt || mineNextDueAt.getTime() < nextDueAt.getTime())) {
        nextDueAt = mineNextDueAt;
        nextDueAmount = mineNextDueAmount;
        nextDueLenderName = link.tenant.name;
        nextDueLoanId = mineNextLoanId;
      }
      overdueTotal += overdue;

      const performance = combinePerformance(
        mine.map((l) =>
          repaymentPerformance(
            l.installments.map((i) => ({
              seq: i.seq,
              dueDate: i.dueDate,
              amountMinor: i.amount,
              paidAmountMinor: i.paidAmount,
              penaltyMinor: i.penaltyMinor,
              paidAt: i.paidAt,
            })),
            l.termCount,
          ),
        ),
      );

      const lastPaymentAt =
        mine
          .map((l) => l.repayments[0]?.createdAt)
          .filter((d): d is Date => d instanceof Date)
          .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

      outstandingTotal += outstanding;
      borrowedTotal += borrowed;
      repaidTotal += repaid;

      const activeLoans = mine.filter(
        (l) => l.status === 'active' || l.status === 'overdue',
      ).length;
      activeLoansTotal += activeLoans;

      return {
        lenderId: link.tenant.id,
        lenderName: link.tenant.name,
        lenderStatus: link.tenant.status,
        linkedAt: link.createdAt,
        loans: mine.length,
        activeLoans,
        clearedLoans: mine.filter((l) => l.status === 'cleared').length,
        borrowed: minorToKwacha(borrowed),
        borrowedMinor: borrowed.toString(),
        repaid: minorToKwacha(repaid),
        repaidMinor: repaid.toString(),
        outstanding: minorToKwacha(outstanding),
        outstandingMinor: outstanding.toString(),
        overdue: minorToKwacha(overdue),
        overdueMinor: overdue.toString(),
        nextDueAt: mineNextDueAt,
        nextDueLoanId: mineNextLoanId,
        nextDueAmount: minorToKwacha(mineNextDueAmount),
        nextDueAmountMinor: mineNextDueAmount.toString(),
        // `hasHistory` is false until an installment falls due, the app shows
        // "no history yet" instead of a 0% that reads as a bad record.
        onTimeRate: performance.onTimeRate,
        hasHistory: performance.hasHistory,
        // Counts, not just a rate: "8 of 9 on time" cannot mislead the way a
        // percentage can, and it is what the borrower is judged on.
        onTimeInstallments: performance.onTime,
        lateInstallments: performance.late,
        overdueInstallments: performance.overdueNow,
        judgedInstallments: performance.onTime + performance.late + performance.overdueNow,
        lastPaymentAt,
      };
    });

    return {
      items,
      totals: {
        lenders: items.length,
        outstanding: minorToKwacha(outstandingTotal),
        outstandingMinor: outstandingTotal.toString(),
        borrowed: minorToKwacha(borrowedTotal),
        borrowedMinor: borrowedTotal.toString(),
        repaid: minorToKwacha(repaidTotal),
        repaidMinor: repaidTotal.toString(),
        overdue: minorToKwacha(overdueTotal),
        overdueMinor: overdueTotal.toString(),
        activeLoans: activeLoansTotal,
        // Cast: the assignments happen inside the map above, which the
        // compiler's narrowing cannot see through.
        nextDueAt: nextDueAt as Date | null,
        nextDueAmount: minorToKwacha(nextDueAmount),
        nextDueAmountMinor: nextDueAmount.toString(),
        nextDueLenderName,
        nextDueLoanId,
        currency: 'ZMW' as const,
      },
    };
  }

  /**
   * Lender view: full client detail — profile, loans, risk, override.
   * NRC photo access is audited per platform rule.
   */
  async getForTenant(tenantId: string, actorId: string, clientId: string) {
    const link = await this.prisma.clientLenderLink.findUnique({
      where: { clientId_tenantId: { clientId, tenantId } },
      include: { client: { include: { _count: { select: { lenderLinks: true } } } } },
    });
    if (!link) throw new NotFoundException('Client not found');

    const c = link.client;

    const [loans, risk, override] = await Promise.all([
      this.prisma.loan.findMany({
        where: { clientId, tenantId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          loanRef: true,
          status: true,
          principal: true,
          totalDue: true,
          paidAmount: true,
          createdAt: true,
          termCount: true,
          repayments: {
            select: { id: true, amount: true, method: true, reference: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
          },
          // Feeds the on-time payment score shown to the lender.
          installments: {
            select: {
              seq: true,
              dueDate: true,
              amount: true,
              paidAmount: true,
              penaltyMinor: true,
              paidAt: true,
            },
          },
        },
      }),
      this.prisma.creditCheck.findFirst({
        where: { clientId, tenantId },
        orderBy: { checkedAt: 'desc' },
      }),
      this.prisma.clientLimitOverride.findFirst({
        where: { clientId, tenantId, active: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    if (c.nrcPhotoFileId) {
      await this.audit.record({
        actorId,
        action: 'pii.read',
        description: 'Lender viewed client NRC photo on the client detail page',
        entity: 'Client',
        entityId: clientId,
        tenantId,
        diff: { field: 'nrcPhoto', context: 'lender.client_detail' },
      });
    }

    // On-time payment score for THIS lender's book only. A lender must not be
    // able to judge a borrower on how they repay somebody else.
    const performance = combinePerformance(
      loans.map((l) =>
        repaymentPerformance(
          l.installments.map((i) => ({
            seq: i.seq,
            dueDate: i.dueDate,
            amountMinor: i.amount,
            paidAmountMinor: i.paidAmount,
            penaltyMinor: i.penaltyMinor,
            paidAt: i.paidAt,
          })),
          l.termCount,
        ),
      ),
    );

    // Returning the decrypted NRC is a PII read and is recorded like one. The
    // photo views were already audited; the value itself was not.
    const nrc = c.nrcEncrypted ? this.nrc.decrypt(c.nrcEncrypted) : null;
    if (nrc) {
      await this.audit.record({
        actorId,
        action: 'pii.read',
        description: 'Lender viewed client NRC number on the client detail page',
        entity: 'Client',
        entityId: clientId,
        tenantId,
        diff: { field: 'nrc', context: 'lender.client_detail' },
      });
    }

    return {
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      nrc,
      phone: c.phone,
      email: c.email,
      dob: c.dob,
      address: c.address,
      employmentStatus: c.employmentStatus,
      incomeBand: c.incomeBand,
      incomeSource: c.incomeSource,
      kinName: c.kinName,
      kinPhone: c.kinPhone,
      kin2Name: c.kin2Name,
      kin2Phone: c.kin2Phone,
      nrcPhotoFileId: c.nrcPhotoFileId,
      nrcBackPhotoFileId: c.nrcBackPhotoFileId,
      lendersCount: c._count.lenderLinks,
      joinedAt: link.createdAt,
      loans: loans.map((l) => ({
        id: l.id,
        loanRef: l.loanRef,
        status: l.status,
        createdAt: l.createdAt,
        principal: minorToKwacha(l.principal),
        outstanding: minorToKwacha(l.totalDue - l.paidAmount > 0n ? l.totalDue - l.paidAmount : 0n),
      })),
      repayments: loans
        .flatMap((loan) =>
          loan.repayments.map((repayment) => ({
            id: repayment.id,
            loanId: loan.id,
            loanRef: loan.loanRef,
            amount: minorToKwacha(repayment.amount),
            method: repayment.method,
            reference: repayment.reference,
            recordedAt: repayment.createdAt,
          })),
        )
        .sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime()),
      risk: risk
        ? { score: risk.score, band: risk.band, source: risk.source, checkedAt: risk.checkedAt }
        : null,
      limitOverride: override
        ? {
            limitKwacha: override.limitKwacha,
            reason: override.reason,
            grantedAt: override.createdAt,
          }
        : null,
      // On-time payment percentage, the "would you recommend this borrower?"
      // signal. `hasHistory` is false until an installment has fallen due, so
      // a brand-new borrower reads as "no history yet" rather than "0%".
      performance: {
        onTimeRate: performance.onTimeRate,
        hasHistory: performance.hasHistory,
        settled: performance.settled,
        onTime: performance.onTime,
        late: performance.late,
        overdueNow: performance.overdueNow,
      },
    };
  }

  /**
   * Lender view of a borrower's NRC. BOTH faces are retrievable — the front
   * alone cannot verify an identity match, and either may be missing (the
   * photos are optional), so each side 404s on its own. Reading someone
   * else's ID is a PII read → audited.
   */
  async getNrcPhotoUrl(
    tenantId: string,
    actorId: string,
    clientId: string,
    side: NrcSide = 'front',
  ) {
    const link = await this.prisma.clientLenderLink.findUnique({
      where: { clientId_tenantId: { clientId, tenantId } },
      include: {
        client: { select: { nrcPhotoFileId: true, nrcBackPhotoFileId: true } },
      },
    });
    const fileId = side === 'back' ? link?.client.nrcBackPhotoFileId : link?.client.nrcPhotoFileId;
    if (!fileId) throw new NotFoundException(`No NRC ${side} photo on file`);

    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException('File missing');

    await this.audit.record({
      actorId,
      action: 'pii.read',
      description: `Lender accessed client NRC ${side} photo`,
      entity: 'Client',
      entityId: clientId,
      tenantId,
      diff: { field: 'nrcPhoto', side, context: 'lender.nrc_viewer' },
    });
    return { url: await this.files.presignGet(file.storageKey, file.mime) };
  }

  /**
   * The borrower's OWN NRC photo — the only stored object a client may ever
   * read back. The profile IS the authorisation, so this needs no tenant
   * scope and can never reach a document somebody else uploaded. No audit
   * entry: it is their own ID, read by them.
   */
  async ownNrcPhotoUrl(clientId: string, side: NrcSide = 'front') {
    const c = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { nrcPhotoFileId: true, nrcBackPhotoFileId: true },
    });
    const fileId = side === 'back' ? c?.nrcBackPhotoFileId : c?.nrcPhotoFileId;
    if (!fileId) throw new NotFoundException(`No NRC ${side} photo on file`);

    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException('File missing');

    return { url: await this.files.presignGet(file.storageKey, file.mime) };
  }

  /**
   * Lender view: every client linked to this tenant, newest link first.
   * `q` matches name or phone. NRC is deliberately NOT searchable — only its
   * HMAC is stored, and it is never emitted (masked, as in `me`).
   *
   * Loan counts are scoped to THIS tenant: a lender must not learn a client's
   * exposure at a competitor.
   */
  /**
   * One page of this lender's clients, plus book-wide totals for the tiles.
   *
   * The previous version selected every loan row of the tenant just to count
   * them per client, so a matured book inflated both the query and the payload.
   * Counting is now done in the database: one grouped count for the page and
   * one for the whole book.
   */
  async listForTenant(tenantId: string, options: TenantClientListOptions = {}) {
    const term = options.q?.trim();
    const rawPage = Number(options.page);
    const rawPageSize = Number(options.pageSize);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize > 0
        ? Math.min(Math.floor(rawPageSize), CLIENT_MAX_PAGE_SIZE)
        : CLIENT_DEFAULT_PAGE_SIZE;

    const clientWhere: Prisma.ClientWhereInput = {};
    if (term) {
      clientWhere.OR = [
        { firstName: { contains: term, mode: 'insensitive' } },
        { lastName: { contains: term, mode: 'insensitive' } },
        { phone: { contains: term } },
      ];
    }
    if (options.filter) {
      // At least one job of this lender is in the requested state.
      clientWhere.loans = {
        some: { tenantId, status: options.filter },
      };
    }

    const where: Prisma.ClientLenderLinkWhereInput = {
      tenantId,
      ...(term || options.filter ? { client: clientWhere } : {}),
    };

    const [total, links, clientsOnBook, loanTotals] = await Promise.all([
      this.prisma.clientLenderLink.count({ where }),
      this.prisma.clientLenderLink.findMany({
        where,
        select: {
          createdAt: true,
          client: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              phone: true,
              nrcHash: true,
              status: true,
              _count: { select: { lenderLinks: true } },
            },
          },
        },
        // `id` breaks ties so paging over equal timestamps cannot skip a row.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.clientLenderLink.count({ where: { tenantId } }),
      this.prisma.loan.groupBy({
        by: ['status'],
        where: { tenantId },
        _count: { _all: true },
      }),
    ]);

    const clientIds = links.map((l) => l.client.id);
    const perClient = clientIds.length
      ? await this.prisma.loan.groupBy({
          by: ['clientId', 'status'],
          where: { tenantId, clientId: { in: clientIds } },
          _count: { _all: true },
        })
      : [];

    const counts = new Map<string, { active: number; overdue: number; total: number }>();
    for (const id of clientIds) counts.set(id, { active: 0, overdue: 0, total: 0 });
    for (const row of perClient) {
      const entry = row.clientId ? counts.get(row.clientId) : undefined;
      if (!entry) continue;
      const n = row._count._all;
      entry.total += n;
      if (row.status === 'active') entry.active += n;
      if (row.status === 'overdue') entry.overdue += n;
    }

    let activeLoans = 0;
    let overdueLoans = 0;
    let totalLoans = 0;
    for (const row of loanTotals) {
      const n = row._count._all;
      totalLoans += n;
      if (row.status === 'active') activeLoans += n;
      if (row.status === 'overdue') overdueLoans += n;
    }

    return {
      items: links.map((l) => {
        const c = counts.get(l.client.id) ?? { active: 0, overdue: 0, total: 0 };
        return {
          id: l.client.id,
          name: `${l.client.firstName} ${l.client.lastName}`.trim(),
          phone: l.client.phone,
          nrcMasked: l.client.nrcHash ? '••••••/••/•' : null,
          status: l.client.status,
          // Platform-wide: how many lenders this client is linked to.
          lendersCount: l.client._count.lenderLinks,
          // This tenant's exposure only.
          activeLoans: c.active,
          overdueLoans: c.overdue,
          totalLoans: c.total,
          linkedAt: l.createdAt,
        };
      }),
      total,
      page,
      pageSize,
      // Book-wide, not page-wide: the tiles must not shrink when you page.
      stats: { clients: clientsOnBook, activeLoans, overdueLoans, totalLoans },
    };
  }
}
