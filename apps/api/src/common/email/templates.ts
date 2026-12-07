/**
 * Transactional email copy, in one place.
 *
 * Every message follows the same shape so the mail reads like one product:
 *
 *  - a subject that says what the mail is, not "Notification",
 *  - one clear action, numbered when there is more than one,
 *  - the code or link on its own line, so it can be copied on any client,
 *  - how long it lasts and whether it works more than once,
 *  - what to do if it wasn't you,
 * - a plain-text version that is the real message, and an HTML version that
 * carries the same words, never one that hides a detail from the other.
 *
 * HTML mail has to survive Outlook and a phone in the sun: tables, inline
 * styles, no external CSS, no images. A text-only client gets the whole
 * message, not a "view this email in your browser" stub.
 */

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

const BRAND = '#1A4FBF';
const INK = '#0F1115';
const MUTED = '#5B6472';
const LINE = '#E7EAF1';
const SURFACE = '#F5F6F8';

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 12 August 2027, unambiguous to both a Zambian and an international reader. */
function longDate(value: Date): string {
  return value.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** The one styling the shell owns: everything else is plain paragraphs. */
function paragraph(html: string, muted = false): string {
  return `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:${muted ? MUTED : INK};">${html}</p>`;
}

function codeBlock(code: string): string {
  return [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;">`,
    `<tr><td align="center" style="background:${SURFACE};border:1px solid ${LINE};border-radius:6px;padding:18px 12px;">`,
    `<span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',monospace;font-size:30px;line-height:1;letter-spacing:8px;font-weight:700;color:${BRAND};">${esc(code)}</span>`,
    `</td></tr></table>`,
  ].join('');
}

function shell(options: {
  title: string;
  /** Shown in the inbox preview line, next to the subject. */
  preview: string;
  heading: string;
  body: string;
  footnote?: string;
}): string {
  const footnote =
    options.footnote ??
    'Kumvwa will never ask you for a code, a password or a PIN by phone, WhatsApp or email.';
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${esc(options.title)}</title></head>`,
    `<body style="margin:0;padding:0;background:${SURFACE};">`,
    // Preview text: without it the inbox shows the first CSS it finds.
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(options.preview)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SURFACE};padding:24px 12px;">`,
    '<tr><td align="center">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${LINE};border-radius:8px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">`,
    `<tr><td style="padding:18px 28px;border-bottom:1px solid ${LINE};">`,
    `<span style="font-size:15px;font-weight:700;letter-spacing:-0.2px;color:${INK};">Kumvwa</span>`,
    `<span style="font-size:9px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${BRAND};">&nbsp;Finance</span>`,
    '</td></tr>',
    '<tr><td style="padding:28px 28px 6px;">',
    `<h1 style="margin:0 0 14px;font-size:19px;line-height:1.3;font-weight:700;color:${INK};">${esc(options.heading)}</h1>`,
    options.body,
    '</td></tr>',
    `<tr><td style="padding:16px 28px 22px;border-top:1px solid ${LINE};">`,
    `<p style="margin:0;font-size:11px;line-height:1.6;color:${MUTED};">${esc(footnote)}</p>`,
    '</td></tr>',
    '</table>',
    `<p style="max-width:560px;margin:12px auto 0;font-size:10.5px;line-height:1.5;color:#8A93A3;text-align:center;">Kumvwa provides software only and is not liable for lending decisions or client repayment.</p>`,
    '</td></tr></table></body></html>',
  ].join('');
}

/** App sign-up / sign-in code. Neutral about the reason, because OTP purposes differ. */
export function verificationCodeEmail({
  code,
  expiresInMinutes,
}: {
  code: string;
  expiresInMinutes: number;
}): EmailContent {
  return {
    subject: 'Your Kumvwa verification code',
    text: [
      'Hi,',
      '',
      'Here is your Kumvwa verification code. Enter it in the app to continue:',
      '',
      `    ${code}`,
      '',
      `The code expires in ${expiresInMinutes} minutes and works once.`,
      '',
      "If you didn't ask for this code, you can ignore this email. Nobody can",
      'use the code without it, and your account stays as it is.',
      '',
      'Kumvwa Finance',
    ].join('\n'),
    html: shell({
      title: 'Your Kumvwa verification code',
      preview: `Your code is ${code}`,
      heading: 'Your verification code',
      body: [
        paragraph('Enter this code in the Kumvwa app to continue:'),
        codeBlock(code),
        paragraph(`It expires in ${expiresInMinutes} minutes and works once.`, true),
        paragraph(
          "If you didn't ask for this code, ignore this email. Nobody can use it without the code, and your account stays as it is.",
          true,
        ),
      ].join(''),
    }),
  };
}

