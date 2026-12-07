import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type UserRole } from '@prisma/client';
import { jwtVerify, SignJWT } from 'jose';

import {
  renderArrearsNotice,
  renderLoanAgreement,
  renderLoanStatement,
  renderRepaymentReceipt,
  renderSettlementCertificate,
  renderSubscriptionInvoice,
  type DocLoan,
  type DocRepayment,
  type DocTenant,
} from '../../common/pdf';
import type { TokenClaims } from '../../common/crypto/token.service';
import { ENV, type Env } from '../../config/env';
import { PrismaService } from '../../infra/prisma.module';
import { AuditService } from '../audit/audit.service';

export type DocumentKind =
  | 'agreement'
  | 'statement'
  | 'receipt'
  | 'invoice'
  | 'settlement'
  | 'arrears';

/**
 * Who a document belongs to.
 *
 * A borrower's documents describe their own loan with their lender. The
 * platform invoice describes the lender's commercial terms with Kumvwa — the
 * lender pays the bill, the borrower is not a party and must never read the
 * price of the software their lender uses.
 *
 * Enforced by role, deliberately not by "their tenantId happens to be null":
 * the day a client user gains a tenantId, the old check would have leaked
 * every lender's bill.
 */
export const DOCUMENT_AUDIENCE: Record<DocumentKind, 'borrower' | 'lender'> = {
  agreement: 'borrower',
  statement: 'borrower',
  receipt: 'borrower',
  settlement: 'borrower',
  arrears: 'borrower',
  invoice: 'lender',
};

export interface GeneratedDocument {
  pdf: Buffer;
  filename: string;
}

