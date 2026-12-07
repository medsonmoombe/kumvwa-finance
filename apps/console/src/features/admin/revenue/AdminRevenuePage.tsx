import { useCallback, useEffect, useMemo, useState } from 'react';
import { FiDownload } from 'react-icons/fi';

import {
  ChartCard,
  DataGrid,
  KitButton,
  PageActionBar,
  PageTabs,
  Pill,
  SearchInput,
  StatBand,
  rowMatches,
  type Column,
} from '../../../components/kit';
import { Badge, ErrorBox } from '../../../components/ui';
import { api, apiError } from '../../../lib/api';
import { date, monthLabel } from '../../../lib/format';

interface Summary {
  currency: string;
  generatedAt: string;
  collected: {
    today: { minor: string; amount: string };
    monthToDate: { minor: string; amount: string };
    lastMonth: { minor: string; amount: string };
    allTime: { minor: string; amount: string };
    refundsAllTime: { minor: string; amount: string };
    netAllTime: { minor: string; amount: string };
    momPct: number | null;
  };
  recurring: {
    mrr: { minor: string; amount: string };
    arr: { minor: string; amount: string };
    arpa: { minor: string; amount: string };
    payingLenders: number;
    freeLenders: number;
    activeLenders: number;
    activePasses: number;
  };
  billed: {
    paid: { minor: string; amount: string };
    outstanding: { minor: string; amount: string };
    openInvoices: number;
    overdueInvoices: number;
  };
  payments: {
    intentsThisMonth: number;
    succeeded: number;
    failed: number;
    successRatePct: number;
  };
}

interface SeriesRow {
  month: string;
  collectedMinor: string;
  collected: string;
  invoiced: string;
  invoicesPaid: string;
  invoicesPaidCount: number;
  slotsSold: number;
  slotsExpired: number;
  slotRevenue: string;
}

interface LenderRow {
  tenantId: string;
  name: string;
  type: string | null;
  status: string | null;
  plan: string;
  monthly: string;
  monthlyMinor: string;
  passActive: boolean;
  lifetime: string;
  lifetimeMinor: string;
  payments: number;
  lastPaymentAt: string | null;
}

interface InvoiceRow {
  id: string;
  number: string;
  tenantName: string;
  plan: string | null;
  periodStart: string;
  total: string;
  baseAmount: string;
  slotAmount: string;
  status: string;
  dueAt: string;
  paidAt: string | null;
}

type Tab = 'revenue' | 'invoices';

const LENDER_KEYS = ['name', 'plan', 'status', 'type'];
const INVOICE_KEYS = ['number', 'tenantName', 'plan', 'status'];

/** Status pill tone — paid green, overdue red, void grey, open amber. */
function invoiceTone(status: string): string {
  if (status === 'paid') return 'bg-[#E8F6EE] text-[#1B7F4B]';
  if (status === 'past_due') return 'bg-[#FDECEC] text-[#C62828]';
  if (status === 'void') return 'bg-[#F1F3F7] text-[#7A8194]';
  return 'bg-[#FFF6E5] text-[#9A6400]';
}

/**
 * Tiny inline bar chart — no chart library on the revenue page. The axis
 * captions are hand-drawn with the bars so the chart states what it plots
 * instead of leaving the reader to infer it from the card title.
 */
