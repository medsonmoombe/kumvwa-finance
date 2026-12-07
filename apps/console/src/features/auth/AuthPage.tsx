import { useState } from 'react';
import { FiEye, FiEyeOff } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';

import {
  AuthButton,
  AuthField,
  AuthLayout,
  AuthLink,
  authInput,
  authSub,
  authTitle,
} from '../../components/kit';
import { ErrorBox } from '../../components/ui';
import { apiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { setPendingOtp } from './pending-otp';

const BANNER = {
  title: (
    <>
      One console for
      <br />
      <span className="text-gold-200">your whole loan book.</span>
    </>
  ),
  sub: "Clients, approvals, repayments and portfolio health in one place. Built for Zambia's SACCOs, MFIs and licensed lenders.",
};

export function AuthPage() {
  const { loginStage1, otpFlowEnabled } = useAuth();
  const nav = useNavigate();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [touched, setTouched] = useState({ email: false, password: false });
  // Unchecked by default: trust tokens are 30-day credentials on a console that
  // can approve and pay out loans, so opting in must be deliberate.
  const [remember, setRemember] = useState(false);

  async function doLogin() {
    setBusy(true);
    setError('');
    try {
      const res = await loginStage1(email, password);
      if (res.needs2fa) {
        // Step two lives on its own URL; the challenge is held in memory so the
        // password never reaches browser history.
        setPendingOtp({ email, password, devCode: res.devCode ?? '' });
        nav('/verify-otp');
      } else if (res.error) {
        setError(res.error);
      } else {
        nav('/');
      }
    } catch (e) {
      setError(apiError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout banner={BANNER}>
      <h1 className={authTitle}>Welcome back</h1>
      <p className={authSub}>Sign in to your lending console.</p>

      {error && (
        <div className="mt-5">
          <ErrorBox message={error} />
        </div>
      )}

      <form
        className="mt-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!email || !password) {
            setTouched({ email: true, password: true });
            return;
          }
          if (!busy) void doLogin();
        }}
      >
        <AuthField
          id="login-email"
          label="Work email"
          error={touched.email && !email ? 'Enter your work email' : ''}
        >
          <input
            id="login-email"
            className={authInput}
            type="email"
            value={email}
            autoComplete="username"
            autoFocus
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, email: true }))}
            placeholder="you@yourbusiness.zm"
          />
        </AuthField>

        <AuthField
          id="login-password"
          label="Password"
          error={touched.password && !password ? 'Enter your password' : ''}
          right={<AuthLink onClick={() => nav('/forgot-password')}>Forgot password?</AuthLink>}
        >
          <div className="relative">
            <input
              id="login-password"
              className={`${authInput} pr-11`}
              type={showPw ? 'text' : 'password'}
              value={password}
              autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, password: true }))}
              placeholder="Your password"
            />
            <button
              type="button"
              aria-label={showPw ? 'Hide password' : 'Show password'}
              onClick={() => setShowPw(!showPw)}
              className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-[8px] text-ink-muted transition-colors hover:text-ink"
            >
              {showPw ? <FiEyeOff size={15} /> : <FiEye size={15} />}
            </button>
          </div>
        </AuthField>

        {otpFlowEnabled && (
          <label className="mb-4 flex cursor-pointer items-center gap-2 text-[12px] text-ink-2">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-[#2E63E6]"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Trust this device for 30 days
          </label>
        )}

        <AuthButton label="Sign in" busy={busy} busyLabel="Signing in…" />

        <p className="mt-4 text-center text-[12.5px] text-ink-muted">
          New to Kumvwa?{' '}
          <AuthLink onClick={() => nav('/register')}>Register your business</AuthLink>
        </p>
      </form>
    </AuthLayout>
  );
}
