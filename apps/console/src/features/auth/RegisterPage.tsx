import { useEffect, useState } from 'react';
import { FiEye, FiEyeOff, FiUploadCloud } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';

import {
  AuthButton,
  AuthField,
  AuthLink,
  AuthPlainLayout,
  AuthStepper,
  authInput,
  authInputBad,
  authSub,
  authTitle,
} from '../../components/kit';
import { ErrorBox } from '../../components/ui';
import { api, apiError, setTokens } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { NRC_RE, formatNrc, nrcError } from '../../lib/nrc';
import { MAX_UPLOAD_MB, assertUploadable, uploadErrorMessage, uploadFile } from '../../lib/upload';

/** Multi-line control that matches [authInput] but sizes to its content. */
const areaCls =
  'w-full rounded-input border border-line bg-white px-3.5 py-2 text-[14px] text-[#3A4050] outline-none placeholder:text-[#9CA3AF] disabled:cursor-not-allowed disabled:bg-surface';

/**
 * Zambian mobile numbers, accepting `0971234567`, `+260971234567` and
 * `260971234567`. Returns the canonical local form, or null when invalid.
 */
function normalizeZmPhone(v: string): string | null {
  const d = v.replace(/\D/g, '');
  if (/^260[5-9]\d{8}$/.test(d)) return `0${d.slice(3)}`;
  if (/^0[5-9]\d{8}$/.test(d)) return d;
  if (/^[5-9]\d{8}$/.test(d)) return `0${d}`;
  return null;
}

function isValidEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}

type Step = 1 | 2 | 3;

const COPY: Record<Step, { title: string; sub: string }> = {
  1: {
    title: 'Register your business',
    sub: 'Tell us who is lending. We verify every lender before they can offer loans.',
  },
  2: {
    title: 'Create your login',
    sub: 'The email and password you will use to open the console every day.',
  },
  3: {
    title: 'Confirm your identity',
    sub: 'The responsible contact person. A Bank of Zambia certificate is optional.',
  },
};

const STEPS = ['Business', 'Account', 'Identity'];