/** Console second factor. The reader is at a keyboard, so say where to type it. */
export function consoleSignInCodeEmail({
  code,
  expiresInMinutes,
}: {
  code: string;
  expiresInMinutes: number;
}): EmailContent {
  return {
    subject: 'Your Kumvwa Console sign-in code',
    text: [
      'Hi,',
      '',
      'Someone entered your password on the Kumvwa Console. To finish signing',
      'in, enter this code on the code screen:',
      '',
      `    ${code}`,
      '',
      `The code expires in ${expiresInMinutes} minutes and works once.`,
      '',
      "If this wasn't you, ignore this email. The sign-in cannot finish without",
      'this code, so nothing has changed on your account. If it keeps happening,',
      'change your password.',
      '',
      'Kumvwa Finance',
    ].join('\n'),
    html: shell({
      title: 'Your Kumvwa Console sign-in code',
      preview: `Your Console code is ${code}`,
      heading: 'Finish signing in',
      body: [
        paragraph(
          'Someone entered your password on the Kumvwa Console. Enter this code on the code screen to finish signing in:',
        ),
        codeBlock(code),
        paragraph(`It expires in ${expiresInMinutes} minutes and works once.`, true),
        paragraph(
          "If this wasn't you, ignore this email. The sign-in cannot finish without the code, so nothing has changed. If it keeps happening, change your password.",
          true,
        ),
      ].join(''),
    }),
  };
}

export function passwordResetCodeEmail({
  code,
  expiresInMinutes,
}: {
  code: string;
  expiresInMinutes: number;
}): EmailContent {
  return {
    subject: 'Reset your Kumvwa password',
    text: [
      'Hi,',
      '',
      'We received a request to reset the password on your Kumvwa account.',
      'Your reset code is:',
      '',
      `    ${code}`,
      '',
      `Enter it in the app to choose a new password. It expires in ${expiresInMinutes} minutes and works once.`,
      '',
      "If you didn't ask for this, ignore this email: your password stays as it",
      'is. If you get several of these, ask your lender to check who has access',
      'to your account.',
      '',
      'Kumvwa Finance',
    ].join('\n'),
    html: shell({
      title: 'Reset your Kumvwa password',
      preview: `Your reset code is ${code}`,
      heading: 'Reset your password',
      body: [
        paragraph(
          'We received a request to reset the password on your Kumvwa account. Enter this code in the app to choose a new one:',
        ),
        codeBlock(code),
        paragraph(`The code expires in ${expiresInMinutes} minutes and works once.`, true),
        paragraph(
          "If you didn't ask for this, ignore this email. Your password stays as it is.",
          true,
        ),
      ].join(''),
    }),
  };
}

/**
 * Borrower invitation. It is the first thing a client sees from a lender they
 * may not know, so it names the lender, says what the app is for, and makes the
 * code the only thing they need to write down.
 */
export function inviteEmail({
  clientName,
  lenderName,
  code,
  expiresAt,
  qrDataUrl,
  existingAccount = false,
}: {
  clientName: string;
  lenderName: string;
  code: string;
  expiresAt: Date;
  /** Only for a brand-new borrower: an existing one already has the app. */
  qrDataUrl?: string;
  /**
   * Someone who already has a Kumvwa account. They accept inside the app with
   * that account; nothing here is shown to the lender.
   */
  existingAccount?: boolean;
}): EmailContent {
  const deepLink = `kumvwa:///invite/${code}`;
  const expires = longDate(expiresAt);
  return {
    subject: `${lenderName} invited you to Kumvwa`,
    text: [
      `Hi ${clientName},`,
      '',
      `${lenderName} uses Kumvwa to manage their lending, and has invited you to`,
      'join. Kumvwa is the app where you see your loan balance, your repayment',
      'schedule and your receipts.',
      '',
      'To get started:',
      existingAccount
        ? '1. Open Kumvwa and sign in to your existing account.'
        : '1. Install the Kumvwa app for Android (scan the QR code below, or search',
      ...(existingAccount
        ? []
        : ['   for Kumvwa Finance on Google Play).']),
      '2. Choose "I have an invite code".',
      '3. Enter this code:',
      '',
      `    ${code}`,
      '',
      `On the phone with the app installed, this link opens the same screen: ${deepLink}`,
      '',
      `The code works once and expires on ${expires}.`,
      '',
      "If you weren't expecting this invitation, ignore this email. Nothing is",
      'created until you enter the code, and no money moves on its own.',
      '',
      'Questions? Reply to this email and we will help.',
      '',
      'Kumvwa Finance',
    ].join('\n'),
    html: shell({
      title: `${lenderName} invited you to Kumvwa`,
      preview: `${lenderName} invited you. Your code is ${code}`,
      heading: `${lenderName} invited you to Kumvwa`,
      body: [
        paragraph(`Hi ${esc(clientName)},`),
        paragraph(
          `${esc(lenderName)} uses Kumvwa to manage their lending, and has invited you to join. In the app you see your balance, your repayment schedule and your receipts.`,
        ),
        paragraph('To get started:'),
        `<ol style="margin:0 0 14px;padding-left:20px;font-size:14px;line-height:1.7;color:${INK};">`,
        existingAccount
          ? '<li>Open Kumvwa and sign in to your existing account.</li>'
          : '<li>Install the Kumvwa app for Android: scan the QR code below, or search for Kumvwa Finance on Google Play.</li>',
        '<li>Choose &ldquo;I have an invite code&rdquo;.</li>',
        '<li>Enter the code below.</li>',
        ...(qrDataUrl
          ? [
              `<img src="${qrDataUrl}" alt="QR code to download the Kumvwa Finance app from Google Play" width="180" height="180" style="display:block;margin:0 0 14px;border:1px solid ${LINE};border-radius:12px;" />`,
            ]
          : []),
        '</ol>',
        codeBlock(code),
        `<p style="margin:0 0 14px;font-size:13px;line-height:1.6;color:${MUTED};">On the phone with the app installed, <a href="${esc(deepLink)}" style="color:${BRAND};">this link opens the same screen</a>.</p>`,
        paragraph(
          `The code works once and expires on ${esc(expires)}. If you weren't expecting this invitation, ignore this email. Nothing is created until you enter the code.`,
          true,
        ),
        paragraph('Questions? Reply to this email and we will help.', true),
      ].join(''),
      footnote:
        'You received this because a lender using Kumvwa entered your email address. If that was a mistake, ignore this email.',
    }),
  };
}

