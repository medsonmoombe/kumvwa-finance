import { useCallback, useEffect, useState } from 'react';
import { FiCheck, FiCopy, FiPlus } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';

import { Avatar, Badge, ErrorBox, Spinner, inputCls } from '../../components/ui';
import {
  AppTable,
  Drawer,
  Field,
  PageActionBar,
  Pill,
  StatBand,
  StatBandSkeleton,
  type Column,
} from '../../components/kit';
import { api, apiError, clientLimitMessage, isClientLimit } from '../../lib/api';
import { CapacityBanner } from './CapacityBanner';
import { useLenderCapacity } from './useLenderCapacity';

interface ClientRow {
  id: string;
  name: string;
  nrcMasked: string | null;
  phone: string;
  status: string;
  lendersCount: number;
  activeLoans: number;
  overdueLoans: number;
  totalLoans: number;
  linkedAt: string;
}

/** One page of the book plus the totals the tiles show. */
interface ClientPage {
  items: ClientRow[];
  total: number;
  page: number;
  pageSize: number;
  stats: { clients: number; activeLoans: number; overdueLoans: number; totalLoans: number };
}

const PAGE_SIZE = 25;

export function ClientsPage() {
  const [data, setData] = useState<ClientPage | null>(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [inviting, setInviting] = useState(false);
  const [capacity, reloadCapacity] = useLenderCapacity();
  const nav = useNavigate();

  // The server pages this list: the console only ever holds one page, so a
  // lender with thousands of borrowers costs the same to browse as one with
  // ten. The filter runs server-side too, otherwise it would only narrow the
  // page that happens to be loaded.
  const load = useCallback(async () => {
    try {
      setError('');
      const r = await api.get<ClientPage>('/clients', {
        params: {
          page,
          pageSize: PAGE_SIZE,
          ...(query ? { q: query } : {}),
          ...(filter ? { filter } : {}),
        },
      });
      setData(r.data);
    } catch {
      setError('Could not load clients');
    }
  }, [page, query, filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = data?.items ?? null;
  const stats = data?.stats;

  const columns: Array<Column<ClientRow>> = [
    {
      key: 'name',
      header: 'Client',
      width: '32%',
      render: (c) => (
        <div className="flex items-center gap-2.5">
          <Avatar name={c.name} size={28} />
          <div>
            <b className="block font-semibold">{c.name}</b>
            <span className="text-[10.5px] tabular-nums text-ink-muted">
              {c.nrcMasked ?? 'no NRC yet'}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'phone',
      header: 'Phone',
      render: (c) => <span className="tabular-nums text-ink-muted">{c.phone}</span>,
    },
    {
      key: 'loans',
      header: 'Loans',
      render: (c) => (
        <span className="tabular-nums">
          {c.totalLoans}
          {c.overdueLoans > 0 && (
            <span className="ml-1.5 font-bold text-danger-500">{c.overdueLoans} overdue</span>
          )}
        </span>
      ),
    },
    {
      key: 'lenders',
      header: 'Lenders',
      render: (c) => <span className="tabular-nums text-ink-2">{c.lendersCount}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (c) => (
        <Badge color={c.status === 'active' ? 'green' : 'red'} dot>
          {c.status}
        </Badge>
      ),
    },
  ];

  return (
    <div>
      <PageActionBar
        title="Clients"
        sub={
          data ? `${data.total} linked borrowers · deduplicated by NRC platform-wide` : undefined
        }
        actions={
          <Pill onClick={() => setInviting(true)}>
            <FiPlus size={11} /> Invite Client
          </Pill>
        }
      />

      {stats ? (
        <StatBand
          cols={4}
          items={[
            { label: 'Total clients', value: String(stats.clients) },
            { label: 'Active loans', value: String(stats.activeLoans), color: '#2E7D32' },
            {
              label: 'Overdue loans',
              value: String(stats.overdueLoans),
              color: stats.overdueLoans > 0 ? '#C02828' : undefined,
            },
            { label: 'Total loans', value: String(stats.totalLoans) },
          ]}
        />
      ) : (
        <StatBandSkeleton cols={4} />
      )}

      <CapacityBanner state={capacity} />

      {error && (
        <div className="mb-3">
          <ErrorBox message={error} />
        </div>
      )}

      <AppTable
        columns={columns}
        rows={rows}
        onSearch={(q) => {
          setQuery(q);
          setPage(1);
        }}
        pagination={{ page, pageSize: PAGE_SIZE, total: data?.total ?? 0, onPageChange: setPage }}
        filters={[
          { value: '', label: 'All' },
          { value: 'active', label: 'Active loans' },
          { value: 'overdue', label: 'Overdue' },
        ]}
        activeFilter={filter}
        onFilterChange={(v) => {
          setFilter(v);
          setPage(1);
        }}
        onRefresh={() => void load()}
        onRowClick={(c) => nav(`/clients/${c.id}`)}
        empty="No clients yet. Invite your first borrower."
        pageSize={PAGE_SIZE}
      />

      <Drawer
        open={inviting}
        onClose={() => setInviting(false)}
        title="Invite a Client"
        sub="The client receives an invite code to redeem in the app."
      >
        <InviteForm
          onDone={() => {
            setData(null);
            void load();
            reloadCapacity();
          }}
        />
      </Drawer>
    </div>
  );
}

// ── Invite form (inside Drawer) ───────────────────────────────────────────────

export function InviteForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ code: string; link: string } | null>(null);
  const [copied, setCopied] = useState('');

  async function create() {
    setBusy(true);
    setError('');
    setLimit(null);
    try {
      const res = await api.post<{ code: string; token: string; link: string }>('/invites', {
        clientName: name,
        phone,
        email,
      });
      setInvite({ code: res.data.code ?? res.data.token, link: res.data.link });
      onDone();
    } catch (e) {
      // Capacity is refused as 402 CLIENT_LIMIT. That is a purchase decision,
      // not a failure, so it gets its own message and a route to the buy
      // screen instead of being shown as a generic API error.
      if (isClientLimit(e)) setLimit(clientLimitMessage(e));
      else setError(apiError(e));
    } finally {
      setBusy(false);
    }
  }

  function copy(text: string, key: string) {
    void navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(''), 2000);
  }

  if (invite) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 rounded-[3px] border border-emerald-200 bg-accent-50 px-3 py-2.5 text-[12px] font-semibold text-accent-700">
          <FiCheck size={14} /> Invite created for <b>{name}</b>
        </div>

        {/* invite code */}
        <div>
          <div className="mb-1 text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink-muted">
            Invite code
          </div>
          <div className="flex items-center justify-between rounded-[3px] border border-line bg-surface px-3 py-2.5">
            <span className="font-mono text-[16px] font-bold tracking-[0.18em] text-brand-600">
              {invite.code}
            </span>
            <button
              onClick={() => copy(invite.code, 'code')}
              className="flex items-center gap-1 text-[10.5px] font-bold text-brand-600 hover:text-brand-900"
            >
              {copied === 'code' ? <FiCheck size={12} /> : <FiCopy size={12} />}
              {copied === 'code' ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>

        {/* app link */}
        <div>
          <div className="mb-1 text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink-muted">
            App link
          </div>
          <div className="flex items-center justify-between rounded-[3px] border border-line bg-surface px-3 py-2.5">
            <span className="truncate text-[11px] text-brand-600">{invite.link}</span>
            <button
              onClick={() => copy(invite.link, 'link')}
              className="ml-2 flex shrink-0 items-center gap-1 text-[10.5px] font-bold text-brand-600 hover:text-brand-900"
            >
              {copied === 'link' ? <FiCheck size={12} /> : <FiCopy size={12} />}
              {copied === 'link' ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>

        <p className="text-[10.5px] text-ink-muted">
          Share via WhatsApp for now: SMS activates with provider keys.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {limit && (
        <div className="rounded-card border border-[#F0D9B5] bg-[#FDF8F0] px-3 py-2.5">
          <p className="text-[11.5px] text-ink-2">{limit}</p>
          <button
            type="button"
            onClick={() => window.location.assign('/settings?tab=billing')}
            className="mt-2 text-[11.5px] font-bold text-brand-600 hover:text-brand-900"
          >
            Go to billing →
          </button>
        </div>
      )}

      <p className="text-[11.5px] text-ink-muted">
        The client receives an invite code to redeem in the Kumvwa app. They complete their profile
        and appear in your clients list.
      </p>

      <Field label="Client full name" required>
        <input
          className={inputCls}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Mwansa Banda"
          autoFocus
        />
      </Field>

      <Field label="Phone number" required>
        <input
          className={`${inputCls} tabular-nums`}
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
          placeholder="0971234567"
          inputMode="numeric"
          type="tel"
        />
      </Field>

      <Field label="Email address" required>
        <input
          className={inputCls}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="client@example.com"
        />
      </Field>

      {error && <ErrorBox message={error} />}

      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Pill disabled={busy || !name.trim() || !phone.trim() || !email.trim()} onClick={create}>
          {busy ? <Spinner className="border-white" /> : 'Create Invite Code'}
        </Pill>
      </div>
    </div>
  );
}
