import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomInt } from 'node:crypto';
import type { Request } from 'express';

import { PrismaService } from '../../infra/prisma.module';
import { AuditService } from '../audit/audit.service';
import { BillingService } from '../billing/billing.service';
import { FilesService } from '../files/files.service';
import { DEFAULT_PRIMARY_COLOR } from '../terms/terms.service';
import { PasswordService } from '../../common/crypto/password.service';
import { EmailService } from '../../common/email/email.service';
import { inviteEmail, inviteResendEmail } from '../../common/email/templates';
import { qrDataUrl } from '../../common/email/qr';
import { normalizeZmPhone } from '../../common/utils/phone.util';
import { Env, ENV } from '../../config/env';
import type { CompleteInviteDto, CreateInviteDto } from './dto/invites.dto';

const INVITE_TTL_DAYS = 7;

/**
 * Human-typeable invite code: "KMV-" + 5 chars from an ambiguity-free
 * alphabet (no 0/O, 1/I/L). Typed into the mobile app's invite screen.
 */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_BODY_LEN = 5;

/**
 * Lender → client onboarding. The lender invites a phone number; the client
 * completes onboarding once and is then linked to that lender. The same
 * person invited by a second lender is DEDUPED onto one Client row and just
 * gains a second ClientLenderLink.
 */
