import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiAlertCircle, FiArrowDownLeft, FiArrowUpRight } from 'react-icons/fi';

import { api, apiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { money } from '../../lib/format';

interface PlatformBalance {
  scope: 'platform';
  currency: string;
  balanceMinor: string;
  collectedMinor: string;
  paidOutMinor?: string;
  refundedMinor?: string;
  tenantFloatMinor?: string;
  provider?: {
    name: string;
    currency: string;
    availableMinor: string | null;
    available: string | null;
    unavailable?: boolean;
  } | null;
  asOf: string;
}

/** The lender wallet, from `GET /wallet`. */
interface WalletBalance {
  currency: string;
  balanceMinor: string;
  heldMinor: string;
  availableMinor: string;
  canLend: boolean;
  asOf: string;
}

function Row({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: string;
  tone?: 'in' | 'out';
  hint?: string;
}) {
  return (
    <div className="border-b border-line-2 py-1.5 last:border-none">
      <div className="flex items-center justify-between text-[11.5px]">
        <span className="flex items-center gap-1.5 text-ink-muted">
          {tone === 'in' && <FiArrowDownLeft size={11} className="text-accent-700" />}
          {tone === 'out' && <FiArrowUpRight size={11} className="text-danger-500" />}
          {label}
        </span>
        <b className={`tabular-nums ${tone === 'in' ? 'text-accent-700' : 'text-ink'}`}>{value}</b>
      </div>
      {hint && <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-muted">{hint}</p>}
    </div>
  );
}

/**
 * The signed-in caller's own balance.
 *
 * A lender's spendable figure is the WALLET (`/wallet`), not the settled
 * repayments-minus-payouts total: only the wallet is what a payout is checked
 * against, so showing anything else here would contradict the refusal a lender
 * gets on approval. A platform admin has no wallet and keeps the platform view.
 */
export function BalancePanel({ className = '' }: { className?: string }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'platform_admin';

  const [platform, setPlatform] = useState<PlatformBalance | null>(null);
  const [wallet, setWallet] = useState<WalletBalance | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setError('');

    if (isAdmin) {
      api
        .get<PlatformBalance>('/payments/balance')
        .then((res) => {
          if (!cancelled) setPlatform(res.data);
        })
        .catch((err) => {
          if (!cancelled) setError(apiError(err));
        });
    } else {
      api
        .get<WalletBalance>('/wallet')
        .then((res) => {
          if (!cancelled) setWallet(res.data);
        })
        .catch((err) => {
          if (!cancelled) setError(apiError(err));
        });
    }

    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const loading = isAdmin ? !platform : !wallet;

  return (
    <div
      className={`overflow-hidden rounded-card border border-line bg-white shadow-c1 ${className}`}
    >
      <div className="band">
        <span className="t">{isAdmin ? 'Platform balance' : 'Your wallet'}</span>
        <span className="ml-auto text-[9.5px] text-ink-muted">only you can see this</span>
      </div>

      <div className="px-3.5 pb-3 pt-3">
        {error ? (
          <p className="flex items-center gap-2 py-2 text-[11.5px] text-danger-500">
            <FiAlertCircle size={13} /> {error}
          </p>
        ) : loading ? (
          <div className="space-y-2 py-1">
            <div className="h-7 w-32 animate-pulse rounded bg-[#E9ECF1]" />
            <div className="h-3 w-full animate-pulse rounded bg-[#E9ECF1]" />
            <div className="h-3 w-3/4 animate-pulse rounded bg-[#E9ECF1]" />
          </div>
        ) : isAdmin && platform ? (
          <>
            <div className="flex items-baseline gap-1">
              <span className="text-[11px] font-bold text-ink-muted">{platform.currency}</span>
              <b className="font-display text-[24px] tabular-nums leading-none text-ink">
                {money(platform.balanceMinor)}
              </b>
            </div>

            <div className="mt-2.5">
              <Row
                label="Collected"
                value={money(platform.collectedMinor)}
                tone="in"
                hint="Subscription and platform fees actually banked."
              />
              <Row label="Refunded" value={money(platform.refundedMinor ?? '0')} tone="out" />
              <Row
                label="Held for lenders"
                value={money(platform.tenantFloatMinor ?? '0')}
                hint="Borrower repayments not yet paid out, a liability, not revenue."
              />
              {platform.provider && (
                <Row
                  label={`${platform.provider.name === 'lipila' ? 'Lipila' : platform.provider.name} float`}
                  value={
                    platform.provider.availableMinor
                      ? money(platform.provider.availableMinor)
                      : 'unavailable'
                  }
                  hint={
                    platform.provider.availableMinor
                      ? 'Money currently sitting at the payment rail.'
                      : 'The rail did not return a readable balance.'
                  }
                />
              )}
            </div>
          </>
        ) : wallet ? (
          <>
            <div className="flex items-baseline gap-1">
              <span className="text-[11px] font-bold text-ink-muted">{wallet.currency}</span>
              <b className="font-display text-[24px] tabular-nums leading-none text-ink">
                {money(wallet.availableMinor)}
              </b>
            </div>
            <p className="mt-0.5 text-[9.5px] text-ink-muted">available to lend</p>

            <div className="mt-2.5">
              <Row label="Total balance" value={money(wallet.balanceMinor)} tone="in" />
              <Row
                label="Reserved for payouts"
                value={money(wallet.heldMinor)}
                tone="out"
                hint="Money already committed to a payout that has not settled yet."
              />
            </div>

            <p className="mt-2 text-[9.5px] leading-relaxed text-ink-muted">
              {wallet.canLend
                ? 'Payouts are paid from this wallet, never from platform funds.'
                : 'No available balance: loans cannot be processed until you fund the wallet.'}
            </p>
            <Link to="/wallet" className="mt-2 inline-block text-[10.5px] font-bold text-brand-600">
              {wallet.canLend ? 'Manage wallet →' : 'Fund your wallet →'}
            </Link>
          </>
        ) : null}
      </div>
    </div>
  );
}
