import { useNavigate } from 'react-router-dom';
import { FiAlertTriangle } from 'react-icons/fi';

import { ProgressBar } from '../../components/ui';
import { KitButton } from '../../components/kit';
import type { CapacityState } from './useLenderCapacity';

/**
 * The "you're out of clients" banner, shown on the pages where a lender adds
 * clients.
 *
 * The point is to explain *before* the user hits the wall: an invite that fails
 * with 402 looks like a bug, whereas "pay K100 for unlimited clients this
 * month" is a decision. The 402 remains the actual enforcement, this only
 * tells the user what's coming and how to resolve it.
 *
 * The trial is three clients, once. When it is spent the only way forward is
 * the monthly pass, so the banner graduates from a quiet line to a firm prompt
 * with the price. While a pass is live there is nothing to warn about.
 */
export function CapacityBanner({ state }: { state: CapacityState }) {
  const nav = useNavigate();

  if (state.kind !== 'ready') return null;
  const { capacity: c } = state.cap;

  // A suspended account is a support matter, not a purchase — the buy button
  // would fail and point the user at the wrong fix.
  if (c.blocked) {
    return (
      <div className="mb-3 flex items-start gap-2.5 rounded-card border border-[#F3D3D3] bg-[#FDF4F4] px-3.5 py-3">
        <FiAlertTriangle size={14} className="mt-0.5 shrink-0 text-danger-600" />
        <div>
          <b className="block text-[12px] text-danger-700">Lending is paused on this account</b>
          <span className="text-[11.5px] text-ink-2">
            You cannot add new clients until Kumvwa restores your subscription.
          </span>
        </div>
      </div>
    );
  }

  // A live pass means unlimited invites — no wall to warn about.
  if (c.passActive) return null;

  const atLimit = !c.canAddClient;
  if (c.canAddClient && c.freeRemaining > 1) return null;

  return (
    <div
      className={`mb-3 flex flex-wrap items-center justify-between gap-3 rounded-card border px-3.5 py-3 ${
        atLimit ? 'border-[#F0D9B5] bg-[#FDF8F0]' : 'border-[#E7EAF1] bg-[#F5F6F8]'
      }`}
    >
      <div className="min-w-[220px] flex-1">
        <b className="block text-[12px]">
          {atLimit
            ? `You've used your ${c.trialClients} free clients`
            : `Last free client: ${c.used} of ${c.trialClients} used`}
        </b>
        <div className="mt-1.5 max-w-[280px]">
          <ProgressBar
            pct={
              c.trialClients === 0
                ? 100
                : Math.min(100, Math.round((c.used / c.trialClients) * 100))
            }
            danger={atLimit}
          />
        </div>
        <span className="mt-1.5 block text-[11.5px] text-ink-muted">
          {atLimit ? (
            <>
              Pay <b>{c.unitPrice}</b> to invite unlimited clients for a month. Your current clients
              stay either way.
            </>
          ) : (
            <>
              Your next client uses your last free slot. After that, a <b>{c.unitPrice} pass</b>{' '}
              covers unlimited clients for a month.
            </>
          )}
        </span>
      </div>
      <KitButton tone={atLimit ? 'create' : 'neutral'} onClick={() => nav('/settings?tab=billing')}>
        {atLimit ? `Unlock unlimited: ${c.unitPrice}` : 'Manage billing'}
      </KitButton>
    </div>
  );
}
