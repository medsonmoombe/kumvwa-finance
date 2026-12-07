import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  AuthButton,
  AuthField,
  AuthLayout,
  AuthLink,
  AuthStepper,
  OtpInput,
  authInput,
  authSub,
  authTitle,
} from '../../components/kit';
import { ErrorBox } from '../../components/ui';
import { api, apiError } from '../../lib/api';

const BANNER = {
  title: (
    <>
      Get back into
      <br />
      <span className="text-gold-200">your console.</span>
    </>
  ),
  sub: 'We email a one-time code. Resetting the password signs out every other device on the account.',
};

export function ForgotPasswordPage() {
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [newPw, setNewPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [devCode, setDevCode] = useState('');

  async function request() {
    setBusy(true);
    setError('');
    try {
      const res = await api.post<{ sent: boolean; devCode?: string }>('/auth/password/forgot', {
        email,
      });
      setDevCode(res.data.devCode ?? '');
      setStep(1);
    } catch (e) {
      setError(apiError(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/password/reset', { email, code: otp, newPassword: newPw });
      setStep(2);
    } catch (e) {
      setError(apiError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout banner={BANNER}>
      {step === 0 && (
        <>
          <h1 className={authTitle}>Reset your password</h1>
          <p className={authSub}>We will email you a six-digit code.</p>

          {error && (
            <div className="mt-5">
              <ErrorBox message={error} />
            </div>
          )}

          <div className="mt-5">
            <AuthStepper steps={['Request', 'Code', 'New password']} current={0} />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && email.trim()) void request();
              }}
            >
              <AuthField id="reset-email" label="Work email">
                <input
                  id="reset-email"
                  className={authInput}
                  type="email"
                  value={email}
                  autoComplete="username"
                  autoFocus
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@yourbusiness.zm"
                />
              </AuthField>
              <AuthButton
                label="Send reset code"
                busy={busy}
                busyLabel="Sending…"
                disabled={!email.trim()}
              />
            </form>
            <p className="mt-4 text-center">
              <AuthLink onClick={() => nav('/login')}>Back to sign in</AuthLink>
            </p>
          </div>
        </>
      )}

      {step === 1 && (
        <>
          <h1 className={authTitle}>Check your inbox</h1>
          <p className={authSub}>
            Code sent to <span className="font-semibold text-ink">{email}</span>
          </p>

          {error && (
            <div className="mt-5">
              <ErrorBox message={error} />
            </div>
          )}

          <div className="mt-5">
            <AuthStepper steps={['Request', 'Code', 'New password']} current={1} />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && otp.length === 6 && newPw.length >= 8) void confirm();
              }}
            >
              <OtpInput value={otp} onChange={setOtp} error={!!error} />

              <AuthField id="reset-password" label="New password" hint="At least 8 characters.">
                <input
                  id="reset-password"
                  className={authInput}
                  type="password"
                  value={newPw}
                  autoComplete="new-password"
                  onChange={(e) => setNewPw(e.target.value)}
                  placeholder="Your new password"
                />
              </AuthField>

              <AuthButton
                label="Set new password"
                busy={busy}
                busyLabel="Saving…"
                disabled={otp.length < 6 || newPw.length < 8}
              />
            </form>
            <p className="mt-4 text-center">
              <AuthLink onClick={() => setStep(0)}>Use a different email</AuthLink>
            </p>
            {devCode && (
              <div className="mt-4 rounded-input border border-dashed border-brand-100 bg-brand-50 px-3 py-2 text-[11px] text-brand-600">
                Development only: your code is <b>{devCode}</b>
              </div>
            )}
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <div className="mb-6 flex h-11 w-11 items-center justify-center rounded-[12px] bg-accent-50 text-[18px] text-accent-700">
            ✓
          </div>
          <h1 className={authTitle}>Password updated</h1>
          <p className={authSub}>Every other session on this account has been signed out.</p>
          <div className="mt-5">
            <AuthStepper steps={['Request', 'Code', 'New password']} current={3} />
            <AuthButton type="button" label="Back to sign in" onClick={() => nav('/login')} />
          </div>
        </>
      )}
    </AuthLayout>
  );
}
