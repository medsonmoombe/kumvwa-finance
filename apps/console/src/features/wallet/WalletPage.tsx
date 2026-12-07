import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiArrowDownLeft, FiArrowUpRight, FiLock, FiRefreshCw } from 'react-icons/fi';

import {
  Card,
  CardHead,
  ErrorBox,
  PageHead,
  Spinner,
  inputCls,
  labelCls,
} from '../../components/ui';
import { api, apiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { date, money } from '../../lib/format';

interface Wallet {
  currency: string;
  balanceMinor: string;
  balance: string;
  heldMinor: string;
  held: string;
  availableMinor: string;
  available: string;
  canLend: boolean;
  settlementPhone: string | null;
  settlementVerified: boolean;
  limits: {
    topUpMin: string;
    topUpMax: string;
    topUpDaily: string;
    withdrawMin: string;
    withdrawMax: string;
    withdrawDaily: string;
  };
  asOf: string;
}

interface Entry {
  id: string;
  type: string;
  direction: 'credit' | 'debit';
  amountMinor: string;
  amount: string;
  balanceAfterMinor: string;
  balanceAfter: string;
  reference: string | null;
  createdAt: string;
}

const TYPE_LABEL: Record<string, string> = {
  topup: 'Wallet top-up',
  wallet_withdrawal: 'Withdrawal',
  loan_disbursement: 'Loan payout',
  rail_fee: 'Third-party fee',
  refund: 'Refund',
  adjustment: 'Adjustment',
};

/**
 * Kwacha exactly as the API accepts it: no grouping, no minus, at most two
 * decimals. Anything else is refused here rather than silently coerced — this
 * is money, and `Number('1,2')` is not an amount.
 */
function parseKwacha(raw: string): number | null {
  const v = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A fresh idempotency key: a retried click must not charge twice. */
function idempotencyKey(): string {
  return crypto.randomUUID();
}

export function WalletPage() {
  const { user } = useAuth();
  const isOwner = user?.role === 'tenant_owner';

  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [topUpAmount, setTopUpAmount] = useState('');
  const [topUpBusy, setTopUpBusy] = useState(false);
  const [topUpError, setTopUpError] = useState('');

  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [withdrawError, setWithdrawError] = useState('');
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(() => {
    let cancelled = false;
    setError('');
    Promise.all([
      api.get<Wallet>('/wallet').then((r) => r.data),
      api
        .get<{ items: Entry[] }>('/wallet/entries', { params: { limit: 50 } })
        .then((r) => r.data.items),
    ])
      .then(([w, e]) => {
        if (cancelled) return;
        setWallet(w);
        setEntries(e);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(apiError(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => load(), [load]);

  async function topUp() {
    const amount = parseKwacha(topUpAmount);
    setTopUpError('');
    setNotice('');
    if (amount === null) {
      setTopUpError('Enter an amount in kwacha, e.g. 500 or 500.00.');
      return;
    }
    if (wallet) {
      const min = Number(wallet.limits.topUpMin);
      const max = Number(wallet.limits.topUpMax);
      if (amount < min || amount > max) {
        setTopUpError(
          `Top-ups must be between K ${wallet.limits.topUpMin} and K ${wallet.limits.topUpMax}.`,
        );
        return;
      }
    }
    setTopUpBusy(true);
    try {
      const res = await api.post<{ reference: string; status: string }>(
        '/wallet/topups',
        { amount },
        { headers: { 'Idempotency-Key': idempotencyKey() } },
      );
      setTopUpAmount('');
      setNotice(
        res.data.status === 'succeeded'
          ? `Top-up ${res.data.reference} settled.`
          : `Top-up ${res.data.reference} started. Approve the prompt on your phone; the balance updates once the payment settles.`,
      );
      load();
    } catch (e) {
      setTopUpError(apiError(e));
    } finally {
      setTopUpBusy(false);
    }
  }

  async function withdraw() {
    const amount = parseKwacha(withdrawAmount);
    setWithdrawError('');
    setNotice('');
    if (amount === null) {
      setWithdrawError('Enter an amount in kwacha, e.g. 500 or 500.00.');
      return;
    }
    if (wallet && amount > Number(wallet.availableMinor) / 100) {
      setWithdrawError('You do not have enough available balance to withdraw that.');
      return;
    }
    setWithdrawBusy(true);
    setConfirming(false);
    try {
      const res = await api.post<{ reference: string }>(
        '/wallet/withdrawals',
        { amount },
        { headers: { 'Idempotency-Key': idempotencyKey() } },
      );
      setWithdrawAmount('');
      setNotice(`Withdrawal ${res.data.reference} submitted to your registered number.`);
      load();
    } catch (e) {
      setWithdrawError(apiError(e));
    } finally {
      setWithdrawBusy(false);
    }
  }

  if (error) return <ErrorBox message={error} />;

  return (
    <div>
      <PageHead
        title="Wallet"
        sub="Your lending float. Payouts to borrowers are paid from here, nothing moves on the platform's money."
        action={
          <button
            type="button"
            onClick={() => load()}
            className="inline-flex items-center gap-1.5 rounded-[3px] border border-line bg-white px-3 py-1.5 text-[11.5px] font-semibold text-ink-2 hover:bg-surface"
          >
            <FiRefreshCw size={12} /> Refresh
          </button>
        }
      />

      {notice && (
        <div className="mb-3 rounded-[3px] border border-accent-200 bg-accent-50 px-3 py-2 text-[11.5px] text-accent-700">
          {notice}
        </div>
      )}

      {!wallet ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[1.15fr_1fr]">
            {/* balance */}
            <Card>
              <CardHead
                title="Balance"
                right={<span className="text-[9.5px] text-ink-muted">only you can see this</span>}
              />
              <div className="px-4 py-3">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[11px] font-bold text-ink-muted">ZMW</span>
                  <b className="font-display text-[28px] tabular-nums leading-none text-ink">
                    {money(wallet.availableMinor)}
                  </b>
                </div>
                <p className="mt-1 text-[10px] text-ink-muted">
                  Available to lend. This is the figure every payout is checked against.
                </p>

                <div className="mt-3 space-y-1.5 border-t border-line-2 pt-2.5">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="text-ink-muted">Total balance</span>
                    <b className="tabular-nums">{money(wallet.balanceMinor)}</b>
                  </div>
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="text-ink-muted">Reserved for payouts in flight</span>
                    <b className="tabular-nums">{money(wallet.heldMinor)}</b>
                  </div>
                </div>

                <div className="mt-3 flex items-start gap-2 rounded-[3px] bg-surface px-2.5 py-2 text-[10px] leading-relaxed text-ink-muted">
                  <FiLock size={12} className="mt-px shrink-0" />
                  <span>
                    {wallet.canLend
                      ? 'Your clients’ loans can be approved and released while this balance covers them.'
                      : 'No available balance, so loans cannot be processed right now. Fund the wallet to resume.'}
                  </span>
                </div>
              </div>
            </Card>

            {/* top up */}
            <Card>
              <CardHead title="Fund wallet" />
              <div className="px-4 py-3">
                <label className={labelCls} htmlFor="topup-amount">
                  Amount (K)
                </label>
                <div className="flex gap-2">
                  <input
                    id="topup-amount"
                    className={inputCls}
                    inputMode="decimal"
                    placeholder={`${wallet.limits.topUpMin}, ${wallet.limits.topUpMax}`}
                    value={topUpAmount}
                    onChange={(e) => setTopUpAmount(e.target.value)}
                    disabled={topUpBusy}
                  />
                  <button
                    type="button"
                    onClick={topUp}
                    disabled={topUpBusy || topUpAmount.trim() === ''}
                    className="shrink-0 rounded-[3px] bg-brand-600 px-3.5 py-2 text-[12px] font-bold text-white disabled:opacity-50"
                  >
                    {topUpBusy ? 'Starting…' : 'Top up'}
                  </button>
                </div>
                {topUpError && (
                  <p className="mt-1.5 text-[10.5px] font-semibold text-danger-500">{topUpError}</p>
                )}
                <p className="mt-2 text-[9.5px] leading-relaxed text-ink-muted">
                  A mobile-money prompt is sent to the number registered on your own account. Money
                  can only come from that number. Daily limit K{wallet.limits.topUpDaily}.
                  Third-party payment processing fees are deducted at cost, Kumvwa takes nothing.
                </p>
              </div>
            </Card>
          </div>

          {/* withdraw */}
          <div className="mt-3">
            <Card>
              <CardHead
                title="Withdraw"
                right={
                  <span className="inline-flex items-center gap-1 text-[9.5px] text-ink-muted">
                    <FiLock size={10} /> owner only
                  </span>
                }
              />
              <div className="px-4 py-3">
                {!isOwner ? (
                  <p className="text-[11.5px] text-ink-muted">
                    Only the business owner can withdraw. Staff can fund the wallet but not take
                    money out of it.
                  </p>
                ) : (
                  <>
                    <p className="mb-2 text-[11.5px] text-ink-2">
                      Paid out to{' '}
                      <b className="tabular-nums">
                        {wallet.settlementPhone ?? 'the number registered on your owner account'}
                      </b>
                      . The destination cannot be changed from this page or supplied in a request.
                    </p>
                    {Number(wallet.availableMinor) <= 0 && (
                      <p className="mb-2 rounded-[3px] bg-surface px-2.5 py-2 text-[10.5px] text-ink-muted">
                        There is no available balance to withdraw. Fund the wallet, or wait for a
                        payout in flight to settle.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <input
                        className={inputCls + ' max-w-[220px]'}
                        inputMode="decimal"
                        placeholder={`${wallet.limits.withdrawMin}, ${wallet.limits.withdrawMax}`}
                        value={withdrawAmount}
                        onChange={(e) => {
                          setWithdrawAmount(e.target.value);
                          setConfirming(false);
                        }}
                        disabled={withdrawBusy || Number(wallet.availableMinor) <= 0}
                      />
                      {!confirming ? (
                        <button
                          type="button"
                          onClick={() => setConfirming(true)}
                          disabled={
                            withdrawBusy ||
                            withdrawAmount.trim() === '' ||
                            Number(wallet.availableMinor) <= 0
                          }
                          className="rounded-[3px] border-[1.5px] border-danger-500 px-3.5 py-2 text-[12px] font-bold text-danger-500 disabled:opacity-50"
                        >
                          Withdraw…
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={withdraw}
                            disabled={withdrawBusy}
                            className="rounded-[3px] bg-danger-500 px-3.5 py-2 text-[12px] font-bold text-white disabled:opacity-50"
                          >
                            {withdrawBusy ? 'Sending…' : 'Confirm withdrawal'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirming(false)}
                            className="rounded-[3px] border border-line px-3 py-2 text-[12px] font-semibold text-ink-2"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                    </div>
                    {confirming && (
                      <p className="mt-2 text-[10.5px] font-semibold text-danger-500">
                        A payout cannot be recalled. Check the amount before confirming.
                      </p>
                    )}
                    {withdrawError && (
                      <p className="mt-1.5 text-[10.5px] font-semibold text-danger-500">
                        {withdrawError}
                      </p>
                    )}
                    <p className="mt-2 text-[9.5px] leading-relaxed text-ink-muted">
                      Daily limit K{wallet.limits.withdrawDaily}. Reserved funds for payouts in
                      flight cannot be withdrawn.
                    </p>
                  </>
                )}
              </div>
            </Card>
          </div>

          {/* statement */}
          <div className="mt-3">
            <Card>
              <CardHead title="Statement" />
              {!entries ? (
                <div className="flex justify-center py-8">
                  <Spinner />
                </div>
              ) : entries.length === 0 ? (
                <p className="px-4 py-6 text-center text-[11.5px] text-ink-muted">
                  No movements yet. Fund the wallet to get started.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11.5px]">
                    <thead>
                      <tr className="border-b border-line-2 text-left text-[9.5px] uppercase tracking-wide text-ink-muted">
                        <th className="px-4 py-2 font-bold">Date</th>
                        <th className="px-4 py-2 font-bold">Movement</th>
                        <th className="px-4 py-2 font-bold">Reference</th>
                        <th className="px-4 py-2 text-right font-bold">Amount</th>
                        <th className="px-4 py-2 text-right font-bold">Balance after</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entries.map((e) => (
                        <tr key={e.id} className="border-b border-line-2 last:border-none">
                          <td className="whitespace-nowrap px-4 py-2 text-ink-muted">
                            {date(e.createdAt)}
                          </td>
                          <td className="px-4 py-2">
                            <span className="inline-flex items-center gap-1.5">
                              {e.direction === 'credit' ? (
                                <FiArrowDownLeft size={11} className="text-accent-700" />
                              ) : (
                                <FiArrowUpRight size={11} className="text-danger-500" />
                              )}
                              {TYPE_LABEL[e.type] ?? e.type}
                            </span>
                          </td>
                          <td className="px-4 py-2 font-mono text-[10px] text-ink-muted">
                            {e.reference ?? 'Not set'}
                          </td>
                          <td
                            className={`px-4 py-2 text-right font-bold tabular-nums ${
                              e.direction === 'credit' ? 'text-accent-700' : 'text-ink'
                            }`}
                          >
                            {e.direction === 'credit' ? '+' : '−'}
                            {money(e.amountMinor)}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums text-ink-muted">
                            {money(e.balanceAfterMinor)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>

          <p className="mt-3 text-[10px] leading-relaxed text-ink-muted">
            Every movement above is written to the lending trail and to the audit log. Need the full
            picture?{' '}
            <Link to="/trail" className="font-bold text-brand-600">
              Open the audit trail →
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
