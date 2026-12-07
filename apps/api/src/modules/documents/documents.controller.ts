import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';

import type { TokenClaims } from '../../common/crypto/token.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/guards/public.decorator';
import { RequirePermissions } from '../../common/guards/permissions.decorator';
import { Roles } from '../../common/guards/roles.decorator';
import { DocumentsService, type GeneratedDocument } from './documents.service';

/**
 * Document downloads.
 *
 * Scope is a property of the resource (this loan's client, this lender's
 * invoice), so most routes accept every role and the service re-checks
 * ownership before rendering. The invoice routes are the exception: they are
 * commercial terms between Kumvwa and one lender, so `client` is excluded at
 * the route as well as in the service. Ownership mismatches are 404s so ids
 * cannot be probed; a borrower reaching an invoice route is refused by role
 * (403) before any row is read.
 *
 * `@RequirePermissions()` is deliberately empty: a borrower holds no lender
 * permission, and ownership is the authorisation here.
 */
@Roles('tenant_owner', 'tenant_staff', 'client', 'platform_admin')
@RequirePermissions()
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get('loans/:id/agreement.pdf')
  agreement(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Res() res: Response) {
    return this.send(res, this.documents.loanDocument(u, id, 'agreement'));
  }

  @Get('loans/:id/statement.pdf')
  statement(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Res() res: Response) {
    return this.send(res, this.documents.loanDocument(u, id, 'statement'));
  }

  @Get('loans/:id/settlement.pdf')
  settlement(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Res() res: Response) {
    return this.send(res, this.documents.loanDocument(u, id, 'settlement'));
  }

  @Get('loans/:id/arrears.pdf')
  arrears(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Res() res: Response) {
    return this.send(res, this.documents.loanDocument(u, id, 'arrears'));
  }

  @Get('repayments/:id/receipt.pdf')
  repayment(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Res() res: Response) {
    return this.send(res, this.documents.repaymentReceipt(u, id));
  }

  @Get('payments/:intentId/receipt.pdf')
  intent(@CurrentUser() u: TokenClaims, @Param('intentId') intentId: string, @Res() res: Response) {
    return this.send(res, this.documents.intentReceipt(u, intentId));
  }

  @Roles('tenant_owner', 'tenant_staff', 'platform_admin')
  @Get('invoices/:id/invoice.pdf')
  invoice(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Res() res: Response) {
    return this.send(res, this.documents.invoice(u, id));
  }

  // ── signed links for the mobile app (the browser has no bearer token) ──

  @Get('loans/:id/agreement/link')
  agreementLink(@CurrentUser() u: TokenClaims, @Param('id') id: string) {
    return this.documents.link(u, 'agreement', id);
  }

  @Get('loans/:id/statement/link')
  statementLink(@CurrentUser() u: TokenClaims, @Param('id') id: string) {
    return this.documents.link(u, 'statement', id);
  }

  @Get('loans/:id/settlement/link')
  settlementLink(@CurrentUser() u: TokenClaims, @Param('id') id: string) {
    return this.documents.link(u, 'settlement', id);
  }

  @Get('loans/:id/arrears/link')
  arrearsLink(@CurrentUser() u: TokenClaims, @Param('id') id: string) {
    return this.documents.link(u, 'arrears', id);
  }

  @Roles('tenant_owner', 'tenant_staff', 'platform_admin')
  @Get('invoices/:id/invoice/link')
  invoiceLink(@CurrentUser() u: TokenClaims, @Param('id') id: string) {
    return this.documents.link(u, 'invoice', id);
  }

  @Get('payments/:intentId/receipt/link')
  receiptLink(@CurrentUser() u: TokenClaims, @Param('intentId') intentId: string) {
    return this.documents.link(u, 'receipt', intentId);
  }

  /** Public: the signature on the URL is the authorisation. */
  @Public()
  @Get('shared/:token')
  async shared(@Param('token') token: string, @Res() res: Response) {
    await this.send(res, this.documents.shared(token), 'inline');
  }

  private async send(
    res: Response,
    pending: Promise<GeneratedDocument>,
    disposition: 'attachment' | 'inline' = 'attachment',
  ): Promise<void> {
    const { pdf, filename } = await pending;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${filename.replaceAll(/[^\w.-]+/g, '-')}"`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  }
}