export function RegisterPage() {
  const { refreshSession } = useAuth();
  const nav = useNavigate();

  const [step, setStep] = useState<Step>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // step 1 — the lending business
  const [rName, setRName] = useState('');
  const [rType, setRType] = useState('sacco');
  const [rContact, setRContact] = useState('');
  const [rDescription, setRDescription] = useState('');
  const [rPhone, setRPhone] = useState('');
  const [rAddress, setRAddress] = useState('');
  const [rTpin, setRTpin] = useState('');

  // step 2 — console credentials
  const [rEmail, setREmail] = useState('');
  const [rPassword, setRPassword] = useState('');
  const [rConfirm, setRConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);

  // step 3 — BOZ certificate + owner NRC + terms
  const [rFile, setRFile] = useState<File | null>(null);
  const [rFileError, setRFileError] = useState('');
  const [rNrc, setRNrc] = useState('');
  const [rAgreed, setRAgreed] = useState(false);
  const [terms, setTerms] = useState<{ version: number; body: string } | null>(null);
  const [termsRetry, setTermsRetry] = useState(0);
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (step === 3) {
      setTerms(null);
      api
        .get('/terms/platform')
        .then((r) => setTerms(r.data as { version: number; body: string }))
        .catch(() => {});
    }
  }, [step, termsRetry]);

  const emailOk = isValidEmail(rEmail);
  const phoneOk = normalizeZmPhone(rPhone) !== null;
  const tpinOk = /^\d{10}$/.test(rTpin);
  const nrcOk = NRC_RE.test(rNrc);
  const descriptionLength = rDescription.trim().length;

  /** Inline errors appear only once a field has been visited or submitted. */
  const show = (key: string) => touched[key] === true;

  /** Everything the current step still needs — the button is gated on this. */
  const missing: Record<Step, string[]> = {
    1: [
      ...(rName.trim() ? [] : ['Business name']),
      ...(rType ? [] : ['Business type']),
      ...(rContact.trim() ? [] : ['Contact person']),
      ...(descriptionLength >= 20 ? [] : ['Business description (20+ characters)']),
      ...(tpinOk ? [] : ['A 10-digit TPIN']),
      ...(phoneOk ? [] : ['A valid Zambian mobile number']),
    ],
    2: [
      ...(emailOk ? [] : ['A valid work email address']),
      ...(rPassword.length >= 8 ? [] : ['A password of at least 8 characters']),
      ...(rConfirm && rConfirm === rPassword ? [] : ['Matching passwords']),
    ],
    3: [
      ...(!rNrc ? ['Owner NRC'] : nrcOk ? [] : ['Owner NRC in the form 245711/63/1']),
      ...(rAgreed ? [] : ['Acceptance of the Platform Terms']),
      ...(terms ? [] : ['Platform Terms still loading: reload via View']),
    ],
  };

  function next(s: Step) {
    setError('');
    setStep(s);
  }

  async function submit() {
    setTouched((t) => ({ ...t, file: true, nrc: true, agreed: true }));
    if (missing[3].length > 0) return;
    setBusy(true);
    setError('');
    try {
      const reg = await api.post('/auth/register/tenant', {
        phone: normalizeZmPhone(rPhone) ?? rPhone,
        password: rPassword,
        email: rEmail.trim(),
        businessName: rName.trim(),
        businessType: rType,
        contactPerson: rContact.trim(),
        businessDescription: rDescription.trim(),
        address: rAddress.trim() || undefined,
        tpin: rTpin,
        ownerNrc: rNrc,
        acceptedTermsVersion: terms?.version,
      });
      const d = reg.data as { accessToken: string; refreshToken: string };
      setTokens(d.accessToken);

      // The account exists now, so the certificate can finally be attached:
      // presign → PUT → confirm → submit for review, all with the new token.
      let notice = '';
      if (rFile) {
        try {
          const fileId = await uploadFile(rFile, 'boz_certificate');
          await api.post('/tenants/me/verification', { fileId, ownerNrc: rNrc });
        } catch (e) {
          notice =
            `Your business account was created, but the optional BOZ certificate was not attached: ` +
            `${uploadErrorMessage(e)} You can add it later from the verification screen.`;
        }
      }

      await refreshSession();
      nav('/status', { state: notice ? { notice } : undefined });
    } catch (e) {
      setError(apiError(e));
      setBusy(false);
    }
  }

  const pdfUrl = `${import.meta.env.VITE_API_URL ?? 'http://localhost:8080/api/v1'}/terms/platform/pdf`;
  const stepGated = missing[step].length > 0;

  return (
    <AuthPlainLayout
      action={
        <span className="text-[12px] text-ink-muted sm:text-[12.5px]">
          Already registered? <AuthLink onClick={() => nav('/login')}>Sign in</AuthLink>
        </span>
      }
    >
      <div className="flex items-end justify-between gap-6">
        <div className="min-w-0">
          <h1 className={authTitle}>{COPY[step].title}</h1>
          <p className={authSub}>{COPY[step].sub}</p>
        </div>
        {step > 1 && (
          <div className="pb-1">
            <AuthLink onClick={() => next((step - 1) as Step)}>Back</AuthLink>
          </div>
        )}
      </div>

      <div className="mt-2">
        <AuthStepper steps={STEPS} current={step - 1} />
      </div>

      <div className="rounded-[20px] border border-line bg-white px-6 py-3 shadow-c2 sm:px-7">
        {error && (
          <div className="mb-4">
            <ErrorBox message={error} />
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (stepGated) {
              // Reveal every missing field's message rather than failing silently.
              setTouched((t) => ({
                ...t,
                name: true,
                contact: true,
                phone: true,
                tpin: true,
                description: true,
                email: true,
                password: true,
                confirm: true,
                nrc: true,
                agreed: true,
              }));
              return;
            }
            if (step < 3) next((step + 1) as Step);
            else void submit();
          }}
        >
          {/* ══ STEP 1, Business ══ */}
          {step === 1 && (
            <div className="grid grid-cols-1 gap-x-5 sm:grid-cols-2">
              <AuthField
                id="reg-name"
                label="Business name"
                error={show('name') && !rName.trim() ? 'Enter the registered business name' : ''}
              >
                <input
                  id="reg-name"
                  className={`${authInput}${show('name') && !rName.trim() ? authInputBad : ''}`}
                  value={rName}
                  autoFocus
                  onChange={(e) => setRName(e.target.value)}
                  onBlur={() => setTouched((t) => ({ ...t, name: true }))}
                  placeholder="e.g. Chilenje Community SACCO"
                />
              </AuthField>

              <AuthField id="reg-type" label="Business type">
                <select
                  id="reg-type"
                  className={authInput}
                  value={rType}
                  onChange={(e) => setRType(e.target.value)}
                >
                  <option value="sacco">SACCO / Cooperative</option>
                  <option value="mfi">Microfinance Institution</option>
                  <option value="individual_lender">Individual Lender</option>
                  <option value="other">Other</option>
                </select>
              </AuthField>

              <AuthField
                id="reg-contact"
                label="Contact person"
                error={
                  show('contact') && !rContact.trim() ? 'Enter the contact person’s full name' : ''
                }
              >
                <input
                  id="reg-contact"
                  className={`${authInput}${show('contact') && !rContact.trim() ? authInputBad : ''}`}
                  value={rContact}
                  onChange={(e) => setRContact(e.target.value)}
                  onBlur={() => setTouched((t) => ({ ...t, contact: true }))}
                  placeholder="e.g. Mwansa Bwalya"
                />
              </AuthField>

              <AuthField
                id="reg-phone"
                label="Phone number"
                error={
                  show('phone') && !phoneOk ? 'Enter a Zambian mobile number, e.g. 0971234567' : ''
                }
              >
                <input
                  id="reg-phone"
                  className={`${authInput} tabular-nums${show('phone') && !phoneOk ? authInputBad : ''}`}
                  type="tel"
                  inputMode="tel"
                  value={rPhone}
                  onChange={(e) => setRPhone(e.target.value.replace(/[^\d+]/g, '').slice(0, 13))}
                  onBlur={() => setTouched((t) => ({ ...t, phone: true }))}
                  placeholder="0971234567 or +260971234567"
                />
              </AuthField>

              <AuthField
                id="reg-tpin"
                label="TPIN"
                hint="10 digits, from your ZRA registration."
                error={
                  show('tpin') && !tpinOk
                    ? rTpin
                      ? 'TPIN must be 10 digits'
                      : 'Enter your TPIN'
                    : ''
                }
              >
                <input
                  id="reg-tpin"
                  className={`${authInput} tabular-nums${show('tpin') && !tpinOk ? authInputBad : ''}`}
                  value={rTpin}
                  inputMode="numeric"
                  onChange={(e) => setRTpin(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  onBlur={() => setTouched((t) => ({ ...t, tpin: true }))}
                  placeholder="e.g. 1000123456"
                />
              </AuthField>

              <AuthField id="reg-address" label="Physical address" optional>
                <input
                  id="reg-address"
                  className={authInput}
                  value={rAddress}
                  onChange={(e) => setRAddress(e.target.value)}
                  placeholder="e.g. Plot 7, Lusaka"
                />
              </AuthField>

              <div className="sm:col-span-2">
                <AuthField
                  id="reg-description"
                  label="Business description"
                  hint={`What you lend and to whom · ${descriptionLength}/20`}
                  error={
                    show('description') && descriptionLength < 20
                      ? 'Enter at least 20 characters about the business'
                      : ''
                  }
                >
                  <textarea
                    id="reg-description"
                    className={areaCls}
                    rows={2}
                    value={rDescription}
                    onChange={(e) => setRDescription(e.target.value.slice(0, 1000))}
                    onBlur={() => setTouched((t) => ({ ...t, description: true }))}
                    placeholder="e.g. Short-term working-capital loans to market traders in Lusaka."
                  />
                </AuthField>
              </div>
            </div>
          )}

          {/* ══ STEP 2, Account ══ */}
          {step === 2 && (
            <div className="grid grid-cols-1 gap-x-5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <AuthField
                  id="reg-email"
                  label="Work email"
                  error={
                    show('email') && !emailOk
                      ? 'Enter a valid email address, e.g. info@yourbusiness.zm'
                      : ''
                  }
                >
                  <input
                    id="reg-email"
                    className={`${authInput}${show('email') && !emailOk ? authInputBad : ''}`}
                    type="email"
                    value={rEmail}
                    autoComplete="email"
                    autoFocus
                    onChange={(e) => setREmail(e.target.value)}
                    onBlur={() => setTouched((t) => ({ ...t, email: true }))}
                    placeholder="e.g. info@yourbusiness.zm"
                  />
                </AuthField>
              </div>

              <AuthField
                id="reg-password"
                label="Password"
                hint="At least 8 characters."
                error={show('password') && rPassword.length < 8 ? 'Use at least 8 characters' : ''}
              >
                <div className="relative">
                  <input
                    id="reg-password"
                    className={`${authInput} pr-11${show('password') && rPassword.length < 8 ? authInputBad : ''}`}
                    type={showPw ? 'text' : 'password'}
                    value={rPassword}
                    autoComplete="new-password"
                    onChange={(e) => setRPassword(e.target.value)}
                    onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                    placeholder="Your password"
                  />
                  <button
                    type="button"
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPw(!showPw)}
                    className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-[7px] text-ink-muted transition-colors hover:text-ink"
                  >
                    {showPw ? <FiEyeOff size={15} /> : <FiEye size={15} />}
                  </button>
                </div>
              </AuthField>

              <AuthField
                id="reg-confirm"
                label="Confirm password"
                error={show('confirm') && rConfirm !== rPassword ? 'Passwords do not match' : ''}
              >
                <input
                  id="reg-confirm"
                  className={`${authInput}${show('confirm') && rConfirm !== rPassword ? authInputBad : ''}`}
                  type={showPw ? 'text' : 'password'}
                  value={rConfirm}
                  autoComplete="new-password"
                  onChange={(e) => setRConfirm(e.target.value)}
                  onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
                  placeholder="Repeat password"
                />
              </AuthField>
            </div>
          )}

          {/* ══ STEP 3, identity + optional evidence ══ */}
          {step === 3 && (
            <div className="grid grid-cols-1 gap-x-5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  className={`mb-3 flex cursor-pointer items-center justify-center gap-3 rounded-input border-[1.5px] border-dashed px-4 py-3.5 text-center transition-colors ${
                    rFile
                      ? 'border-accent-500 bg-accent-50'
                      : 'border-brand-100 bg-brand-50 hover:border-brand-500'
                  }`}
                >
                  {rFile ? (
                    <>
                      <b className="text-[12.5px] text-accent-700">✓ {rFile.name}</b>
                      <span className="text-[11px] text-ink-muted">
                        {(rFile.size / 1024).toFixed(0)} KB · change
                      </span>
                    </>
                  ) : (
                    <>
                      <FiUploadCloud size={18} className="text-brand-500" />
                      <b className="text-[12.5px] text-ink">
                        Attach BOZ certificate
                        <span className="ml-1 font-normal text-ink-muted">optional</span>
                      </b>
                      <span className="text-[11px] text-ink-muted">
                        PDF, JPG or PNG · max {MAX_UPLOAD_MB} MB
                      </span>
                    </>
                  )}
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    className="hidden"
                    onChange={(e) => {
                      const picked = e.target.files?.[0] ?? null;
                      setRFileError('');
                      if (!picked) {
                        setRFile(null);
                        return;
                      }
                      // Refuse the wrong size/type here, before it reaches storage.
                      try {
                        assertUploadable(picked);
                        setRFile(picked);
                      } catch (err) {
                        setRFile(null);
                        setRFileError(uploadErrorMessage(err));
                      }
                      setTouched((t) => ({ ...t, file: true }));
                    }}
                  />
                </label>
                {rFileError && (
                  <p className="mb-3 text-[11.5px] font-medium text-danger-500">{rFileError}</p>
                )}
              </div>

              <AuthField
                id="reg-nrc"
                label="Owner NRC"
                hint="Format 245711/63/1."
                error={show('nrc') ? nrcError(rNrc) : ''}
              >
                <input
                  id="reg-nrc"
                  className={`${authInput} tabular-nums${show('nrc') && !nrcOk ? authInputBad : ''}`}
                  value={rNrc}
                  inputMode="numeric"
                  onChange={(e) => setRNrc(formatNrc(e.target.value))}
                  onBlur={() => setTouched((t) => ({ ...t, nrc: true }))}
                  placeholder="e.g. 245711/63/1"
                />
              </AuthField>

              <div className="rounded-input border border-line bg-surface px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] font-semibold text-ink-2">
                    Platform Terms{terms ? ` · v${terms.version}` : ''}
                  </span>
                  {terms ? (
                    <AuthLink onClick={() => window.open(pdfUrl, '_blank', 'noopener')}>
                      View
                    </AuthLink>
                  ) : (
                    <AuthLink onClick={() => setTermsRetry((n) => n + 1)}>Reload</AuthLink>
                  )}
                </div>
                <label className="mt-2 flex cursor-pointer items-start gap-2 text-[11.5px] leading-[1.5] text-ink-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-3.5 w-3.5 accent-[#2E63E6]"
                    checked={rAgreed}
                    onChange={(e) => {
                      setRAgreed(e.target.checked);
                      setTouched((t) => ({ ...t, agreed: true }));
                    }}
                  />
                  <span>
                    I accept the terms. Kumvwa provides software only and is not liable for lending
                    decisions.
                  </span>
                </label>
              </div>
            </div>
          )}

          <div className="mt-3">
            <AuthButton
              label={step < 3 ? 'Continue' : 'Submit for review'}
              busy={busy}
              busyLabel={step < 3 ? 'Please wait…' : 'Submitting…'}
              disabled={busy}
            />
          </div>
        </form>
      </div>
    </AuthPlainLayout>
  );
}
