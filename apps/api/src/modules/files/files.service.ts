import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { File as FileRow } from '@prisma/client';

import { CacheService } from '../../infra/cache.service';
import { FileScanService, SCAN_PREFIX_BYTES } from './file-scan.service';

import type { TokenClaims } from '../../common/crypto/token.service';
import { PrismaService } from '../../infra/prisma.module';
import { AuditService } from '../audit/audit.service';
import { StorageService, PRESIGN_TTL_SEC } from './storage.service';
import { MAX_UPLOAD_BYTES, type CreateUploadUrlDto, type FileKindName } from './dto/files.dto';

/** Per-kind MIME allow-list — a logo is never a PDF, an NRC photo never a PDF. */
export const ALLOWED_MIMES_BY_KIND: Record<FileKindName, readonly string[]> = {
  boz_certificate: ['application/pdf', 'image/jpeg', 'image/png'],
  kyc_document: ['application/pdf', 'image/jpeg', 'image/png'],
  nrc_photo: ['image/jpeg', 'image/png'],
  tenant_logo: ['image/png', 'image/jpeg'],
  profile_image: ['image/png', 'image/jpeg'],
  other: ['application/pdf', 'image/jpeg', 'image/png'],
};

@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly scanner: FileScanService,
    private readonly cache: CacheService,
  ) {}

  /**
   * Per-user ceiling on document reads. A stolen staff session bulk-presigning
   * an NRC library is the attack this stops; the limit is generous for a human
   * (two a minute sustained) and trivial for a script to exceed.
   */
  private async assertDownloadQuota(userId: string): Promise<void> {
    const key = `files:dl:${userId}`;
    try {
      const n = await this.cache.incr(key, 3600);
      if (n > 120) {
        await this.audit.record({
          actorId: userId,
          action: 'file.download_rate_limited',
          entity: 'File',
          diff: { window: '1h', limit: 120 },
        });
        throw new HttpException(
          'Too many document downloads in the last hour: try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // A cache failure must not block a lender opening their own certificate;
      // CacheService already serves the counter from memory in that case.
    }
  }

  /** Presigned GET for a stored object — branding everywhere reuses this. */
  presignGet(storageKey: string, mime?: string): Promise<string> {
    return this.storage.presignGet(storageKey, mime);
  }

  /**
   * Step 1 of 3. The row is reserved *now* rather than at confirm so the
   * client gets a stable `fileId` to confirm against. `checksum` stays empty
   * until the object's ETag is known.
   */
  async createUploadUrl(tenantId: string | null, actorId: string, dto: CreateUploadUrlDto) {
    const allowed = ALLOWED_MIMES_BY_KIND[dto.kind];
    if (!allowed.includes(dto.mime)) {
      throw new BadRequestException(`${dto.mime} is not an accepted type for ${dto.kind}`);
    }

    // Clients (invite/KYC uploads) have no tenant yet, their objects land
    // under a shared `clients/` prefix; everything else stays tenant-scoped.
    const storageKey =
      tenantId === null
        ? `clients/${dto.kind}/${randomUUID()}`
        : `tenants/${tenantId}/${dto.kind}/${randomUUID()}`;

    const file = await this.prisma.file.create({
      data: {
        tenantId,
        uploadedById: actorId,
        kind: dto.kind,
        storageKey,
        mime: dto.mime,
        size: dto.size,
        checksum: '',
      },
    });

    const uploadUrl = await this.storage.presignPut(storageKey, dto.mime);

    await this.audit.record({
      actorId,
      action: 'file.upload_url',
      entity: 'File',
      entityId: file.id,
      tenantId: tenantId ?? undefined,
      diff: { kind: dto.kind, mime: dto.mime, size: dto.size },
    });

    return {
      fileId: file.id,
      uploadUrl,
      storageKey,
      expiresInSec: PRESIGN_TTL_SEC,
    };
  }

  /** Step 2 of 3: prove the bytes actually landed before trusting the row. */
  async confirm(tenantId: string | null, actorId: string, fileId: string) {
    const file = await this.mustOwn(tenantId, actorId, fileId);

    const head = await this.storage.head(file.storageKey);
    if (!head) {
      throw new BadRequestException('Upload not found in storage: PUT the file before confirming');
    }
    // The declared size is checked by the DTO, but the bytes are whatever the
    // client actually PUT. Storage is authoritative: refuse an empty object or
    // one that overshot the 10 MB cap (an oversized object is deleted so it
    // cannot linger in the bucket).
    const declared = file.size;
    if (head.size <= 0) {
      throw new BadRequestException('The uploaded file is empty: upload it again');
    }
    if (head.size > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('File must be 10 MB or smaller');
    }
    if (declared > 0 && Math.abs(head.size - declared) > 1024) {
      // More than 1 KB of drift means the client lied or the upload was cut
      // short; either way the row would describe the wrong object.
      throw new BadRequestException(
        'Uploaded size does not match the declared size: upload the file again',
      );
    }

    // The declared MIME is only a claim; check the bytes themselves.
    const prefix = await this.storage.readPrefix(file.storageKey, SCAN_PREFIX_BYTES);
    this.scanner.scan(file.storageKey, file.mime, prefix);

    const updated = await this.prisma.file.update({
      where: { id: file.id },
      data: { checksum: head.etag, size: head.size },
    });

    await this.audit.record({
      actorId,
      action: 'file.confirm',
      entity: 'File',
      entityId: updated.id,
      tenantId: tenantId ?? undefined,
      diff: { checksum: updated.checksum, size: updated.size },
    });

    return {
      id: updated.id,
      kind: updated.kind,
      mime: updated.mime,
      size: updated.size,
      status: 'ready' as const,
    };
  }

  /**
   * Re-checks storage for an already-confirmed row. `confirm()` proves the
   * bytes landed once; this catches objects deleted afterwards (bucket reset,
   * lifecycle rule, manual cleanup) so a submission never points at nothing.
   */
  async assertObjectPresent(storageKey: string): Promise<void> {
    const head = await this.storage.head(storageKey);
    if (!head) {
      throw new BadRequestException(
        'The certificate is no longer in storage: upload it again before submitting',
      );
    }
  }

  /**
   * Step 3 of 3. Admins review any tenant's certificate; everyone else is
   * scoped to their own. Reading a BOZ certificate is a PII read → audited.
   */
  async downloadUrl(claims: TokenClaims, fileId: string) {
    await this.assertDownloadQuota(claims.sub);
    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException('File not found');

    const isAdmin = claims.role === 'platform_admin';
    if (!isAdmin && file.tenantId !== claims.tenantId && file.uploadedById !== claims.sub) {
      // A borrower's requirement document is uploaded tenant-less, then named
      // in its answer for one lender. That lender may open it; no other may.
      const namedInAnswer =
        file.tenantId === null &&
        !!claims.tenantId &&
        !!(await this.prisma.clientRequirementValue.findFirst({
          where: { tenantId: claims.tenantId, value: file.id },
          select: { id: true },
        }));
      if (!namedInAnswer) throw new NotFoundException('File not found');
    }

    const downloadUrl = await this.storage.presignGet(file.storageKey, file.mime);

    await this.audit.record({
      actorId: claims.sub,
      action: 'file.download_url',
      entity: 'File',
      entityId: file.id,
      tenantId: file.tenantId ?? undefined,
      diff: { kind: file.kind, asAdmin: isAdmin },
    });

    return {
      downloadUrl,
      mime: file.mime,
      size: file.size,
      expiresInSec: PRESIGN_TTL_SEC,
    };
  }

  /** Attach a confirmed image uploaded by this exact user to their profile. */
  async setProfileImage(userId: string, fileId: string) {
    const file = await this.prisma.file.findFirst({
      where: {
        id: fileId,
        uploadedById: userId,
        kind: 'profile_image',
        checksum: { not: '' },
      },
    });
    if (!file) throw new NotFoundException('Confirmed profile image not found');

    await this.prisma.user.update({
      where: { id: userId },
      data: { profileFile: { connect: { id: file.id } } },
    });
    await this.audit.record({
      actorId: userId,
      action: 'user.profile_image_update',
      entity: 'User',
      entityId: userId,
      tenantId: file.tenantId ?? undefined,
      diff: { fileId: file.id },
    });
    return { profileImageUrl: await this.presignGet(file.storageKey, file.mime) };
  }

  /** 404 (never 403) so file ids can't be probed across tenants. */
  private async mustOwn(
    tenantId: string | null,
    actorId: string,
    fileId: string,
  ): Promise<FileRow> {
    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    if (!file || file.tenantId !== tenantId) {
      throw new NotFoundException('File not found');
    }
    // Client uploads carry no tenant: NRC photos, requirement documents and
    // their own profile image, nothing else.
    if (
      tenantId === null &&
      (file.uploadedById !== actorId ||
        !['nrc_photo', 'profile_image', 'kyc_document'].includes(file.kind))
    ) {
      throw new NotFoundException('File not found');
    }
    return file;
  }
}
