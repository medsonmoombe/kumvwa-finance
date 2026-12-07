import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuditTrailModule } from '../audit-trail/audit-trail.module';
import { BillingModule } from '../billing/billing.module';
import { LoansModule } from '../loans/loans.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentWebhooksController } from './payment-webhooks.controller';
import {
  AdminPaymentsController,
  BalanceController,
  DisbursementsController,
  PaymentsController,
} from './payments.controller';
import { PaymentsService } from './payments.service';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';
import { LedgerService } from './ledger.service';
import { AirtelMoneyProvider } from './providers/airtel.provider';
import { CardPspProvider } from './providers/card.provider';
import { LipilaProvider } from './providers/lipila.provider';
import { MtnMomoProvider } from './providers/mtn-momo.provider';
import { SandboxProvider } from './providers/sandbox.provider';
import { ZamtelKwachaProvider } from './providers/zamtel.provider';
import { PaymentProviderRegistry } from './providers/provider.registry';

@Module({
  imports: [AuditModule, AuditTrailModule, NotificationsModule, BillingModule, LoansModule],
  controllers: [
    PaymentsController,
    BalanceController,
    DisbursementsController,
    AdminPaymentsController,
    WalletController,
    PaymentWebhooksController,
  ],
  providers: [
    PaymentsService,
    WalletService,
    LedgerService,
    SandboxProvider,
    LipilaProvider,
    MtnMomoProvider,
    AirtelMoneyProvider,
    ZamtelKwachaProvider,
    CardPspProvider,
    PaymentProviderRegistry,
  ],
  exports: [PaymentsService, WalletService],
})
export class PaymentsModule {}