function CollectedBars({ rows }: { rows: SeriesRow[] }) {
  const max = Math.max(...rows.map((r) => Number(r.collectedMinor)), 1);
  return (
    <div className="flex h-full gap-1.5">
      <span
        style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
        className="shrink-0 self-center text-[8.5px] font-bold uppercase tracking-wide text-ink-muted"
      >
        Collected (K)
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 items-end gap-1.5">
          {rows.map((r) => {
            const h = Math.max(Math.round((Number(r.collectedMinor) / max) * 100), 2);
            const empty = Number(r.collectedMinor) === 0;
            return (
              <div
                key={r.month}
                className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
              >
                <span className="text-[9px] font-semibold text-ink-muted opacity-0 transition-opacity group-hover:opacity-100">
                  {r.collected}
                </span>
                <div
                  title={`${monthLabel(r.month)} · ${r.collected} collected · ${r.slotsSold} slots sold`}
                  className={`w-full rounded-t-[3px] transition-colors ${
                    empty ? 'bg-[#EDF0F6]' : 'bg-brand-500 group-hover:bg-brand-600'
                  }`}
                  style={{ height: `${h}%` }}
                />
                <span className="truncate text-[8.5px] text-ink-muted">{monthLabel(r.month)}</span>
              </div>
            );
          })}
        </div>
        <div className="pt-0.5 text-center text-[8.5px] font-bold uppercase tracking-wide text-ink-muted">
          Month
        </div>
      </div>
    </div>
  );
}

/**
 * Platform revenue console.
 *
 * Deliberately keeps the three "revenue" numbers apart: collected (ledger
 * cash), billed (invoices) and MRR (what is live now). The API computes all
 * of them; this page only formats and never redoes money maths.
 */
