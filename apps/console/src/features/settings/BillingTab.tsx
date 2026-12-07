import { useCallback, useEffect, useState } from 'react';
import { FiDownload } from 'react-icons/fi';

import { Drawer, Field, KitButton, Pill, StatBand } from '../../components/kit';
import { inputCls, ProgressBar } from '../../components/ui';
import { api, apiError, downloadFile } from '../../lib/api';
import { date, money } from '../../lib/format';

interface BillingMe {
  plan: {
    key: string;
    name: string;
    /** Free clients, once — the trial floor. */
    trialClients: number;
    passPriceMinor: string;
    passPrice: string;
    interval: string;
  };
  status: string;
  passExpiresAt: string | null;
  promoNote: string | null;
  capacity: {
    trialClients: number;
    used: number;
    freeRemaining: number;
    canAddClient: boolean;
    atLimit: boolean;
    blocked: boolean;
    passActive: boolean;
    passExpiresAt: string | null;
    unitPriceMinor: string;
    unitPrice: string;
  };
}

interface PlatformInvoice {
  id: string;
  number: string;
  periodStart: string;
  total: string;
  status: string;
  dueAt: string;
}

interface PassPurchase {
  id: string;
  amountMinor: string;
  amount: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  createdAt: string;
}

/** A payment intent as the API reports it. */
interface Intent {
  id: string;
  reference: string;
  status: string;
  amount: string;
  amountMinor: string;
  method: 'mobile_money' | 'card';
  provider: string;
  payerPhone: string | null;
  failureReason: string | null;
}

const RAILS = [
  { id: 'mtn_momo', label: 'MTN MoMo', method: 'mobile_money' as const },
  { id: 'airtel_money', label: 'Airtel Money', method: 'mobile_money' as const },
  { id: 'zamtel_kwacha', label: 'Zamtel Kwacha', method: 'mobile_money' as const },
  { id: 'card_psp', label: 'Card', method: 'card' as const },
];

const PROVIDER_LABEL: Record<string, string> = {
  mtn_momo: 'MTN MoMo',
  airtel_money: 'Airtel Money',
  zamtel_kwacha: 'Zamtel Kwacha',
  card_psp: 'Card',
  sandbox: 'Test rail',
};

type Step = 'form' | 'paying' | 'done';

/**
 * Lender billing: the 3 free clients, how many are on the book, and the monthly
 * client pass. The pass is one flat K100 for a month of UNLIMITED clients,
 * bought through a `client_slots` payment intent (the intent name predates the
 * rule) — the API prices it and charges the lender's own number over the rail
 * they pick. The console never marks a pass paid; it only reflects what the
 * payments engine confirms.
 */
