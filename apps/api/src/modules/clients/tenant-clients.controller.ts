import { Controller, Get, Param, Query } from '@nestjs/common';

import type { TokenClaims } from '../../common/crypto/token.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/guards/roles.decorator';
import { RequirePermissions } from '../../common/guards/permissions.decorator';
import { ClientsService, parseNrcSide } from './clients.service';

@Roles('tenant_owner', 'tenant_staff')
@Controller('clients')
export class TenantClientsController {
  constructor(private readonly clients: ClientsService) {}

  /**
   * Paged on the server: a lender with tens of thousands of borrowers must not
   * receive (or render) the whole book to see the first screen of it.
   * `?filter=active|overdue` narrows to clients with a loan in that state.
   */
  @Get()
  @RequirePermissions('clients.read')
  list(
    @CurrentUser() u: TokenClaims,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('filter') filter?: string,
  ) {
    return this.clients.listForTenant(u.tenantId!, {
      q,
      page: page === undefined ? undefined : Number(page),
      pageSize: pageSize === undefined ? undefined : Number(pageSize),
      filter: filter === 'active' || filter === 'overdue' ? filter : undefined,
    });
  }

  @Get(':id')
  @RequirePermissions('clients.read')
  detail(@CurrentUser() u: TokenClaims, @Param('id') id: string) {
    return this.clients.getForTenant(u.tenantId!, u.sub, id);
  }

  /** `?side=front|back` — each face is fetched (and audited) separately. */
  @Get(':id/nrc-photo')
  @RequirePermissions('clients.read')
  nrcPhoto(@CurrentUser() u: TokenClaims, @Param('id') id: string, @Query('side') side?: string) {
    return this.clients.getNrcPhotoUrl(u.tenantId!, u.sub, id, parseNrcSide(side));
  }
}
