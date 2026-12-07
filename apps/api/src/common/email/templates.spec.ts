import {
  consoleSignInCodeEmail,
  inviteEmail,
  inviteResendEmail,
  passwordResetCodeEmail,
  staffAccessEmail,
  verificationCodeEmail,
} from './templates';

const expiresAt = new Date('2027-08-12T09:00:00Z');

describe('email templates', () => {
  const all = [
    verificationCodeEmail({ code: '482913', expiresInMinutes: 10 }),
    consoleSignInCodeEmail({ code: '482913', expiresInMinutes: 10 }),
    passwordResetCodeEmail({ code: '482913', expiresInMinutes: 10 }),
    inviteEmail({
      clientName: 'Mwansa Banda',
      lenderName: 'Chilenje SACCO',
      code: 'KMV-7Q4XZ',
      expiresAt,
    }),
    inviteResendEmail({
      clientName: 'Mwansa Banda',
      lenderName: 'Chilenje SACCO',
      code: 'KMV-9W2PL',
      expiresAt,
    }),
    staffAccessEmail({
      displayName: 'Jane Tester',
      tenantName: 'Chilenje SACCO',
      roleName: 'Loan officer',
      consoleUrl: 'https://console.kumvwa.zm/login',
    }),
  ];

  it('renders both a text and an html body for every message', () => {
    for (const mail of all) {
      expect(mail.subject.trim()).not.toBe('');
      expect(mail.text.trim().length).toBeGreaterThan(80);
      expect(mail.html).toContain('<!doctype html>');
      expect(mail.html).toContain('Kumvwa');
    }
  });

  it('puts the invite code in the subject-adjacent text and the html, and names the lender', () => {
    const mail = inviteEmail({
      clientName: 'Mwansa Banda',
      lenderName: 'Chilenje SACCO',
      code: 'KMV-7Q4XZ',
      expiresAt,
    });
    expect(mail.subject).toContain('Chilenje SACCO');
    expect(mail.text).toContain('KMV-7Q4XZ');
    expect(mail.html).toContain('KMV-7Q4XZ');
    expect(mail.html).toContain('kumvwa:///invite/KMV-7Q4XZ');
    // Dates are written out, not left to the client's locale.
    expect(mail.text).toContain('12 August 2027');
  });

  it('escapes names and subjects taken from user input', () => {
    const mail = inviteEmail({
      clientName: 'Mwansa <script>alert(1)</script>',
      lenderName: 'Bob & Co <b>',
      code: 'KMV-7Q4XZ',
      expiresAt,
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.html).toContain('Bob &amp; Co');
    expect(mail.subject).toContain('Bob & Co <b>');
  });

  it('states the expiry window in codes and invites', () => {
    expect(verificationCodeEmail({ code: '111111', expiresInMinutes: 10 }).text).toContain(
      'expires in 10 minutes',
    );
    expect(passwordResetCodeEmail({ code: '111111', expiresInMinutes: 15 }).text).toContain(
      'expires in 15 minutes',
    );
    expect(
      inviteEmail({
        clientName: 'A',
        lenderName: 'B',
        code: 'KMV-1',
        expiresAt,
      }).text,
    ).toContain('expires on 12 August 2027');
  });
});