/** A fresh code for an invite that expired or got lost. */
export function inviteResendEmail({
  clientName,
  lenderName,
  code,
  expiresAt,
  qrDataUrl,
  existingAccount = false,
}: {
  clientName: string;
  lenderName: string;
  code: string;
  expiresAt: Date;
  /** Only for a brand-new borrower: an existing one already has the app. */
  qrDataUrl?: string;
  /**
   * Someone who already has a Kumvwa account. They accept inside the app with
   * that account; nothing here is shown to the lender.
   */
  existingAccount?: boolean;
}): EmailContent {
  const deepLink = `kumvwa:///invite/${code}`;
  const expires = longDate(expiresAt);
  return {
    subject: `Your new invite code from ${lenderName}`,
    text: [
      `Hi ${clientName},`,
      '',
      `Here is a fresh invite code from ${lenderName}. The previous one no longer`,
      'works, so use this one:',
      '',
      `    ${code}`,
      '',
      `On the phone with the app installed: ${deepLink}`,
      '',
      `It works once and expires on ${expires}.`,
      '',
      'Kumvwa Finance',
    ].join('\n'),
    html: shell({
      title: `Your new invite code from ${lenderName}`,
      preview: `Your new code is ${code}`,
      heading: 'Your new invite code',
      body: [
        paragraph(`Hi ${esc(clientName)},`),
        paragraph(
          `Here is a fresh invite code from ${esc(lenderName)}. The previous one no longer works, so use this one:`,
        ),
        codeBlock(code),
        ...(qrDataUrl
          ? [
              `<img src="${qrDataUrl}" alt="QR code to download the Kumvwa Finance app from Google Play" width="180" height="180" style="display:block;margin:0 0 14px;border:1px solid ${LINE};border-radius:12px;" />`,
            ]
          : []),
        `<p style="margin:0 0 14px;font-size:13px;line-height:1.6;color:${MUTED};">On the phone with the app installed, <a href="${esc(deepLink)}" style="color:${BRAND};">this link opens the same screen</a>.</p>`,
        paragraph(`It works once and expires on ${esc(expires)}.`, true),
      ].join(''),
    }),
  };
}

/**
 * Credentials for a new staff member. The password is deliberately absent, the
 * administrator hands it over in person or over a channel they already trust.
 */
export function staffAccessEmail({
  displayName,
  tenantName,
  roleName,
  consoleUrl,
}: {
  displayName: string;
  tenantName: string;
  roleName: string;
  consoleUrl: string;
}): EmailContent {
  return {
    subject: `Your ${tenantName} console access`,
    text: [
      `Hi ${displayName},`,
      '',
      `You have been added to the ${tenantName} console as ${roleName}.`,
      '',
      'To sign in:',
      `1. Open ${consoleUrl}`,
      '2. Use this email address and the temporary password your administrator',
      '   gave you.',
      '3. On a new device, we will email you a one-time code before you get in.',
      '',
      'The temporary password is not in this email. Change it after your first',
      'sign-in.',
      '',
      'Kumvwa Finance',
    ].join('\n'),
    html: shell({
      title: `Your ${tenantName} console access`,
      preview: `You can now sign in to ${tenantName}`,
      heading: `Welcome to ${tenantName}`,
      body: [
        paragraph(`Hi ${esc(displayName)},`),
        paragraph(
          `You have been added to the ${esc(tenantName)} console as <b>${esc(roleName)}</b>.`,
        ),
        paragraph('To sign in:'),
        `<ol style="margin:0 0 14px;padding-left:20px;font-size:14px;line-height:1.7;color:${INK};">`,
        `<li>Open <a href="${esc(consoleUrl)}" style="color:${BRAND};">${esc(consoleUrl)}</a>.</li>`,
        '<li>Use this email address and the temporary password your administrator gave you.</li>',
        '<li>On a new device, we will email you a one-time code before you get in.</li>',
        '</ol>',
        paragraph(
          'The temporary password is not in this email. Change it after your first sign-in.',
          true,
        ),
      ].join(''),
    }),
  };
}