@Injectable()
export class InvitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
    private readonly files: FilesService,
    private readonly passwords: PasswordService,
    private readonly email: EmailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async create(tenantId: string, actorId: string, dto: CreateInviteDto) {
    const phone = this.normalize(dto.phone);

    // Client-access billing: the first 3 clients are free (once), after which
    // a monthly pass (K100) unlocks unlimited inviting. Enforced here AND at
    // completion so a lender is told before the invite email goes out. Throws
    // 402 CLIENT_LIMIT when the trial is spent and no pass is live.
    await this.billing.assertCanAddClient(tenantId);

    // Phone numbers are unique in this system. Refuse to mint a fresh invite
    // for a number that already registered (as a borrower OR a lender) or
    // that already has a pending invite, otherwise a second invite would sit
    // in limbo, or worse, silently link somebody to a lender they don't want.
    const existingUser = await this.prisma.user.findUnique({
      where: { phone },
      select: { id: true, clientId: true },
    });
    if (existingUser) {
      // A client already IN this lender's book (or a lender/staff account)
      // can't be re-invited. But a client of ANOTHER lender is the dedupe-
      // link case: complete() links them to this lender without a 2nd account.
      if (!existingUser.clientId) {
        throw new ConflictException('This phone number is already registered');
      }
      const linked = await this.prisma.clientLenderLink.findUnique({
        where: {
          clientId_tenantId: {
            clientId: existingUser.clientId,
            tenantId,
          },
        },
        select: { id: true },
      });
      if (linked) {
        throw new ConflictException('This phone number is already registered');
      }
    }
    // An existing borrower can be invited from ANY phone or email they own, so
    // the person behind the invite is recognised up front. The lender is never
    // told whether the person is already on Kumvwa; only the app and the
    // acceptance step use this.
    const inviteAddress = dto.email.trim().toLowerCase();
    let matchedClientId = existingUser?.clientId ?? null;
    const byEmail = await this.prisma.client.findFirst({
      where: { email: inviteAddress },
      select: { id: true },
    });
    // A phone belonging to one client and an email belonging to another is not
    // a person we can guess about; stop instead of linking the wrong account.
    if (matchedClientId && byEmail && byEmail.id !== matchedClientId) {
      throw new ConflictException(
        'These details belong to different accounts. Check the phone number and email.',
      );
    }
    matchedClientId = matchedClientId ?? byEmail?.id ?? null;

    const duplicate = await this.prisma.invite.findFirst({
      where: {
        tenantId,
        status: 'pending',
        OR: [{ phone }, { email: inviteAddress }],
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('This person already has a pending invite');
    }

    const code = await this.newCode();
    const invite = await this.prisma.invite.create({
      data: {
        tokenHash: this.hashToken(code),
        tenantId,
        clientName: dto.clientName.trim(),
        phone,
        // Stored so `resend` can address the SAME recipient. Deriving it from
        // the email outbox later could pick up another lender's invite.
        email: inviteAddress,
        // Set when this person already has a client row (phone OR email).
        // Completion then links that client instead of minting a duplicate.
        clientId: matchedClientId,
        createdBy: actorId,
        expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
      },
    });

    await this.audit.record({
      actorId,
      action: 'invite.create',
      description: `Invite sent to ${dto.clientName.trim()} (${phone})`,
      entity: 'Invite',
      entityId: invite.id,
      tenantId,
      diff: { phone },
    });

    // Invites go out by email now. The worker drains EmailOutbox over SMTP
    // (log-only in dev when SMTP_HOST is unset).
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true },
    });
    // A brand-new borrower needs the app; an existing one is already in it,
    // so the Play Store QR is only attached when no client row was matched.
    const qr = matchedClientId
      ? undefined
      : await qrDataUrl(this.env.PLAY_STORE_URL);
    const mail = inviteEmail({
      clientName: dto.clientName.trim(),
      lenderName: tenant?.name ?? 'Kumvwa Finance',
      code,
      expiresAt: invite.expiresAt,
      qrDataUrl: qr,
      existingAccount: !!matchedClientId,
    });
    await this.prisma.emailOutbox.create({
      data: {
        to: dto.email.toLowerCase(),
        subject: mail.subject,
        body: mail.text,
        purpose: 'invite',
      },
    });
    // Queued by the outbox row above; the response does not wait on SMTP.
    this.email.sendInBackground(dto.email.toLowerCase(), mail);

    // The raw code is returned exactly once, only its hash is stored.
    // `token` is kept as a legacy alias for existing console callers.
    // `link` is the app download page so the share card can pair the
    // download link with the redemption code.
    return {
      id: invite.id,
      code,
      token: code,
      clientName: invite.clientName,
      phone: invite.phone,
      expiresAt: invite.expiresAt,
      link: this.env.APP_DOWNLOAD_URL,
    };
  }

  /**
   * Public pre-claim lookup so the mobile app can show who invited whom
   * before the client commits. Deliberately minimal: masked phone, no PII.
   */
  async lookup(code: string) {
    const invite = await this.prisma.invite.findUnique({
      where: { tokenHash: this.hashToken(code) },
      include: { tenant: { include: { logoFile: true } } },
    });
    if (!invite || invite.status !== 'pending') {
      throw new NotFoundException('Invite not found');
    }
    if (invite.expiresAt < new Date()) {
      await this.prisma.invite.update({
        where: { id: invite.id },
        data: { status: 'expired' },
      });
      throw new NotFoundException('Invite not found');
    }

    return {
      clientName: invite.clientName,
      businessName: invite.tenant.name,
      phoneMasked: this.maskPhone(invite.phone),
      expiresAt: invite.expiresAt,
      // Contextual white-label: the pre-login invite screen shows the
      // inviting lender's branding from the moment the code is entered.
      primaryColor: invite.tenant.primaryColor ?? DEFAULT_PRIMARY_COLOR,
      tagline: invite.tenant.tagline,
      logoUrl: invite.tenant.logoFile
        ? await this.files.presignGet(
            invite.tenant.logoFile.storageKey,
            invite.tenant.logoFile.mime,
          )
        : null,
      // The invited person still needs the app before they can redeem the
      // code in-app, so the public lookup surfaces the download link too.
      link: this.env.APP_DOWNLOAD_URL,
    };
  }

  /**
   * A signed-in borrower's pending invites from lenders they are not linked
   * to yet. The code is never returned: it lives in the lender's email, and
   * accepting asks for it as proof.
   */
  async listForClient(clientId: string) {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { phone: true, email: true },
    });
    if (!client) throw new NotFoundException('Client not found');

    const links = await this.prisma.clientLenderLink.findMany({
      where: { clientId },
      select: { tenantId: true },
    });
    const rows = await this.prisma.invite.findMany({
      where: {
        status: 'pending',
        expiresAt: { gt: new Date() },
        tenantId: { notIn: links.map((l) => l.tenantId) },
        OR: [
          { clientId },
          { phone: client.phone },
          ...(client.email ? [{ email: client.email }] : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        clientName: true,
        tenantId: true,
        createdAt: true,
        expiresAt: true,
        tenant: { select: { name: true } },
      },
    });

    return {
      items: rows.map((r) => ({
        id: r.id,
        lenderId: r.tenantId,
        lenderName: r.tenant.name,
        invitedName: r.clientName,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
      })),
    };
  }

  /**
   * Accepting while signed in: the session is the proof, so unlike the public
   * complete route no password is asked for. The invite must still match this
   * client by id, phone or email, so a forwarded code can't attach a stranger.
   */
  async acceptForClient(clientId: string, actorId: string, rawCode: string, req: Request) {
    const invite = await this.prisma.invite.findUnique({
      where: { tokenHash: this.hashToken(rawCode) },
      include: { tenant: { select: { name: true } } },
    });
    if (!invite || invite.status !== 'pending') {
      throw new NotFoundException('That invite code is not valid or was already used');
    }
    if (invite.expiresAt < new Date()) {
      await this.prisma.invite.update({
        where: { id: invite.id },
        data: { status: 'expired' },
      });
      throw new NotFoundException('That invite has expired. Ask your lender for a new one');
    }

    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { id: true, phone: true, email: true },
    });
    if (!client) throw new NotFoundException('Client not found');

    const belongs =
      invite.clientId === clientId ||
      invite.phone === client.phone ||
      (!!client.email && invite.email === client.email);
    if (!belongs) {
      throw new NotFoundException('That invite code is not valid for your account');
    }

    const existing = await this.prisma.clientLenderLink.findUnique({
      where: {
        clientId_tenantId: { clientId, tenantId: invite.tenantId },
      },
      select: { id: true },
    });
    if (!existing) await this.billing.assertCanAddClient(invite.tenantId);

    await this.prisma.$transaction(async (tx) => {
      if (!existing) {
        await tx.clientLenderLink.create({
          data: { clientId, tenantId: invite.tenantId },
        });
      }
      if (!client.email) {
        const taken = await tx.client.findFirst({
          where: { email: invite.email, NOT: { id: clientId } },
          select: { id: true },
        });
        if (!taken) {
          await tx.client.update({
            where: { id: clientId },
            data: { email: invite.email },
          });
        }
      }
      await tx.invite.update({
        where: { id: invite.id },
        data: { status: 'completed', clientId, completedAt: new Date() },
      });
    });

    await this.audit.record({
      actorId,
      action: 'invite.accept_client',
      description: 'Signed-in client accepted a lender invite',
      entity: 'Invite',
      entityId: invite.id,
      tenantId: invite.tenantId,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });

    return {
      lenderId: invite.tenantId,
      lenderName: invite.tenant.name,
      alreadyLinked: !!existing,
    };
  }

  async complete(code: string, dto: CompleteInviteDto, req: Request) {
    const invite = await this.prisma.invite.findUnique({
      where: { tokenHash: this.hashToken(code) },
    });
    if (!invite) throw new NotFoundException('Invite not found');
    if (invite.status !== 'pending') {
      throw new ConflictException('Invite already used');
    }
    if (invite.expiresAt < new Date()) {
      await this.prisma.invite.update({
        where: { id: invite.id },
        data: { status: 'expired' },
      });
      throw new BadRequestException('Invite expired: ask for a new one');
    }

    // Option-A flow: the invite mints the ACCOUNT only (name + password).
    // KYC lands later via the app's profile wizard (PATCH /clients/me/profile).
    const phoneTaken = await this.prisma.user.findUnique({
      where: { phone: invite.phone },
      include: { client: { select: { id: true } } },
    });

    // Completing an invite mints (or links) a client, so it must still be
    // allowed, the same 402 CLIENT_LIMIT gate as create().
    await this.billing.assertCanAddClient(invite.tenantId);

    // ── Existing person, recognised at invite time by phone OR email ──
    // The invite points at their client row, so accepting it links that row
    // instead of minting a second account. Nobody, least of all the lender, is
    // told this happened: the response looks like any other successful claim.
    if (invite.clientId) {
      const owner = await this.prisma.user.findFirst({
        where: { clientId: invite.clientId },
        select: { id: true, passwordHash: true },
      });
      if (!owner) {
        throw new BadRequestException('This invite cannot be completed in the app');
      }
      const passwordOk =
        !!dto.password && (await this.passwords.verify(owner.passwordHash, dto.password));
      if (!passwordOk) {
        // Signing in to the account that received the invite is the proof of
        // ownership. No account details are echoed back.
        throw new ConflictException(
          'This invite is for an existing Kumvwa account. Sign in with that account to accept it.',
        );
      }
      await this.prisma.$transaction(async (tx) => {
        const linkClientId = invite.clientId!;
        // The invite carries the lender's address. Copy it onto a client that
        // has none, so the profile step is already filled in. An existing
        // email is never overwritten: one person, one email.
        const current = await tx.client.findUnique({
          where: { id: linkClientId },
          select: { email: true },
        });
        if (!current?.email) {
          const taken = await tx.client.findFirst({
            where: { email: invite.email, NOT: { id: linkClientId } },
            select: { id: true },
          });
          if (!taken) {
            await tx.client.update({
              where: { id: linkClientId },
              data: { email: invite.email },
            });
          }
        }
        await tx.clientLenderLink.upsert({
          where: {
            clientId_tenantId: {
              clientId: linkClientId,
              tenantId: invite.tenantId,
            },
          },
          create: { clientId: linkClientId, tenantId: invite.tenantId },
          update: {},
        });
        await tx.invite.update({
          where: { id: invite.id },
          data: {
            status: 'completed',
            completedAt: new Date(),
          },
        });
      });

      await this.audit.record({
        actorId: owner.id,
        action: 'invite.complete_existing_client',
        description: 'Existing client accepted invite and was linked to a new lender',
        entity: 'Invite',
        entityId: invite.id,
        tenantId: invite.tenantId,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });

      return { clientId: invite.clientId, linkedExisting: true };
    }

    // ── Dedupe path: same person, second lender → link + complete only ──
    // The client keeps their existing login; no second account is created.
    if (phoneTaken) {
      if (!phoneTaken.clientId) {
        throw new ConflictException('Phone already registered. Finish your profile in the app');
      }
      // Linking an EXISTING borrower to another lender is an account change,
      // so knowing the invite code is not enough: the caller must prove they
      // own the account by entering its password. Without this, anyone holding
      // a forwarded invite could attach a stranger's profile (and PII) to a
      // lender of their choosing.
      if (!(await this.passwords.verify(phoneTaken.passwordHash, dto.password))) {
        throw new ConflictException(
          'This phone already has a Kumvwa account. Sign in with its password to link it to this lender.',
        );
      }
      await this.prisma.$transaction(async (tx) => {
        const linkClientId = phoneTaken.clientId!;
        // Legacy invites carry no clientId; fill a missing email from the
        // invite here too, once, before linking.
        const current = await tx.client.findUnique({
          where: { id: linkClientId },
          select: { email: true },
        });
        if (!current?.email) {
          const taken = await tx.client.findFirst({
            where: { email: invite.email, NOT: { id: linkClientId } },
            select: { id: true },
          });
          if (!taken) {
            await tx.client.update({
              where: { id: linkClientId },
              data: { email: invite.email },
            });
          }
        }
        await tx.clientLenderLink.upsert({
          where: {
            clientId_tenantId: {
              clientId: linkClientId,
              tenantId: invite.tenantId,
            },
          },
          create: { clientId: linkClientId, tenantId: invite.tenantId },
          update: {},
        });
        await tx.invite.update({
          where: { id: invite.id },
          data: {
            status: 'completed',
            clientId: linkClientId,
            completedAt: new Date(),
          },
        });
      });

      await this.audit.record({
        actorId: phoneTaken.id,
        action: 'invite.complete_existing_client',
        description: 'Existing client accepted invite and was linked to a new lender',
        entity: 'Invite',
        entityId: invite.id,
        tenantId: invite.tenantId,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });

      return { clientId: phoneTaken.clientId, linkedExisting: true };
    }

    // The invite carries the address the lender typed, so the new client is
    // created with it. If another account took it in the meantime, stop
    // rather than fail on the unique index mid-transaction.
    const emailInUse = await this.prisma.client.findFirst({
      where: { email: invite.email },
      select: { id: true },
    });
    if (emailInUse) {
      throw new ConflictException(
        'This invite is for an existing Kumvwa account. Sign in with that account to accept it.',
      );
    }

    const [firstName, ...rest] = dto.fullName.trim().split(/\s+/);
    const lastName = rest.join(' ');
    const passwordHash = await this.passwords.hash(dto.password);

    const clientId = await this.prisma.$transaction(async (tx) => {
      const client = await tx.client.create({
        data: {
          // NRC/DOB/address stay null until the profile wizard completes.
          firstName: firstName ?? invite.clientName,
          lastName: lastName || invite.clientName,
          phone: invite.phone,
          // Prefills the stepper: the client never retypes what the invite
          // already knows.
          email: invite.email,
        },
      });

      await tx.user.create({
        data: {
          phone: invite.phone,
          passwordHash,
          displayName: dto.fullName.trim(),
          role: 'client',
          clientId: client.id,
        },
      });

      await tx.clientLenderLink.create({
        data: { clientId: client.id, tenantId: invite.tenantId },
      });

      await tx.invite.update({
        where: { id: invite.id },
        data: {
          status: 'completed',
          clientId: client.id,
          completedAt: new Date(),
        },
      });

      return client.id;
    });

    await this.audit.record({
      actorId: clientId,
      action: 'invite.complete_account_created',
      description: 'New client account created and linked to lender via invite',
      entity: 'Client',
      entityId: clientId,
      tenantId: invite.tenantId,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      diff: { consent: dto.consent },
    });

    return { clientId, linkedExisting: false };
  }

  /**
   * Resend the invite email for a pending invite. The code is unchanged —
   * only the email is re-sent so the client can find it.
   */
  async resend(tenantId: string, actorId: string, inviteId: string) {
    const invite = await this.prisma.invite.findFirst({
      where: { id: inviteId, tenantId },
    });
    if (!invite) throw new NotFoundException('Invite not found');
    if (invite.status !== 'pending') {
      throw new BadRequestException('Only pending invites can be resent');
    }
    if (invite.expiresAt < new Date()) {
      throw new BadRequestException('Invite has expired: create a new one');
    }

    // We never store the raw code — look it up via the stored hash by
    // re-deriving it from the invite row. We can't recover the original code,
    // so we mint a fresh one and update the hash.
    const code = await this.newCode();
    await this.prisma.invite.update({
      where: { id: invite.id },
      data: { tokenHash: this.hashToken(code) },
    });

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true },
    });
    const existingAccount = !!invite.clientId;
    const qr = existingAccount
      ? undefined
      : await qrDataUrl(this.env.PLAY_STORE_URL);
    const mail = inviteResendEmail({
      clientName: invite.clientName,
      lenderName: tenant?.name ?? 'Kumvwa Finance',
      code,
      expiresAt: invite.expiresAt,
      qrDataUrl: qr,
      existingAccount,
    });

    // The delivery address is the one captured when THIS invite was created.
    // Searching the outbox by phone could return another lender's invite and
    // send them a code and a borrower's name.
    const to = invite.email;
    if (!to) {
      throw new BadRequestException(
        'This invite has no email address on file: create a new invite instead',
      );
    }
    await this.prisma.emailOutbox.create({
      data: { to, subject: mail.subject, body: mail.text, purpose: 'invite' },
    });
    this.email.sendInBackground(to, mail);

    await this.audit.record({
      actorId,
      action: 'invite.resend',
      description: `Invite resent to ${invite.clientName} with a fresh code`,
      entity: 'Invite',
      entityId: invite.id,
      tenantId,
    });

    return { id: invite.id, code, resent: true, link: this.env.APP_DOWNLOAD_URL };
  }

  /** Lender-side list for the invites screen. */
  async listForTenant(tenantId: string, status?: string) {
    const rows = await this.prisma.invite.findMany({
      where: { tenantId, ...(status ? { status: status as never } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        clientId: r.clientId,
        clientName: r.clientName,
        phone: r.phone,
        status: r.status,
        expiresAt: r.expiresAt,
        completedAt: r.completedAt,
        createdAt: r.createdAt,
      })),
    };
  }

  private hashToken(raw: string): string {
    // Codes are normalised (uppercase, separators stripped) so a client who
    // types "kmv-7xq4p" or "KMV7XQ4P" still matches.
    const normalized = raw.trim().toUpperCase().replace(/[\s-]/g, '');
    return createHash('sha256').update(normalized).digest('hex');
  }

  /** Collision-checked against other PENDING invites. */
  private async newCode(): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt++) {
      let body = '';
      for (let i = 0; i < CODE_BODY_LEN; i++) {
        body += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
      }
      const code = `KMV-${body}`;
      const clash = await this.prisma.invite.findFirst({
        where: { tokenHash: this.hashToken(code), status: 'pending' },
        select: { id: true },
      });
      if (!clash) return code;
    }
    throw new Error('Unable to allocate a unique invite code');
  }

  /** Only ever show the last 4 digits on a public lookup. */
  private maskPhone(phone: string): string {
    return phone.length >= 4 ? `••••• ${phone.slice(-4)}` : phone;
  }

  private normalize(raw: string): string {
    const phone = normalizeZmPhone(raw);
    if (!phone) throw new BadRequestException('Invalid Zambian phone number');
    return phone;
  }
}
