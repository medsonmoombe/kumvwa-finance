import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';

import {
  AuthButton,
  AuthLayout,
  AuthLink,
  OtpInput,
  authSub,
  authTitle,
} from '../../components/kit';
import { ErrorBox } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { clearPendingOtp, getPendingOtp } from './pending-otp';

const BANNER = {
  title: (
    <>
      Your second
      <br />
      <span className="text-gold-200">factor.</span>
    </>
  ),
  sub: 'A one-time code keeps your loan book closed to anyone who only has your password.',
};

/** /verify-otp — step two of the console login, on its own URL. */
export function VerifyOtpPage() {
  const pending = getPendingOtp();
  if (!pending) return <Navigate to="/login" replace />;
  return <OtpForm email={pending.email} password={pending.password} devCode={pending.devCode} />;
}

function OtpForm({
  email,
  password,
  devCode,
}: {
  email: string;
  password: string;
  devCode: string;
}) {
  const { loginStage1, loginStage2 } = useAuth();
  const nav = useNavigate();

  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  const [otp, setOtp] = useState('');
  // Held in state, not read from the sign-in payload, because a resend mints a
  // different code than the one this page was opened with.
  const [devCodeShown, setDevCodeShown] = useState(devCode);
  // Unchecked by default: a 30-day token on a console that can approve and pay
  // out loans should be a deliberate opt-in.
  const [remember, setRemember] = useState(false);
  const [resendIn, setResendIn] = useState(58);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (resendIn <= 0) return;
    timerRef.current = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [resendIn]);

  const countdown = `${Math.floor(resendIn / 60)}:${String(resendIn % 60).padStart(2, '0')}`;

  async function verify(code = otp) {
    setBusy(true);
    setError('');
    const result = await loginStage2(code, remember);
    setBusy(false);
    if (result) {
      setError(result);
      // The rejected digits stay in the boxes otherwise, and because a full
      // six-digit code submits itself, every edit would retry the same code.
      setOtp('');
      return;
    }
    clearPendingOtp();
    nav('/');
  }

  /** Six digits is the whole code, so the form submits itself. */
  function onOtpChange(next: string) {
    setOtp(next);
    // A stale "incorrect code" must not sit above digits being retyped.
    if (error) setError('');
    if (next.length === 6 && !busy) void verify(next);
  }

  async function resend() {
    if (resending) return;
    setError('');
    setResending(true);
    const result = await loginStage1(email, password);
    setResending(false);
    if (result.error) {
      // Do not run the countdown down on a send that never happened.
      setError(result.error);
      return;
    }
    // A fresh code invalidates the one still sitting in the boxes.
    setOtp('');
    if (result.devCode) setDevCodeShown(result.devCode);
    setResendIn(58);
  }

  return (
    <AuthLayout banner={BANNER}>
      <h1 className={authTitle}>Enter your code</h1>
      <p className={authSub}>
        Sent to <span className="font-semibold text-ink">{email}</span> · expires in 5 minutes
      </p>

      {error && (
        <div className="mt-5">
          <ErrorBox message={error} />
        </div>
      )}

      <form
        className="mt-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && otp.length === 6) void verify();
        }}
      >
        <OtpInput value={otp} onChange={onOtpChange} error={!!error} />

        <div className="mb-5 flex items-center justify-between text-[11.5px]">
          {resendIn > 0 ? (
            <span className="text-ink-muted">Resend in {countdown}</span>
          ) : (
            <AuthLink onClick={() => void resend()}>
              {resending ? 'Sending…' : 'Resend code'}
            </AuthLink>
          )}
          <AuthLink
            onClick={() => {
              clearPendingOtp();
              nav('/login');
            }}
          >
            Use a different email
          </AuthLink>
        </div>

        <label className="mb-4 flex cursor-pointer items-center gap-2 text-[12px] text-ink-2">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-[#2E63E6]"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          Trust this device for 30 days
        </label>

        <AuthButton
          label="Verify and continue"
          busy={busy}
          busyLabel="Verifying…"
          disabled={otp.length < 6}
        />

        {devCodeShown && <DevCode code={devCodeShown} />}
      </form>
    </AuthLayout>
  );
}

function DevCode({ code }: { code: string }) {
  return (
    <div className="mt-4 rounded-input border border-dashed border-brand-100 bg-brand-50 px-3 py-2 text-[11px] text-brand-600">
      Development only: your code is <b>{code}</b>
    </div>
  );
}