const LOAN_INCLUDE = {
  tenant: {
    select: {
      id: true,
      name: true,
      address: true,
      tpin: true,
      email: true,
    },
  },
  client: { select: { firstName: true, lastName: true, phone: true } },
  installments: { orderBy: { seq: 'asc' } },
  repayments: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.LoanInclude;

type LoanWithParties = Prisma.LoanGetPayload<{ include: typeof LOAN_INCLUDE }>;

interface DocumentClaims {
  sub: string;
  role?: UserRole;
  tenantId?: string | null;
  clientId?: string | null;
  document: DocumentKind;
  resourceId: string;
}

/**
 * Generates the documents a borrower or lender can download, and the signed
 * links that let the mobile app open one in the system PDF viewer.
 *
 * Every render is scoped to the caller and written to the audit log: these
 * documents contain names, balances and repayment history, so producing one is
 * a PII read like any other.
 */
@Injectable()
export class DocumentsService {
  private readonly linkKey: Uint8Array;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) env: Env,
  ) {
    this.linkKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
  }

  // ─────────────── loan documents ───────────────

  async loanDocument(
    claims: TokenClaims,
    loanId: string,
    kind: 'agreement' | 'statement' | 'settlement' | 'arrears',
  ): Promise<GeneratedDocument> {
    const loan = await this.prisma.loan.findUnique({
      where: { id: loanId },
      include: LOAN_INCLUDE,
    });
    if (!loan) throw new NotFoundException('Loan not found');
    this.assertAudience(claims, kind);
    this.assertLoanScope(claims, loan);

    // A clearance certificate only exists for a settled loan, and a demand
    // notice only for money actually overdue, never render an empty one.
    if (kind === 'settlement' && loan.status !== 'cleared') {
      throw new BadRequestException('A settlement certificate is issued once the loan is cleared');
    }
    if (
      kind === 'arrears' &&
      !loan.installments.some((row) => row.status !== 'paid' && row.dueDate.getTime() < Date.now())
    ) {
      throw new BadRequestException('This loan has no overdue instalments');
    }

    await this.record(claims, kind, loanId, loan.tenantId);

    const generatedAt = new Date();
    const data = {
      tenant: this.docTenant(loan.tenant),
      client: clientOf(loan.client),
      loan: loanOf(loan),
      generatedAt,
    };
    const pdf = await (() => {
      switch (kind) {
        case 'agreement':
          return renderLoanAgreement(data);
        case 'statement':
          return renderLoanStatement(data);
        case 'settlement':
          return renderSettlementCertificate(data);
        case 'arrears':
          return renderArrearsNotice(data);
      }
    })();

    return { pdf, filename: `${loan.loanRef}-${kind}.pdf` };
  }

  // ─────────────── receipts ───────────────

  async repaymentReceipt(claims: TokenClaims, repaymentId: string): Promise<GeneratedDocument> {
    const repayment = await this.prisma.repayment.findUnique({
      where: { id: repaymentId },
      include: { loan: { include: LOAN_INCLUDE } },
    });
    if (!repayment) throw new NotFoundException('Payment not found');
    this.assertAudience(claims, 'receipt');
    this.assertLoanScope(claims, repayment.loan);

    return this.receiptFor(claims, repayment.loan, {
      id: repayment.id,
      amountMinor: repayment.amount,
      interestMinor: repayment.interestMinor,
      kind: repayment.kind,
      method: repayment.method,
      reference: repayment.reference,
      createdAt: repayment.createdAt,
    });
  }

  /** A receipt for a settled payment intent, the route the mobile app uses. */
  async intentReceipt(claims: TokenClaims, intentId: string): Promise<GeneratedDocument> {
    const repayment = await this.prisma.repayment.findUnique({
      where: { paymentIntentId: intentId },
      include: { loan: { include: LOAN_INCLUDE } },
    });
    if (!repayment) {
      throw new NotFoundException('A receipt exists once the payment has settled');
    }
    this.assertAudience(claims, 'receipt');
    this.assertLoanScope(claims, repayment.loan);

    return this.receiptFor(claims, repayment.loan, {
      id: repayment.id,
      amountMinor: repayment.amount,
      interestMinor: repayment.interestMinor,
      kind: repayment.kind,
      method: repayment.method,
      reference: repayment.reference,
      createdAt: repayment.createdAt,
    });
  }

  private async receiptFor(
    claims: TokenClaims,
    loan: LoanWithParties,
    repayment: DocRepayment,
  ): Promise<GeneratedDocument> {
    await this.record(claims, 'receipt', repayment.id, loan.tenantId);
    const pdf = await renderRepaymentReceipt({
      tenant: this.docTenant(loan.tenant),
      client: clientOf(loan.client),
      loan: loanOf(loan),
      repayment,
    });
    return {
      pdf,
      filename: `${loan.loanRef}-receipt-${repayment.id.slice(-8)}.pdf`,
    };
  }

  // ─────────────── platform invoice ───────────────

  async invoice(claims: TokenClaims, invoiceId: string): Promise<GeneratedDocument> {
    this.assertAudience(claims, 'invoice');

    const invoice = await this.prisma.subscriptionInvoice.findUnique({
      where: { id: invoiceId },
      include: {
        tenant: {
          select: { id: true, name: true, address: true, tpin: true, email: true },
        },
        plan: { select: { name: true } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');

    const isAdmin = claims.role === 'platform_admin';
    if (!isAdmin && (!claims.tenantId || invoice.tenantId !== claims.tenantId)) {
      // 404, never 403: an invoice number must not confirm another lender's bill.
      throw new NotFoundException('Invoice not found');
    }

    await this.record(claims, 'invoice', invoiceId, invoice.tenantId);

    const pdf = await renderSubscriptionInvoice({
      tenant: {
        ...this.docTenant(invoice.tenant),
        id: invoice.tenant.id,
      },
      invoice: {
        number: invoice.number,
        periodStart: invoice.periodStart,
        periodEnd: invoice.periodEnd,
        issuedAt: invoice.createdAt,
        dueAt: invoice.dueAt,
        totalMinor: invoice.totalMinor,
        baseAmountMinor: invoice.baseAmountMinor,
        slotAmountMinor: invoice.slotAmountMinor,
        status: invoice.status,
        paidAt: invoice.paidAt,
        planName: invoice.plan?.name ?? null,
      },
    });

    return { pdf, filename: `${invoice.number}.pdf` };
  }

  // ─────────────── signed links (mobile app) ───────────────

  /**
   * The app cannot attach its bearer token to an external browser, so it asks
   * for a short-lived signed URL instead. The token names one document and one
   * resource; the public route re-runs the same scope checks.
   */
  async link(
    claims: TokenClaims,
    document: DocumentKind,
    resourceId: string,
  ): Promise<{ url: string; expiresInSec: number }> {
    // Fail before signing a link the caller could not use.
    if (document === 'invoice') {
      await this.invoice(claims, resourceId);
    } else if (document === 'receipt') {
      await this.intentReceipt(claims, resourceId);
    } else {
      await this.loanDocument(claims, resourceId, document);
    }

    const ttlSec = 600;
    const token = await new SignJWT({
      sub: claims.sub,
      role: claims.role,
      tenantId: claims.tenantId ?? null,
      clientId: claims.clientId ?? null,
      document,
      resourceId,
    } satisfies DocumentClaims)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(`${ttlSec}s`)
      .sign(this.linkKey);

    return {
      url: `${process.env['API_PUBLIC_URL'] ?? 'http://localhost:8080/api/v1'}/documents/shared/${token}`,
      expiresInSec: ttlSec,
    };
  }

  /** Resolves a signed link into a document; throws on a bad/expired token. */
  async shared(token: string): Promise<GeneratedDocument> {
    let payload: DocumentClaims;
    try {
      const { payload: raw } = await jwtVerify(token, this.linkKey);
      payload = raw as unknown as DocumentClaims;
    } catch {
      throw new ForbiddenException('This document link has expired');
    }

    const claims = {
      sub: payload.sub,
      role: payload.role,
      tenantId: payload.tenantId ?? null,
      clientId: payload.clientId ?? null,
      jti: 'document-link',
      typ: 'access',
    } satisfies TokenClaims;

    switch (payload.document) {
      case 'agreement':
        return this.loanDocument(claims, payload.resourceId, 'agreement');
      case 'statement':
        return this.loanDocument(claims, payload.resourceId, 'statement');
      case 'settlement':
        return this.loanDocument(claims, payload.resourceId, 'settlement');
      case 'arrears':
        return this.loanDocument(claims, payload.resourceId, 'arrears');
      case 'receipt':
        return this.intentReceipt(claims, payload.resourceId);
      case 'invoice':
        return this.invoice(claims, payload.resourceId);
      default:
        throw new NotFoundException('Document not found');
    }
  }

  // ─────────────── helpers ───────────────

  /**
   * A borrower may only ever render the borrower set. Staff and platform
   * admins reach the platform invoice; nobody else does.
   */
  private assertAudience(claims: TokenClaims, kind: DocumentKind): void {
    if (DOCUMENT_AUDIENCE[kind] === 'borrower') return;
    if (
      claims.role === 'tenant_owner' ||
      claims.role === 'tenant_staff' ||
      claims.role === 'platform_admin'
    ) {
      return;
    }
    throw new NotFoundException('Document not found');
  }

  /**
   * The letterhead identity for a lender's documents.
   *
   * Documents are monochrome, and a lender's uploaded logo is in colour, so
   * the letterhead uses their initials on an ink tile rather than a logo that
   * would be the one coloured element on the page. `DocTenant.logo` remains
   * for a future black-and-white logo upload.
   */
  private docTenant(tenant: {
    name: string;
    address?: string | null;
    tpin?: string | null;
    email?: string | null;
  }): DocTenant {
    return {
      name: tenant.name,
      address: tenant.address,
      tpin: tenant.tpin,
      email: tenant.email,
    };
  }

  private assertLoanScope(claims: TokenClaims, loan: { tenantId: string; clientId: string }) {
    if (claims.role === 'platform_admin') return;
    if (claims.role === 'client') {
      if (!claims.clientId || loan.clientId !== claims.clientId) {
        throw new NotFoundException('Loan not found');
      }
      return;
    }
    if (!claims.tenantId || loan.tenantId !== claims.tenantId) {
      throw new NotFoundException('Loan not found');
    }
  }

  private record(claims: TokenClaims, document: DocumentKind, entityId: string, tenantId?: string) {
    return this.audit.record({
      actorId: claims.sub,
      action: 'document.generate',
      description: `${document} document generated`,
      entity: 'Document',
      entityId,
      tenantId,
      diff: { document },
    });
  }
}

function clientOf(client: { firstName: string; lastName: string; phone: string }): {
  name: string;
  phone: string;
} {
  return { name: `${client.firstName} ${client.lastName}`, phone: client.phone };
}

function loanOf(loan: LoanWithParties): DocLoan {
  return {
    ref: loan.loanRef,
    principalMinor: loan.principal,
    rateBps: loan.rateBps,
    termCount: loan.termCount,
    frequency: loan.frequency,
    feeMinor: loan.feeMinor,
    totalDueMinor: loan.totalDue,
    paidMinor: loan.paidAmount,
    status: loan.status,
    createdAt: loan.createdAt,
    disbursedAt: loan.disbursedAt,
    termsHash: loan.termsHash,
    installments: loan.installments.map((row) => ({
      seq: row.seq,
      dueDate: row.dueDate,
      amountMinor: row.amount,
      interestMinor: row.interestMinor,
      paidMinor: row.paidAmount,
      penaltyMinor: row.penaltyMinor,
      status: row.status,
    })),
    repayments: loan.repayments.map((row) => ({
      id: row.id,
      amountMinor: row.amount,
      interestMinor: row.interestMinor,
      kind: row.kind,
      method: row.method,
      reference: row.reference,
      createdAt: row.createdAt,
    })),
  };
}
