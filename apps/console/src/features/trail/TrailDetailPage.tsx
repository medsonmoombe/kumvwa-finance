import { useEffect, useState } from 'react';
import { FiShield } from 'react-icons/fi';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Badge, ErrorBox } from '../../components/ui';
import { DetailPageSkeleton, PageActionBar, StatBand } from '../../components/kit';
import { api } from '../../lib/api';
import { date, money } from '../../lib/format';
import type { TrailEvent } from './TrailPage';

interface StreamResponse {
  stream: { type: string; id: string };
  items: TrailEvent[];
  ok: boolean;
  brokenAt: number | null;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start gap-3 border-b border-line-2 py-2.5 last:border-none">
      <span className="w-[130px] shrink-0 text-[11px] font-semibold text-ink-muted">{label}</span>
      <span className="min-w-0 break-all text-[12px] font-medium text-ink">{value || 'N/A'}</span>
    </div>
  );
}

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <p className="text-[11.5px] text-ink-muted">Nothing recorded.</p>;
  }
  return (
    <pre className="overflow-x-auto rounded-[3px] bg-[#F5F6F8] p-3 text-[10.5px] leading-relaxed text-ink-2">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function TrailDetail({ base, backTo }: { base: string; backTo: string }) {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const [event, setEvent] = useState<TrailEvent | null>(null);
  const [history, setHistory] = useState<StreamResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    api
      .get<TrailEvent>(`${base}/${id}`)
      .then((r) => setEvent(r.data))
      .catch(() => setError('Could not load this trail entry'));
  }, [base, id]);

  // The stream is only known once the entry is loaded: one business object's
  // whole history, verified end to end.
  useEffect(() => {
    if (!event) return;
    api
      .get<StreamResponse>(
        `${base}/streams/${encodeURIComponent(event.streamType)}/${encodeURIComponent(event.streamId)}`,
      )
      .then((r) => setHistory(r.data))
      .catch(() => setHistory(null));
  }, [base, event]);

  if (error) return <ErrorBox message={error} />;
  if (!event) return <DetailPageSkeleton cols={4} fields={5} />;

  return (
    <div>
      <Link
        to={backTo}
        className="mb-3 inline-block text-[12px] font-semibold text-ink-muted hover:text-ink"
      >
        Back to audit trail
      </Link>

      <PageActionBar
        title={event.action.replaceAll('.', ' ')}
        sub={`${event.streamType} · ${event.streamId} · entry ${event.seq} · ${date(event.occurredAt)}`}
        actions={
          <Badge color={event.amountMinor ? 'yellow' : 'green'} dot>
            {event.amountMinor ? 'money' : 'activity'}
          </Badge>
        }
      />

      <StatBand
        cols={4}
        items={[
          { label: 'Who', value: event.actorName ?? event.actorType },
          { label: 'Role', value: (event.actorRole ?? event.actorType).replaceAll('_', ' ') },
          { label: 'Amount', value: event.amountMinor ? money(event.amountMinor) : 'N/A' },
          { label: 'Lender', value: event.tenantName ?? 'Platform' },
        ]}
      />

      <div className="grid grid-cols-1 items-start gap-3.5 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3.5">
          <div className="overflow-hidden rounded-card border border-line bg-white shadow-c1">
            <div className="band">
              <span className="t">Entry</span>
            </div>
            <div className="px-4 py-1">
              <Row label="Action" value={event.action} />
              <Row
                label="Stream"
                value={`${event.streamType} ${event.streamId} (seq ${event.seq})`}
              />
              <Row label="Reason" value={event.reason ?? 'N/A'} />
              <Row label="Actor" value={`${event.actorName ?? 'unknown'} (${event.actorType})`} />
              <Row label="Actor id" value={event.actorId ?? 'N/A'} />
              <Row label="Recorded" value={date(event.occurredAt)} />
              <Row label="IP address" value={event.ip ?? 'N/A'} />
            </div>
          </div>

          <div className="overflow-hidden rounded-card border border-line bg-white shadow-c1">
            <div className="band">
              <span className="t">Before and after</span>
              <span className="ml-auto text-[9.5px] text-ink-muted">what changed</span>
            </div>
            <div className="grid grid-cols-1 gap-3 p-3.5 md:grid-cols-2">
              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                  Before
                </p>
                <Json value={event.before} />
              </div>
              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                  After
                </p>
                <Json value={event.after} />
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-card border border-line bg-white shadow-c1">
            <div className="band">
              <span className="t">References</span>
            </div>
            <div className="p-3.5">
              <Json value={event.refs} />
            </div>
          </div>
        </div>

        <div className="space-y-3.5">
          <div className="overflow-hidden rounded-card border border-line bg-white shadow-c1">
            <div className="band">
              <span className="t">Integrity</span>
              <span className="ml-auto">
                {history ? (
                  <Badge color={history.ok ? 'green' : 'red'} dot>
                    {history.ok ? 'chain verified' : `broken at ${history.brokenAt}`}
                  </Badge>
                ) : null}
              </span>
            </div>
            <div className="px-4 py-1">
              <Row label="Hash" value={event.hash} />
              <Row label="Previous hash" value={event.prevHash} />
              <Row label="Stream entries" value={history ? String(history.items.length) : 'N/A'} />
            </div>
          </div>

          <div className="overflow-hidden rounded-card border border-line bg-white shadow-c1">
            <div className="band">
              <span className="t">Stream history</span>
              <span className="ml-auto text-[9.5px] text-ink-muted">oldest first</span>
            </div>
            <div className="max-h-[420px] overflow-y-auto">
              {!history ? (
                <p className="p-3.5 text-[11.5px] text-ink-muted">Loading history…</p>
              ) : (
                history.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => nav(`${backTo}/${item.id}`)}
                    className={`block w-full border-b border-line-2 px-3.5 py-2.5 text-left last:border-none hover:bg-[#F7F9FC] ${
                      item.id === event.id ? 'bg-[#F2F6FF]' : ''
                    }`}
                  >
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                      <FiShield size={11} className="text-ink-muted" />
                      {item.seq}. {item.action.replaceAll('.', ' ')}
                    </span>
                    <span className="mt-0.5 block text-[10px] text-ink-muted">
                      {date(item.occurredAt)} · {item.actorName ?? item.actorType}
                      {item.amountMinor ? ` · ${money(item.amountMinor)}` : ''}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TrailDetailPage() {
  return <TrailDetail base="/audit-trail" backTo="/trail" />;
}

export function AdminTrailDetailPage() {
  return <TrailDetail base="/admin/audit-trail" backTo="/admin/trail" />;
}
