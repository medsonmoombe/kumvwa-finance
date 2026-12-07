/**
 * Seed: platform admin account + platform legal documents (v1).
 * Run: pnpm prisma:seed
 *
 * Safe to re-run — all upserts are idempotent.
 *
 * The platform-admin account is a DEVELOPMENT convenience. Its credentials are
 * published in this file, so creating it in production would hand anyone who
 * reads the repository a superuser. In prod the seed therefore stops after the
 * legal documents + default plan and only creates an admin when SEED_ADMIN_EMAIL
 * AND SEED_ADMIN_PASSWORD are supplied explicitly.
 */
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';

// The copy lives with the service so the runtime bootstrap and this seed can
// never ship different text.
import {
  DEFAULT_LEGAL_DOCUMENTS,
  LEGAL_DOCUMENT_KINDS,
} from '../src/modules/terms/legal-documents';

const prisma = new PrismaClient();

const IS_PROD = process.env.NODE_ENV === 'prod';

// Dev defaults only. Nothing below is ever used in prod: the prod branch
// requires the two SEED_ADMIN_* variables to be set by the operator.
const DEV_ADMIN_EMAIL = 'admin@kumvwa.co.zm';
const DEV_ADMIN_PHONE = '+260000000000';
const DEV_ADMIN_PASSWORD = 'Admin@1234';

async function main() {
  // 1. Platform legal documents v1 — Terms of Service and Privacy Policy.
  //    `update: {}` is deliberate: re-seeding must not rewrite a version that
  //    users may already have accepted.
  for (const kind of LEGAL_DOCUMENT_KINDS) {
    await prisma.platformTerms.upsert({
      where: { kind_version: { kind, version: 1 } },
      create: { kind, version: 1, body: DEFAULT_LEGAL_DOCUMENTS[kind] },
      update: {},
    });
    console.log(`✓ Platform ${kind} v1 seeded`);
  }

  // 2. Default billing plan — the free floor every lender starts on.
  //    3 clients included; each additional client is K100 / month. The flat
  //    base fee stays 0: the free plan bills nothing, which is why the worker's
  //    invoicing job skips it. A paid plan created in the console carries its
  //    own basePriceMinor and is invoiced monthly.
  await prisma.billingPlan.upsert({
    where: { key: 'free' },
    create: {
      key: 'free',
      name: 'Free',
      includedClients: 3,
      pricePerExtraClientMinor: 10_000n, // K100.00
      basePriceMinor: 0n,
      interval: 'monthly',
      isDefault: true,
      active: true,
    },
    update: { isDefault: true },
  });
  console.log('✓ Default billing plan (3 free clients, K100/extra) seeded');

  // 3. Platform admin user — never with published credentials.
  const email = (process.env.SEED_ADMIN_EMAIL ?? (IS_PROD ? '' : DEV_ADMIN_EMAIL)).trim();
  const password = process.env.SEED_ADMIN_PASSWORD ?? (IS_PROD ? '' : DEV_ADMIN_PASSWORD);

  if (!email || !password) {
    console.log(
      '• Platform admin not seeded: set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD ' +
        'to create the first admin in production.',
    );
    return;
  }
  if (password.length < 12) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters');
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`✓ Admin already exists  →  ${email}`);
    return;
  }

  await prisma.user.create({
    data: {
      phone: (process.env.SEED_ADMIN_PHONE ?? DEV_ADMIN_PHONE).trim(),
      email,
      passwordHash: await hash(password),
      displayName: 'Platform Admin',
      role: 'platform_admin',
      // Prod admins keep two-factor on: a stolen password alone must not mint a
      // console session for the platform account. Dev turns it off so the local
      // flow needs no email round-trip.
      twoFactorEnabled: IS_PROD,
    },
  });
  // The password is never echoed: CI logs, shell history and screen shares all
  // outlive the deploy.
  console.log(`✓ Admin created  →  ${email}`);
  if (password === DEV_ADMIN_PASSWORD) {
    console.warn(
      '⚠ The seeded admin uses the development password and 2FA is off. ' +
        'Change it on first login and enable two-factor before exposing this deployment.',
    );
  }
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
