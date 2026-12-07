import { useCallback, useEffect, useState } from 'react';
import { FiActivity } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';

import { ErrorBox } from '../../components/ui';
import {
  AppTable,
  PageActionBar,
  StatBand,
  StatBandSkeleton,
  type Column,
} from '../../components/kit';
import { api } from '../../lib/api';
import { date, money } from '../../lib/format';

/** One entry of the append-only trail (money and PII events, hash-chained). */
export interface TrailEvent {
  id: string;
  tenantId: string | null;
  tenantName?: string | null;
  streamType: string;
  streamId: string;
  seq: number;
  action: string;
  actorType: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
  amountMinor: string | null;
  currency: string | null;
  refs: Record<string, unknown> | null;
  ip: string | null;
  userAgent: string | null;
  occurredAt: string;
  prevHash: string;
  hash: string;
}

interface TrailStats {
  total: number;
  today: number;
  money: number;
  pii: number;
  streams: Array<{ type: string; count: number }>;
}

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'money', label: 'Money' },
  { value: 'pii', label: 'PII' },
];

const PAGE_SIZE = 25;

function TrailList({
  base,
  detailPath,
  admin,
}: {
  base: string;
  detailPath: string;
  admin: boolean;
}) {
  const nav = useNavigate();
  const [rows, setRows] = useState<TrailEvent[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [stats, setStats] = useState<TrailStats | null>(null);
  const [error, setError] = useState('');

  // Server-side paging and search: the trail is append-only and grows forever,
  // so it can never be loaded whole.
  const load = useCallback(() => {
    setRows(null);
    api
      .get<{ items: TrailEvent[]; total: number }>(base, {
        params: {
          page,
          pageSize: PAGE_SIZE,
          ...(search ? { q: search } : {}),
          ...(filter ? { filter } : {}),
        },
      })
      .then((r) => {
        setRows(r.data.items);
        setTotal(r.data.total);
      })
      .catch(() => setError('Could not load the audit trail'));
  }, [base, page, filter, search]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    api
      .get<TrailStats>(`${base}/stats`)
      .then((r) => setStats(r.data))
      .catch(() => {});
  }, [base]);

  const cols: Array<Column<TrailEvent>> = [
    {
      key: 'action',
      header: 'What happened',
      render: (e) => (
        <div>
          <b className="block font-semibold text-ink">{e.action.replaceAll('.', ' ')}</b>
          <span className="text-[10.5px] text-ink-muted">
            {e.streamType} · seq {e.seq}
          </span>
        </div>
      ),
    },
    ...(admin
      ? [
          {
            key: 'tenant',
            header: 'Lender',
            render: (e: TrailEvent) =>
              e.tenantName ? (
                <span className="text-[11.5px]">{e.tenantName}</span>
              ) : (
                <span className="text-ink-muted">Platform</span>
              ),
          },
        ]
      : []),
    {
      key: 'actor',
      header: 'Who',
      render: (e) => (
        <div>
          <b className="block font-semibold">{e.actorName ?? e.actorType}</b>
          <span className="text-[10.5px] capitalize text-ink-muted">
            {(e.actorRole ?? e.actorType).replaceAll('_', ' ')}
          </span>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      render: (e) =>
        e.amountMinor ? (
          <span className="text-[11.5px] font-semibold">{money(e.amountMinor)}</span>
        ) : (
          <span className="text-ink-muted">N/A</span>
        ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (e) => <span className="text-[11px] text-ink-2">{e.reason ?? 'N/A'}</span>,
    },
    {
      key: 'ts',
      header: 'When',
      render: (e) => <span className="text-[11px] text-ink-muted">{date(e.occurredAt)}</span>,
    },
  ];

  if (error) return <ErrorBox message={error} />;

  return (
    <div>
      <PageActionBar
        title={admin ? 'Platform Audit Trail' : 'Audit Trail'}
        sub={
          admin
            ? 'Every recorded business event across all lenders, hash-chained per loan and payment'
            : 'Every recorded money and identity event on your book, hash-chained per loan'
        }
        actions={<FiActivity size={15} className="text-ink-muted" />}
      />

      {!stats ? (
        <StatBandSkeleton cols={4} />
      ) : (
        <StatBand
          cols={4}
          items={[
            { label: 'Trail entries', value: String(stats.total) },
            { label: 'Today', value: String(stats.today) },
            { label: 'Money events', value: String(stats.money) },
            { label: 'Identity reads', value: String(stats.pii) },
          ]}
        />
      )}

      <AppTable
        columns={cols}
        rows={rows}
        filters={FILTERS}
        activeFilter={filter}
        onFilterChange={(v) => {
          setPage(1);
          setFilter(v);
        }}
        onSearch={(v) => {
          setPage(1);
          setSearch(v);
        }}
        onRefresh={() => {
          setPage(1);
          load();
        }}
        pagination={{ page, pageSize: PAGE_SIZE, total, onPageChange: setPage }}
        onRowClick={(e) => nav(`${detailPath}/${e.id}`)}
        empty="No trail entries match the current filter"
      />
    </div>
  );
}

/** Lender view: the token's tenant only, never another lender's book. */
export function TrailPage() {
  return <TrailList base="/audit-trail" detailPath="/trail" admin={false} />;
}

/** Platform view: every tenant, plus platform-level streams. */
export function AdminTrailPage() {
  return <TrailList base="/admin/audit-trail" detailPath="/admin/trail" admin />;
}