export function AdminRevenuePage() {
  const [tab, setTab] = useState<Tab>('revenue');
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [busyId, setBusyId] = useState('');

  const [summary, setSummary] = useState<Summary | null>(null);
  const [series, setSeries] = useState<SeriesRow[] | null>(null);
  const [lenders, setLenders] = useState<LenderRow[] | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRow[] | null>(null);
  const [q, setQ] = useState('');

  const say = (msg: string) => {
    setFlash(msg);
    window.setTimeout(() => setFlash(''), 4000);
  };

  const load = useCallback(() => {
    setError('');
    Promise.all([
      api.get<Summary>('/admin/revenue/summary'),
      api.get<{ rows: SeriesRow[] }>('/admin/revenue/series', { params: { months: 12 } }),
      api.get<{ items: LenderRow[] }>('/admin/revenue/lenders', {
        params: { limit: 100, sort: 'collected' },
      }),
      api.get<{ items: InvoiceRow[] }>('/admin/billing/invoices', { params: { limit: 200 } }),
    ])
      .then(([s, se, l, i]) => {
        setSummary(s.data);
        setSeries(se.data.rows);
        setLenders(l.data.items);
        setInvoices(i.data.items);
      })
      .catch((e: any) => setError(apiError(e)));
  }, []);

  useEffect(load, [load]);

  async function exportCsv() {
    setError('');
    try {
      const res = await api.get('/admin/revenue/export.csv', { responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kumwva-revenue-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      say('Revenue export downloaded. The read is recorded in the audit log.');
    } catch (e: any) {
      setError(apiError(e));
    }
  }

  async function invoiceAction(id: string, action: 'void' | 'mark-paid') {
    if (
      !window.confirm(
        action === 'void'
          ? 'Void this invoice? The row stays in the ledger for the audit trail.'
          : 'Mark this invoice as paid outside the payment rails?',
      )
    ) {
      return;
    }
    setBusyId(id);
    setError('');
    try {
      await api.post(`/admin/billing/invoices/${id}/${action}`, {});
      say(action === 'void' ? 'Invoice voided.' : 'Invoice marked paid.');
      load();
    } catch (e: any) {
      setError(apiError(e));
    } finally {
      setBusyId('');
    }
  }

  const visibleLenders = useMemo(
    () => (lenders ?? []).filter((r) => rowMatches(r, LENDER_KEYS, q)),
    [lenders, q],
  );
  const visibleInvoices = useMemo(
    () => (invoices ?? []).filter((r) => rowMatches(r, INVOICE_KEYS, q)),
    [invoices, q],
  );

  const lenderColumns: Array<Column<LenderRow & { id: string }>> = [
    {
      key: 'name',
      header: 'Lender',
      render: (r) => (
        <div className="min-w-0">
          <div className="truncate font-semibold text-ink">{r.name}</div>
          <div className="text-[10px] capitalize text-ink-muted">{r.type ?? 'lender'}</div>
        </div>
      ),
    },
    { key: 'plan', header: 'Plan', render: (r) => <span className="text-ink-2">{r.plan}</span> },
    {
      key: 'monthly',
      header: 'Monthly',
      render: (r) => <span className="tabular-nums font-semibold text-ink">{r.monthly}</span>,
    },
    {
      key: 'pass',
      header: 'Client pass',
      render: (r) => (
        <span className={r.passActive ? 'font-semibold text-accent-700' : 'text-ink-muted'}>
          {r.passActive ? 'Active' : 'N/A'}
        </span>
      ),
    },
    {
      key: 'lifetime',
      header: 'Lifetime',
      render: (r) => <span className="tabular-nums text-ink">{r.lifetime}</span>,
    },
    {
      key: 'payments',
      header: 'Payments',
      render: (r) => <span className="tabular-nums text-ink-2">{r.payments}</span>,
    },
    {
      key: 'last',
      header: 'Last payment',
      render: (r) => (
        <span className="text-[11px] text-ink-muted">
          {r.lastPaymentAt ? date(r.lastPaymentAt) : 'N/A'}
        </span>
      ),
    },
  ];

  const invoiceColumns: Array<Column<InvoiceRow>> = [
    {
      key: 'number',
      header: 'Invoice',
      render: (r) => <span className="font-semibold text-ink">{r.number}</span>,
    },
    {
      key: 'tenant',
      header: 'Lender',
      render: (r) => <span className="text-ink-2">{r.tenantName}</span>,
    },
    {
      key: 'period',
      header: 'Period',
      render: (r) => (
        <span className="text-[11px] text-ink-muted">{monthLabel(r.periodStart.slice(0, 7))}</span>
      ),
    },
    {
      key: 'total',
      header: 'Total',
      render: (r) => <span className="tabular-nums font-semibold text-ink">{r.total}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <span
          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${invoiceTone(r.status)}`}
        >
          {r.status.replace('_', ' ')}
        </span>
      ),
    },
    {
      key: 'due',
      header: 'Due',
      render: (r) => <span className="text-[11px] text-ink-muted">{date(r.dueAt)}</span>,
    },
    {
      key: 'actions',
      header: '',
      render: (r) =>
        r.status === 'paid' || r.status === 'void' ? (
          <span className="text-[10px] text-ink-muted">
            {r.paidAt ? `Paid ${date(r.paidAt)}` : 'Void'}
          </span>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              disabled={busyId === r.id}
              onClick={() => invoiceAction(r.id, 'mark-paid')}
              className="rounded-[5px] bg-brand-50 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-brand-600 hover:bg-brand-100 disabled:opacity-40"
            >
              Mark paid
            </button>
            <button
              disabled={busyId === r.id}
              onClick={() => invoiceAction(r.id, 'void')}
              className="rounded-[5px] border border-line px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-ink-muted hover:bg-surface disabled:opacity-40"
            >
              Void
            </button>
          </div>
        ),
    },
  ];

  return (
    <>
      <PageActionBar
        title="Revenue"
        sub="What the platform has collected, what is billed, and what recurs."
        actions={
          <>
            <Pill onClick={load}>Refresh</Pill>
            <KitButton tone="neutral" onClick={exportCsv}>
              <FiDownload size={11} /> Export CSV
            </KitButton>
          </>
        }
      />

      {error && (
        <div className="mb-3">
          <ErrorBox message={error} />
        </div>
      )}
      {flash && (
        <div className="mb-3 rounded-input border border-[#CDEBD8] bg-[#F0FAF4] px-3 py-2 text-[11.5px] text-[#1B7F4B]">
          {flash}
        </div>
      )}

      <StatBand
        cols={6}
        items={[
          {
            label: 'Collected · this month',
            value: summary?.collected.monthToDate.amount ?? 'N/A',
          },
          {
            label: 'Collected · all time',
            value: summary?.collected.allTime.amount ?? 'N/A',
            color: '#1A4FBF',
          },
          { label: 'MRR', value: summary?.recurring.mrr.amount ?? 'N/A' },
          { label: 'ARR', value: summary?.recurring.arr.amount ?? 'N/A' },
          {
            label: `Outstanding${summary?.billed.overdueInvoices ? ` · ${summary.billed.overdueInvoices} overdue` : ''}`,
            value: summary?.billed.outstanding.amount ?? 'N/A',
            color: summary && summary.billed.overdueInvoices > 0 ? '#C62828' : undefined,
          },
          {
            label: 'Paying lenders',
            value: summary ? String(summary.recurring.payingLenders) : 'N/A',
          },
        ]}
      />

      <div className="mb-3.5 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-card border border-line bg-white px-3 py-2 text-[11px] text-ink-muted">
        <span>
          ARPA <b className="text-ink">{summary?.recurring.arpa.amount ?? 'N/A'}</b>
        </span>
        <span>
          Month on month{' '}
          <b
            className={
              summary?.collected.momPct != null && summary.collected.momPct < 0
                ? 'text-danger-500'
                : 'text-[#1B7F4B]'
            }
          >
            {summary?.collected.momPct == null
              ? 'no prior month'
              : `${summary.collected.momPct > 0 ? '+' : ''}${summary.collected.momPct}%`}
          </b>
        </span>
        <span>
          Pass payments settled <b className="text-ink">{summary?.payments.successRatePct ?? 0}%</b>
        </span>
        <span>
          Active passes <b className="text-ink">{summary?.recurring.activePasses ?? 0}</b>
        </span>
        <span>
          Free lenders <b className="text-ink">{summary?.recurring.freeLenders ?? 0}</b>
        </span>
        <span>
          Refunds <b className="text-ink">{summary?.collected.refundsAllTime.amount ?? 'N/A'}</b>
        </span>
      </div>

      <div className="mb-3.5">
        <PageTabs
          tabs={[
            { id: 'revenue', label: 'Collected & lenders' },
            { id: 'invoices', label: 'Invoices' },
          ]}
          active={tab}
          onChange={(id) => {
            setTab(id as Tab);
            setQ('');
          }}
        />
      </div>

      {tab === 'revenue' && (
        <div className="space-y-3.5">
          <ChartCard
            title="Collected per month"
            height={230}
            right={<Badge color="blue">ledger cash</Badge>}
          >
            {series ? (
              <CollectedBars rows={series} />
            ) : (
              <div className="h-full animate-pulse rounded bg-[#F1F3F7]" />
            )}
          </ChartCard>

          <div className="rounded-card border border-line bg-white shadow-c1">
            <div className="band flex items-center gap-2">
              <span className="t">Revenue by lender</span>
              <span className="ml-auto">
                <SearchInput value={q} onChange={setQ} placeholder="Search lenders…" />
              </span>
            </div>
            <DataGrid
              columns={lenderColumns}
              rows={lenders ? visibleLenders.map((r) => ({ ...r, id: r.tenantId })) : null}
              empty="No platform payments recorded yet"
            />
          </div>
        </div>
      )}

      {tab === 'invoices' && (
        <div className="rounded-card border border-line bg-white shadow-c1">
          <div className="band flex items-center gap-2">
            <span className="t">Monthly invoices</span>
            <span className="ml-auto">
              <SearchInput value={q} onChange={setQ} placeholder="Search invoices…" />
            </span>
          </div>
          <DataGrid
            columns={invoiceColumns}
            rows={invoices ? visibleInvoices : null}
            empty="No invoices issued yet. The worker issues them on the first tick of each month"
          />
        </div>
      )}
    </>
  );
}
