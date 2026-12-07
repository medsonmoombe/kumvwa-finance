import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuditTrailModule } from '../audit-trail/audit-trail.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LoansController } from './loans.controller';
import { LoansService } from './loans.service';
import { MyLoansController } from './my-loans.controller';

@Module({
  imports: [AuditModule, AuditTrailModule, NotificationsModule],
  controllers: [LoansController, MyLoansController],
  providers: [LoansService],
  exports: [LoansService],
})
export class LoansModule {}