export function BillingTab({
  onFlash,
  onError,
}: {
  onFlash: (m: string) => void;
  onError: (m: string) => void;
}) {
  const [me, setMe] = useState<BillingMe | null>(null);
  const [purchases, setPurchases] = useState<PassPurchase[]>([]);
  const [invoices, setInvoices] = useState<PlatformInvoice[]>([]);
  const [payingInvoice, setPayingInvoice] = useState('');
  const [checkout, setCheckout] = useState(false);

  /**
   * A failed download must reach the user: the API answers with a JSON error,
   * and an unhandled promise used to swallow it mid-click.
   */
  const downloadDoc = (path: string, filename: string) =>
    void downloadFile(path, filename).catch((e) => onError(apiError(e)));

  const load = useCallback(() => {
    api
      .get<BillingMe>('/billing/me')
      .then((r) => setMe(r.data))
      .catch((e) => onError(apiError(e)));
    api
      .get<{ items: PassPurchase[] }>('/billing/pass')
      .then((r) => setPurchases(r.data.items))
      .catch(() => undefined);
    api
      .get<{ items: PlatformInvoice[] }>('/billing/invoices')
      .then((r) => setInvoices(r.data.items))
      .catch(() => undefined);
  }, [onError]);

  /** Paying an invoice raises an `invoice` intent; the API owns the amount. */
  async function payInvoice(invoice: PlatformInvoice) {
    setPayingInvoice(invoice.id);
    try {
      await api.post(
        '/payments/intents',
        { purpose: 'invoice', metadata: { invoiceId: invoice.id } },
        { headers: { 'Idempotency-Key': `invoice-${invoice.id}` } },
      );
      onFlash(`Payment started for ${invoice.number}. It settles as soon as the rail confirms.`);
      load();
    } catch (e) {
      onError(apiError(e));
    } finally {
      setPayingInvoice('');
    }
  }

  useEffect(() => {
    load();
  }, [load]);

  if (!me) {
    return <p className="py-6 text-[12px] text-ink-muted">Loading billing…</p>;
  }

  const passPrice = me.capacity.unitPrice;
  const passActive = me.capacity.passActive;
  const pct =
    me.capacity.trialClients === 0
      ? 100
      : Math.min(100, Math.round((me.capacity.used / me.capacity.trialClients) * 100));

  return (
    <div>
      <StatBand
        cols={4}
        items={[
          { label: 'Plan', value: me.plan.name },
          { label: 'Free clients', value: String(me.plan.trialClients) },
          { label: 'Clients used', value: String(me.capacity.used) },
          {
            label: 'Monthly pass',
            value: passActive ? 'Active' : `${passPrice}/mo`,
          },
        ]}
      />

      {invoices.length > 0 && (
        <div className="mb-4 overflow-hidden rounded-card border border-line bg-white">
          <div className="band">
            <span className="t">Platform invoices</span>
            <span className="ml-auto text-[10.5px] text-ink-muted">Plan fee, billed monthly</span>
          </div>
          <div className="divide-y divide-line-2">
            {invoices.map((inv) => {
              const unpaid = inv.status === 'open' || inv.status === 'past_due';
              return (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[12px]"
                >
                  <div className="min-w-0 flex-1">
                    <b className="block">{inv.number}</b>
                    <span className="text-[10.5px] text-ink-muted">Due {date(inv.dueAt)}</span>
                  </div>
                  <b className="tabular-nums">{inv.total}</b>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                      inv.status === 'paid'
                        ? 'bg-accent-50 text-accent-700'
                        : inv.status === 'void'
                          ? 'bg-gray-100 text-ink-muted'
                          : 'bg-warn-50 text-warn-500'
                    }`}
                  >
                    {inv.status.replace('_', ' ')}
                  </span>
                  {unpaid && (
                    <Pill disabled={payingInvoice === inv.id} onClick={() => void payInvoice(inv)}>
                      {payingInvoice === inv.id ? 'Starting…' : 'Pay'}
                    </Pill>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      downloadDoc(`/documents/invoices/${inv.id}/invoice.pdf`, `${inv.number}.pdf`)
                    }
                    className="rounded-[3px] border border-line px-2.5 py-1 text-[11px] font-semibold text-ink-2 hover:bg-[#F5F6F8]"
                  >
                    <FiDownload size={11} className="mr-1 inline" /> PDF
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="mb-4 overflow-hidden rounded-card border border-line bg-white">
        <div className="band">
          <span className="t">Client capacity</span>
        </div>
        <div className="p-4">
          <div className="mb-2 flex items-center justify-between text-[12px]">
            <b>
              {me.capacity.used} client{me.capacity.used === 1 ? '' : 's'} on your book
            </b>
            <span className="text-ink-muted">
              {passActive
                ? 'Unlimited'
                : `${me.capacity.freeRemaining} of ${me.capacity.trialClients} free left`}
            </span>
          </div>
          <ProgressBar pct={passActive ? 100 : pct} danger={me.capacity.atLimit} />
          {me.capacity.blocked ? (
            <p className="mt-2 text-[11.5px] font-semibold text-danger-600">
              Your account is suspended: contact Kumvwa to resume lending.
            </p>
          ) : passActive ? (
            <p className="mt-2 text-[11.5px] text-ink-muted">
              Invite as many clients as you like until{' '}
              <b>{date(me.capacity.passExpiresAt ?? '')}</b>. Your current clients stay when the
              pass ends: only new invites pause.
            </p>
          ) : me.capacity.atLimit ? (
            <p className="mt-2 text-[11.5px] text-ink-muted">
              You've used your {me.capacity.trialClients} free clients. Pay <b>{passPrice}</b> to
              invite unlimited clients for a month.
            </p>
          ) : (
            <p className="mt-2 text-[11.5px] text-ink-muted">
              Your first {me.capacity.trialClients} clients are free: a one-time trial. After that,{' '}
              {passPrice} buys a month of unlimited clients.
            </p>
          )}
        </div>
      </div>

      <div className="mb-4 overflow-hidden rounded-card border border-line bg-white">
        <div className="band">
          <span className="t">
            {passActive ? 'Extend your monthly pass' : 'Unlock unlimited clients'}
          </span>
        </div>
        <div className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-[220px] flex-1">
              <b className="block text-[13px]">{passPrice} · one month · unlimited clients</b>
              <span className="text-[11.5px] text-ink-muted">
                One flat payment however many clients you invite in the month.
                {passActive ? ' Buying again adds another month to your pass.' : ''}
              </span>
            </div>
            <KitButton onClick={() => setCheckout(true)}>
              {passActive ? `Add a month: ${passPrice}` : `Pay ${passPrice}`}
            </KitButton>
          </div>
          <p className="mt-3 text-[11px] text-ink-muted">
            You pick the rail on the next step: MTN MoMo, Airtel Money, Zamtel Kwacha or card. The
            pass activates the moment the payment confirms and runs for one calendar month.
          </p>
        </div>
      </div>

      <div className="mb-4 overflow-hidden rounded-card border border-line bg-white">
        <div className="band">
          <span className="t">Pass purchases</span>
        </div>
        <div className="p-4">
          {purchases.length === 0 ? (
            <p className="py-5 text-center text-[12px] text-ink-muted">No pass purchases yet.</p>
          ) : (
            purchases.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between border-b border-line-2 py-2 text-[12px] last:border-0"
              >
                <div>
                  <b className="block">Monthly client pass</b>
                  <span className="text-[10.5px] text-ink-muted">
                    bought {date(p.createdAt)} · runs until {date(p.periodEnd)}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={`text-[10.5px] font-semibold ${
                      p.status === 'active' ? 'text-accent-700' : 'text-ink-muted'
                    }`}
                  >
                    {p.status}
                  </span>
                  <b className="tabular-nums">{money(p.amountMinor)}</b>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {me.promoNote && (
        <div className="mb-4 rounded-card border border-[#E7EAF1] bg-[#F5F6F8] px-3.5 py-2.5 text-[12px] text-ink-muted">
          Promotion applied: <b>{me.promoNote}</b>
        </div>
      )}

      <PassCheckoutDrawer
        open={checkout}
        onClose={() => setCheckout(false)}
        me={me}
        onPaid={() => {
          onFlash('Pass active. Invite as many clients as you like for the next month');
          setCheckout(false);
          load();
        }}
      />
    </div>
  );
}

/**
 * The pass purchase itself. Deliberately a multi-step flow, because taking a
 * lender's money is the most sensitive thing this console does:
 *
 *  form   → choose the rail, confirm the amount, enter the paying number
 *  paying → the live state of the charge, driven by the server (never assumed)
 *  done   → the receipt, or a plain-language failure with a retry
 *
 * The status is *polled from the API*, which re-syncs against the provider, so
 * the console can never show "paid" for a charge that did not settle.
 */
function PassCheckoutDrawer({
  open,
  onClose,
  me,
  onPaid,
}: {
  open: boolean;
  onClose: () => void;
  me: BillingMe;
  onPaid: () => void;
}) {
  const [step, setStep] = useState<Step>('form');
  const [rail, setRail] = useState(RAILS[0]!.id);
  const [phone, setPhone] = useState('');
  const [intent, setIntent] = useState<Intent | null>(null);
  const [status, setStatus] = useState<string>('');
  const [outcome, setOutcome] = useState<'paid' | 'failed' | 'pending' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Reset whenever the drawer is reopened.
  useEffect(() => {
    if (open) {
      setStep('form');
      setIntent(null);
      setStatus('');
      setOutcome(null);
      setFailure(null);
      setBusy(false);
    }
  }, [open]);

  const chosen = RAILS.find((r) => r.id === rail) ?? RAILS[0]!;
  const needsPhone = chosen.method === 'mobile_money';
  const price = me.capacity.unitPrice;
  const canPay = !needsPhone || phone.trim().length >= 9;

  async function pay() {
    setBusy(true);
    setFailure(null);
    setStep('paying');
    setStatus('requires_action');
    const key = `pass-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      const res = await api.post<Intent>(
        '/payments/intents',
        {
          // The API prices this as ONE monthly pass; the amount is never sent.
          purpose: 'client_slots',
          provider: chosen.id,
          method: chosen.method,
          ...(needsPhone && phone.trim() ? { phone: phone.trim() } : {}),
        },
        { headers: { 'Idempotency-Key': key } },
      );
      setIntent(res.data);
      setStatus(res.data.status);
      await poll(res.data.id);
    } catch (e) {
      setStep('done');
      setOutcome('failed');
      setFailure(apiError(e));
      setBusy(false);
    }
  }

  /** Poll the intent until it settles; the API re-checks the provider each read. */
  async function poll(id: string) {
    const terminal = new Set([
      'succeeded',
      'failed',
      'cancelled',
      'expired',
      'refunded',
      'partially_refunded',
    ]);
    let last = 'requires_action';
    let reason: string | null = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        const r = await api.get<Intent>(`/payments/intents/${id}`);
        setIntent(r.data);
        setStatus(r.data.status);
        last = r.data.status;
        reason = r.data.failureReason;
      } catch {
        continue; // transient read failure: keep polling
      }
      if (terminal.has(last)) break;
    }
    setBusy(false);
    setStep('done');
    if (last === 'succeeded') {
      setOutcome('paid');
      onPaid();
    } else if (last === 'failed' || last === 'cancelled' || last === 'expired') {
      setOutcome('failed');
      setFailure(reason ?? 'The payment did not go through. No money was taken.');
    } else {
      // Still requires_action/processing after the window: genuinely unknown.
      setOutcome('pending');
    }
  }

  /** Manual re-check for a payment that was still moving when the window closed. */
  async function loadAndRecheck() {
    if (!intent) return;
    setStep('paying');
    setBusy(true);
    setOutcome(null);
    await poll(intent.id);
  }

  async function cancel() {
    if (!intent) return;
    try {
      await api.post(`/payments/intents/${intent.id}/cancel`);
    } catch {
      /* best-effort */
    }
    setStep('done');
    setOutcome('failed');
    setFailure('Payment cancelled. No money was taken.');
    setBusy(false);
  }

  return (
    <Drawer
      open={open}
      onClose={() => !busy && onClose()}
      title="Buy the monthly client pass"
      sub={`K${price} · unlimited clients for one month`}
      width={440}
    >
      <CheckoutSteps step={step} />

      {step === 'form' && (
        <>
          <div className="mb-3 rounded-card border border-line bg-surface p-3.5 text-[12px]">
            <div className="flex justify-between py-1">
              <span className="text-ink-muted">Monthly client pass</span>
              <b className="tabular-nums">K{price}</b>
            </div>
            <div className="flex justify-between border-t border-line-2 pt-2">
              <b>Pay today</b>
              <b className="tabular-nums text-brand-600">K{price}</b>
            </div>
            <p className="mt-1.5 text-[10.5px] text-ink-muted">
              Unlimited clients for one calendar month. Your first {me.capacity.trialClients}{' '}
              clients stay free: the pass covers everything beyond them.
            </p>
          </div>

          <Field label="Payment method" span={1}>
            <div className="grid grid-cols-2 gap-2">
              {RAILS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRail(r.id)}
                  className={`rounded-[3px] border px-3 py-2.5 text-left text-[12px] font-semibold transition-colors ${
                    rail === r.id
                      ? 'border-brand-600 bg-brand-50 text-brand-700'
                      : 'border-line bg-white text-ink-2 hover:border-brand-300'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </Field>

          {needsPhone ? (
            <div className="mt-3">
              <Field label="Mobile money number">
                <input
                  className={inputCls}
                  inputMode="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 097 000 0000"
                />
              </Field>
              <p className="mt-1.5 text-[10.5px] text-ink-muted">
                We push a prompt to this number to approve the charge. Leave it blank to use the
                number on your account.
              </p>
            </div>
          ) : (
            <p className="mt-3 rounded-[3px] border border-line bg-surface px-3 py-2.5 text-[11px] text-ink-muted">
              You will be taken through the card provider's secure page to enter your card details.
              We never see your card number.
            </p>
          )}

          <div className="mt-4 flex gap-2">
            <KitButton onClick={() => void pay()} disabled={!canPay}>
              Pay K{price}
            </KitButton>
            <KitButton tone="neutral" onClick={onClose}>
              Cancel
            </KitButton>
          </div>
        </>
      )}

      {step === 'paying' && (
        <div>
          <StatusRow
            title={
              status === 'requires_action' && chosen.method === 'mobile_money'
                ? 'Approve the prompt on your phone'
                : status === 'requires_action'
                  ? 'Complete the payment'
                  : 'Processing your payment'
            }
            sub={
              status === 'requires_action' && chosen.method === 'mobile_money'
                ? `We sent a ${chosen.label} request to ${intent?.payerPhone ?? (phone || 'your registered number')}. Enter your PIN to approve.`
                : 'Please wait: do not close this window.'
            }
            tone="busy"
          />
          <div className="mt-3 rounded-[3px] border border-line bg-surface px-3.5 py-3 text-[11.5px]">
            <div className="flex justify-between py-1">
              <span className="text-ink-muted">Amount</span>
              <b className="tabular-nums">K{intent?.amount ?? price}</b>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-ink-muted">Rail</span>
              <b>{PROVIDER_LABEL[intent?.provider ?? chosen.id] ?? chosen.label}</b>
            </div>
            {intent && (
              <div className="flex justify-between py-1">
                <span className="text-ink-muted">Reference</span>
                <b className="tabular-nums">{intent.reference}</b>
              </div>
            )}
          </div>
          <div className="mt-4">
            <KitButton tone="neutral" onClick={() => void cancel()} disabled={!intent}>
              Cancel payment
            </KitButton>
          </div>
        </div>
      )}

      {step === 'done' && outcome === 'pending' ? (
        <div>
          <StatusRow
            title="Still confirming"
            sub="The payment has not settled yet. It will be confirmed shortly. You do not need to pay again."
            tone="busy"
          />
          <div className="mt-4 flex gap-2">
            <KitButton onClick={onClose}>Close</KitButton>
            <KitButton tone="neutral" onClick={() => void loadAndRecheck()}>
              Check status
            </KitButton>
          </div>
        </div>
      ) : step === 'done' && failure ? (
        <div>
          <StatusRow title="Payment not completed" sub={failure} tone="bad" />
          <div className="mt-4 flex gap-2">
            <KitButton
              onClick={() => {
                setStep('form');
                setOutcome(null);
                setFailure(null);
                setIntent(null);
              }}
            >
              Try again
            </KitButton>
            <KitButton tone="neutral" onClick={onClose}>
              Close
            </KitButton>
          </div>
        </div>
      ) : step === 'done' ? (
        <div>
          <StatusRow
            title="Payment received"
            sub="Pass active. Invite as many clients as you like for the next month."
            tone="good"
          />
          <div className="mt-3 rounded-[3px] border border-line bg-surface px-3.5 py-3 text-[11.5px]">
            <div className="flex justify-between py-1">
              <span className="text-ink-muted">Amount paid</span>
              <b className="tabular-nums">K{intent?.amount ?? price}</b>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-ink-muted">Reference</span>
              <b className="tabular-nums">{intent?.reference ?? 'N/A'}</b>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-ink-muted">Rail</span>
              <b>{PROVIDER_LABEL[intent?.provider ?? chosen.id] ?? chosen.label}</b>
            </div>
          </div>
          <div className="mt-4">
            <KitButton onClick={onClose}>Done</KitButton>
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}

function CheckoutSteps({ step }: { step: Step }) {
  const steps: Array<{ id: Step; label: string }> = [
    { id: 'form', label: 'Details' },
    { id: 'paying', label: 'Payment' },
    { id: 'done', label: 'Receipt' },
  ];
  const activeIdx = steps.findIndex((s) => s.id === step);
  return (
    <div className="mb-4 flex items-center gap-1.5">
      {steps.map((s, i) => (
        <div key={s.id} className="flex flex-1 items-center gap-1.5">
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
              i <= activeIdx ? 'bg-brand-600 text-white' : 'bg-[#E7EAF1] text-ink-muted'
            }`}
          >
            {i + 1}
          </span>
          <span
            className={`text-[10.5px] font-semibold ${
              i <= activeIdx ? 'text-ink' : 'text-ink-muted'
            }`}
          >
            {s.label}
          </span>
          {i < steps.length - 1 && <span className="h-px flex-1 bg-[#E7EAF1]" />}
        </div>
      ))}
    </div>
  );
}

function StatusRow({
  title,
  sub,
  tone,
}: {
  title: string;
  sub: string;
  tone: 'busy' | 'good' | 'bad';
}) {
  const color =
    tone === 'good' ? 'text-accent-700' : tone === 'bad' ? 'text-danger-600' : 'text-brand-600';
  const dot = tone === 'good' ? 'bg-accent-500' : tone === 'bad' ? 'bg-danger-500' : 'bg-brand-500';
  return (
    <div className="flex items-start gap-3 rounded-card border border-line bg-white p-3.5">
      <span className={`mt-1 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full ${dot}`} />
      <div>
        <b className={`block text-[13px] font-bold ${color}`}>{title}</b>
        <span className="text-[11.5px] text-ink-muted">{sub}</span>
      </div>
    </div>
  );
}
