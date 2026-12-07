import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  FiCheck,
  FiChevronDown,
  FiChevronLeft,
  FiChevronRight,
  FiLock,
  FiMail,
  FiMoreVertical,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiTrash2,
  FiX,
} from 'react-icons/fi';

/**
 * Column counts are declared as literal class strings (never interpolated) so
 * Tailwind's scanner can see them. Below `sm` every band collapses to two
 * columns so the figures stay readable on a phone.
 */
const BAND_GRID: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-2 sm:grid-cols-3',
  4: 'grid-cols-2 sm:grid-cols-4',
  5: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5',
  6: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6',
  7: 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-7',
  8: 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-8',
};
const bandGrid = (cols: number) => BAND_GRID[cols] ?? 'grid-cols-2 sm:grid-cols-3';

/** Figures band, headline numbers. */
export function StatBand({
  items,
  cols = 6,
}: {
  items: Array<{ label: string; value: string; color?: string }>;
  cols?: number;
}) {
  return (
    <div className={`ms mb-3.5 ${bandGrid(cols)}`}>
      {items.map((it) => (
        <div key={it.label} className="min-w-0">
          <div className="k">{it.label}</div>
          <div className="v tabular-nums" style={it.color ? { color: it.color } : undefined}>
            {it.value}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Chart panel, band header + fixed-height canvas container. */
export function ChartCard({
  title,
  right,
  height = 250,
  children,
}: {
  title: string;
  right?: ReactNode;
  height?: number;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-white shadow-c1">
      <div className="band">
        <span className="t">{title}</span>
        {right && <span className="ml-auto">{right}</span>}
      </div>
      <div style={{ height, padding: 14 }}>{children}</div>
    </div>
  );
}

export const CHART_COLORS = {
  action: '#1A4FBF',
  positive: '#2ECC71',
  risk: '#C62828',
  warn: '#F5A623',
  deep: '#E64A19',
  muted: '#94A3B8',
};

/**
 * Axis-title style shared by every chart. Chart.js hides scale titles by
 * default, which left the axes unlabelled; each axis now names what it
 * measures so the numbers are readable without guessing.
 */
export function axisTitle(text: string) {
  return {
    display: true,
    text,
    color: '#5B6274',
    font: { size: 10, weight: 'bold' as const },
    padding: { top: 4, bottom: 2 },
  };
}

export function baseBarOpts(yMoney = true, titles: { x?: string; y?: string } = {}) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top' as const,
        align: 'end' as const,
        labels: { boxWidth: 9, boxHeight: 9, color: '#3A4050' },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { color: '#888' },
        ...(titles.x ? { title: axisTitle(titles.x) } : {}),
      },
      y: {
        grid: { color: '#ECECEC' },
        border: { display: false },
        ticks: {
          color: '#888',
          callback: (v: string | number) => (yMoney ? `K${(Number(v) / 1000).toFixed(0)}k` : v),
        },
        ...(titles.y ? { title: axisTitle(titles.y) } : {}),
      },
    },
  };
}

// ─── Skeleton + empty-state primitives ───────────────────────────────────────

/** Single shimmer block. */
export function Sk({
  w = 'w-full',
  h = 'h-3',
  className = '',
}: {
  w?: string;
  h?: string;
  className?: string;
}) {
  return <div className={`animate-pulse rounded-[2px] bg-[#E9ECF1] ${w} ${h} ${className}`} />;
}

/** Skeleton for the StatBand, N shimmer tiles. */
export function StatBandSkeleton({ cols = 6 }: { cols?: number }) {
  return (
    <div className={`ms mb-3.5 ${bandGrid(cols)}`}>
      {Array.from({ length: cols }).map((_, i) => (
        <div key={i}>
          <Sk w="w-16" h="h-2" className="mb-2" />
          <Sk w="w-24" h="h-5" />
        </div>
      ))}
    </div>
  );
}

/** Skeleton for a ChartCard, mimics the band + canvas area. */
export function ChartCardSkeleton({
  height = 250,
  title = '',
}: {
  height?: number;
  title?: string;
}) {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-white shadow-c1">
      <div className="band">
        <Sk w="w-40" h="h-2.5" />
        {title && (
          <span className="ml-auto">
            <Sk w="w-16" h="h-2.5" />
          </span>
        )}
      </div>
      <div style={{ height, padding: 14 }} className="flex items-center justify-center">
        <div className="flex flex-col items-center gap-2 text-[#C8CDD8]">
          <svg width="38" height="38" viewBox="0 0 38 38" fill="none">
            <rect x="2" y="18" width="6" height="18" rx="1" fill="currentColor" opacity=".25" />
            <rect x="11" y="10" width="6" height="26" rx="1" fill="currentColor" opacity=".35" />
            <rect x="20" y="14" width="6" height="22" rx="1" fill="currentColor" opacity=".25" />
            <rect x="29" y="6" width="6" height="30" rx="1" fill="currentColor" opacity=".35" />
          </svg>
          <div className="animate-pulse space-y-1.5">
            <Sk w="w-28" h="h-2" />
            <Sk w="w-20" h="h-2" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Skeleton for a DataGrid, N shimmer rows. */
export function DataGridSkeleton({ rows = 4, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px]">
        <thead>
          <tr className="bg-[#FAFBFD]">
            {Array.from({ length: cols }).map((_, i) => (
              <th key={i} className="border-b border-line px-3 py-2">
                <Sk w="w-16" h="h-2" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }).map((_, r) => (
            <tr key={r} className="border-b border-line-2">
              {Array.from({ length: cols }).map((_, c) => (
                <td key={c} className="px-3 py-3">
                  <Sk w={c === 0 ? 'w-32' : 'w-20'} h="h-2.5" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** No-data placeholder shown inside a ChartCard when data is empty. */
export function ChartEmpty({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-[#C8CDD8]">
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F0F2F5] text-[#B0B8C8]">
        {icon}
      </div>
      <span className="text-[11px] font-semibold text-[#B0B8C8]">{label}</span>
    </div>
  );
}

/** Skeleton for the PageActionBar / PageHead, title, sub and the action slot. */
export function PageHeadSkeleton({ action = true }: { action?: boolean }) {
  return (
    <div className="mb-3.5 flex items-center justify-between">
      <div className="min-w-0">
        <Sk w="w-40" h="h-4" className="mb-2" />
        <Sk w="w-56" h="h-2" />
      </div>
      {action && <Sk w="w-28" h="h-[30px]" className="shrink-0" />}
    </div>
  );
}

/** Skeleton for any card that carries a `.band` header. */
export function BandCardSkeleton({
  title = 'w-32',
  right = false,
  children,
}: {
  title?: string;
  right?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-white shadow-c1">
      <div className="band">
        <Sk w={title} h="h-2.5" />
        {right && (
          <span className="ml-auto">
            <Sk w="w-16" h="h-2.5" />
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

/** Skeleton for a stacked list panel, optional leading avatar, two lines per row. */
export function ListSkeleton({
  rows = 3,
  avatar = false,
  trailing = false,
  pad = 'p-3.5',
}: {
  rows?: number;
  avatar?: boolean;
  trailing?: boolean;
  pad?: string;
}) {
  return (
    <div className={`space-y-2 ${pad}`}>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center gap-2.5 border-b border-line-2 pb-2 last:border-none"
        >
          {avatar && (
            <div className="h-[26px] w-[26px] shrink-0 animate-pulse rounded-full bg-[#E9ECF1]" />
          )}
          <div className="min-w-0 flex-1 space-y-1.5">
            <Sk w="w-32" h="h-2.5" />
            <Sk w="w-20" h="h-2" />
          </div>
          {trailing && <Sk w="w-16" h="h-2.5" className="shrink-0" />}
        </div>
      ))}
    </div>
  );
}

/** Skeleton for a grid of small stat tiles. */
export function StatTilesSkeleton({ cols = 4 }: { cols?: number }) {
  return (
    <div className={`grid gap-3 ${bandGrid(cols)}`}>
      {Array.from({ length: cols }).map((_, i) => (
        <div key={i} className="border border-line bg-white p-3">
          <Sk w="w-16" h="h-2" className="mb-2" />
          <Sk w="w-20" h="h-4" />
        </div>
      ))}
    </div>
  );
}

/** Skeleton for a FormGrid of labelled inputs. */
export function FormSkeleton({ fields = 6, cols = 3 }: { fields?: number; cols?: number }) {
  return (
    <div className={`grid gap-x-5 gap-y-3.5 ${bandGrid(cols)}`}>
      {Array.from({ length: fields }).map((_, i) => (
        <div key={i} className="min-w-0">
          <Sk w="w-24" h="h-2" className="mb-1.5" />
          <Sk w="w-full" h="h-[38px]" />
        </div>
      ))}
    </div>
  );
}

/** Skeleton for a textarea document editor. */
export function TextAreaSkeleton({ height = 300 }: { height?: number }) {
  return (
    <div className="space-y-2.5" style={{ height }}>
      {Array.from({ length: Math.max(4, Math.round(height / 34)) }).map((_, i) => (
        <Sk key={i} w={i % 3 === 2 ? 'w-3/5' : i % 2 === 1 ? 'w-4/5' : 'w-full'} h="h-2.5" />
      ))}
    </div>
  );
}

/** Full-page skeleton for table-driven list pages (clients, loans, requests, products…). */
export function TablePageSkeleton({
  cols = 4,
  rows = 6,
  tableCols = 5,
  tableTitle = 'w-32',
  head = true,
}: {
  cols?: number;
  rows?: number;
  tableCols?: number;
  tableTitle?: string;
  head?: boolean;
}) {
  return (
    <div>
      {head && <PageHeadSkeleton />}
      <StatBandSkeleton cols={cols} />
      <BandCardSkeleton title={tableTitle}>
        <DataGridSkeleton rows={rows} cols={tableCols} />
      </BandCardSkeleton>
    </div>
  );
}

/** Full-page skeleton for detail/form pages (client, loan, request, tenant…). */
export function DetailPageSkeleton({
  cols = 4,
  fields = 6,
  formCols = 3,
  back = true,
}: {
  cols?: number;
  fields?: number;
  formCols?: number;
  back?: boolean;
}) {
  return (
    <div>
      {back && <Sk w="w-28" h="h-2.5" className="mb-3" />}
      <PageHeadSkeleton />
      <StatBandSkeleton cols={cols} />
      <BandCardSkeleton title="w-40">
        <div className="p-3.5">
          <FormSkeleton fields={fields} cols={formCols} />
        </div>
      </BandCardSkeleton>
    </div>
  );
}

/** Dense, collapsible configuration band used by the console rebuild. */
export function FormSection({
  title,
  children,
  defaultOpen = false,
  actions,
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  actions?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-t border-line first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FAFBFD] px-3 py-2">
        <button
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1.5 text-left text-[10.5px] font-extrabold uppercase tracking-[0.1em] text-ink-2"
        >
          {open ? <FiChevronDown size={12} /> : <FiPlus size={12} className="text-brand-500" />}
          {title}
        </button>
        {actions}
      </div>
      {open && <div className="p-3.5">{children}</div>}
    </div>
  );
}

/**
 * Field spans are applied from `sm` (two-column grid) or `lg` (three/four-column
 * grid) upwards only, so a `span={3}` never asks for more tracks than the
 * current breakpoint actually has.
 */
const FIELD_SPAN: Record<number, string> = {
  1: '',
  2: 'sm:col-span-2',
  3: 'lg:col-span-3',
};

export function Field({
  label,
  required,
  children,
  span = 1,
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
  span?: 1 | 2 | 3;
}) {
  return (
    <div className={`min-w-0 ${FIELD_SPAN[span] ?? ''}`}>
      <label className="mb-1 block text-[11px] font-semibold text-ink-2">
        {label} {required && <span className="text-danger-500">*</span>}
      </label>
      {children}
    </div>
  );
}

const FORM_GRID: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
  4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
};

export function FormGrid({ children, cols = 3 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  return (
    <div className={`grid gap-x-5 gap-y-3.5 ${FORM_GRID[cols] ?? FORM_GRID[3]}`}>{children}</div>
  );
}

export function Toolbar({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line bg-[#FAFBFD] px-3 py-2">
      {children}
      {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
    </div>
  );
}

/** Small action chip, the system's primary inline action button. */
export function Pill({
  children,
  onClick,
  disabled,
  tone = 'primary',
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: 'primary' | 'ghost' | 'danger';
}) {
  const cls =
    tone === 'ghost'
      ? 'border border-line bg-white text-ink-2 hover:bg-surface'
      : tone === 'danger'
        ? 'border border-red-600 bg-red-600 text-white hover:bg-red-700'
        : 'border border-brand-600 bg-brand-600 text-white hover:bg-brand-700';
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-1.5 rounded-[3px] px-3 py-1.5 text-[10.5px] font-extrabold uppercase tracking-wide disabled:opacity-40 ${cls}`}
    >
      {children}
    </button>
  );
}

/** Page-level action bar — title + sub + right-side action pills. */
export function PageActionBar({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-3.5 flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between sm:gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-[17px] font-bold tracking-tight text-ink">{title}</h1>
        {sub && <p className="mt-0.5 text-[11px] text-ink-muted">{sub}</p>}
      </div>
      {actions && <div className="-mx-1 flex flex-wrap items-center gap-2 px-1">{actions}</div>}
    </div>
  );
}

export function KitButton({
  children,
  tone = 'create',
  onClick,
  disabled,
}: {
  children: ReactNode;
  tone?: 'create' | 'delete' | 'neutral';
  onClick?: () => void;
  disabled?: boolean;
}) {
  const styles =
    tone === 'neutral'
      ? 'border border-line bg-white text-ink-2 hover:bg-surface'
      : 'bg-brand-500 text-white hover:bg-brand-600';
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-wide disabled:opacity-40 ${styles}`}
    >
      {tone === 'delete' && <FiTrash2 size={11} />}
      {children}
    </button>
  );
}

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  width?: string;
}
export function DataGrid<T extends { id: string }>({
  columns,
  rows,
  onRowClick,
  empty,
  skeletonRows = 5,
}: {
  columns: Array<Column<T>>;
  rows: T[] | null;
  onRowClick?: (row: T) => void;
  empty?: string;
  skeletonRows?: number;
}) {
  if (!rows) return <DataGridSkeleton rows={skeletonRows} cols={columns.length} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px]">
        <thead>
          <tr className="bg-[#FAFBFD] text-left text-[9.5px] font-extrabold uppercase tracking-wider text-ink-muted">
            {columns.map((column) => (
              <th
                key={column.key}
                className="border-b border-line px-3 py-2 whitespace-nowrap"
                style={column.width ? { width: column.width } : undefined}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td
                colSpan={columns.length}
                className="px-3 py-8 text-center text-[12px] text-ink-muted"
              >
                {empty ?? 'No records'}
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr
              key={row.id}
              onClick={() => onRowClick?.(row)}
              className={`border-b border-line-2 text-[12px] transition-colors ${onRowClick ? 'cursor-pointer hover:bg-[#F5F8FE]' : ''}`}
            >
              {columns.map((column) => (
                <td key={column.key} className="px-3 py-2.5">
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── AppTable — the universal page-level table ────────────────────────────────

export interface TableAction<T> {
  label: string;
  icon?: ReactNode;
  onClick: (row: T) => void;
  danger?: boolean;
}

export interface FilterOption {
  value: string;
  label: string;
}

/**
 * Case-insensitive match of `q` against the given row keys.
 *
 * Handles the shapes that actually show up in these tables: strings, numbers,
 * booleans, `null` (never matches), arrays (e.g. a client's `lenders`), and
 * nested objects (serialised, so `status: 'active'` and friends are findable).
 */
export function rowMatches<T>(row: T, keys: readonly string[], q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const rec = row as Record<string, unknown>;
  return keys.some((key) => {
    const v = rec[key];
    if (v == null) return false;
    if (Array.isArray(v)) return v.some((i) => String(i).toLowerCase().includes(needle));
    if (typeof v === 'object') return JSON.stringify(v).toLowerCase().includes(needle);
    return String(v).toLowerCase().includes(needle);
  });
}

/** The console's single search control — AppTable's toolbar and hand-rolled
 *  list pages both use this so the field looks and behaves the same. */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  className = '',
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <FiSearch size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-[26px] w-full min-w-0 rounded-[3px] border border-line bg-white pl-7 pr-3 text-[11px] outline-none transition-all sm:w-[180px] sm:focus:w-[220px]"
      />
      {value && (
        <button
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
        >
          <FiX size={10} />
        </button>
      )}
    </div>
  );
}

export interface AppTableProps<T extends { id: string }> {
  columns: Array<Column<T>>;
  rows: T[] | null;
  /** Called when the search query or active filter changes. */
  onSearch?: (q: string) => void;
  /**
   * Row keys to match the search box against in the browser.
   *
   * Supply this for lists that are already fully loaded and have no server-side
   * `q` parameter, the table then filters the rows it holds. When the endpoint
   * supports `?q=`, use `onSearch` instead and the server does the matching.
   */
  searchKeys?: readonly string[];
  /** Filter chip options, first item should be { value: '', label: 'All' }. */
  filters?: FilterOption[];
  activeFilter?: string;
  onFilterChange?: (v: string) => void;
  /** Called when the refresh button is clicked. */
  onRefresh?: () => void;
  /** Per-row action menu items. */
  actions?: (row: T) => Array<TableAction<T>>;
  /** Clicking a row navigates / opens detail, shown as "View details" in menu. */
  onRowClick?: (row: T) => void;
  empty?: string;
  pageSize?: number;
  /**
   * Server-side paging. Supply this when `rows` is a single page from the API:
   * the table then pages over `total` and asks for the next page through
   * `onPageChange` instead of slicing (and therefore refetching) rows it holds.
   */
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    onPageChange: (page: number) => void;
  };
  /** Extra toolbar content rendered on the right of the search bar. */
  toolbarRight?: ReactNode;
}

function RowMenu<T extends { id: string }>({
  row,
  actions,
  onRowClick,
}: {
  row: T;
  actions?: (row: T) => Array<TableAction<T>>;
  onRowClick?: (row: T) => void;
}) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!pos) return;
    function close(e: MouseEvent) {
      const menu = document.getElementById('row-menu-portal');
      if (menu && menu.contains(e.target as Node)) return;
      setPos(null);
    }
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [pos]);

  const items = actions?.(row) ?? [];
  const hasDetail = !!onRowClick;
  if (!hasDetail && items.length === 0) return null;

  function open(e: React.MouseEvent) {
    e.stopPropagation();
    if (!btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const menuH = (hasDetail ? 1 : 0 + items.length) * 36 + 8;
    const top = r.bottom + menuH > window.innerHeight ? r.top - menuH : r.bottom + 4;
    setPos({ top, left: r.right });
  }

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <button
        ref={btnRef}
        onClick={open}
        className="flex h-6 w-6 items-center justify-center rounded-[3px] text-ink-muted hover:bg-[#ECEEF2] hover:text-ink"
      >
        <FiMoreVertical size={13} />
      </button>
      {pos &&
        createPortal(
          <div
            id="row-menu-portal"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              transform: 'translateX(-100%)',
              zIndex: 9999,
            }}
            className="min-w-[160px] overflow-hidden rounded-[4px] border border-line bg-white shadow-[0_4px_20px_rgba(0,0,0,0.14)]"
          >
            {hasDetail && (
              <button
                onClick={() => {
                  setPos(null);
                  onRowClick!(row);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] font-semibold text-ink hover:bg-[#F5F8FE]"
              >
                View details
              </button>
            )}
            {hasDetail && items.length > 0 && <div className="border-t border-line" />}
            {items.map((a, i) => (
              <button
                key={i}
                onClick={() => {
                  setPos(null);
                  a.onClick(row);
                }}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] hover:bg-[#F5F8FE] ${
                  a.danger ? 'font-semibold text-red-600' : 'text-ink-2'
                }`}
              >
                {a.icon && <span className="shrink-0">{a.icon}</span>}
                {a.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function AppTable<T extends { id: string }>({
  columns,
  rows,
  onSearch,
  searchKeys,
  filters,
  activeFilter,
  onFilterChange,
  onRefresh,
  actions,
  onRowClick,
  empty,
  pageSize = 20,
  pagination,
  toolbarRight,
}: AppTableProps<T>) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const serverMode = !!pagination;
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Reset to the first page when the data changes, but only in client mode.
  // In server mode the parent owns the page number, and resetting here would
  // bounce "next page" straight back to page 1.
  useEffect(() => {
    if (!serverMode) setPage(1);
  }, [rows, serverMode]);
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  function handleSearch(v: string) {
    setQ(v);
    setPage(1);
    if (!onSearch) return;
    // One request per pause in typing, not one per keystroke.
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => onSearch(v), 250);
  }

  // Client-side search: only when the page supplied keys. Otherwise the query
  // belongs to the server (onSearch), and filtering here would filter an
  // already-sliced result set a second time.
  const searched = searchKeys?.length
    ? ((rows ?? null)?.filter((row) => rowMatches(row, searchKeys, q)) ?? null)
    : rows;

  // Server mode renders the page it was given; client mode slices locally.
  const currentPage = pagination?.page ?? page;
  const effectivePageSize = pagination?.pageSize ?? pageSize;
  const total = pagination ? pagination.total : (searched?.length ?? 0);
  const pages = Math.max(1, Math.ceil(total / effectivePageSize));
  const slice = pagination
    ? searched
    : (searched?.slice((page - 1) * effectivePageSize, page * effectivePageSize) ?? null);
  const goToPage = (n: number) => {
    const next = Math.min(Math.max(1, n), pages);
    if (pagination) pagination.onPageChange(next);
    else setPage(next);
  };
  const hasChips = !!filters && filters.length > 1;
  const showSearch = !!onSearch || !!searchKeys?.length;

  const allCols = [
    ...columns,
    // actions column, always last
    ...(actions || onRowClick
      ? [
          {
            key: '__actions',
            header: '',
            width: '36px',
            render: (row: T) => <RowMenu row={row} actions={actions} onRowClick={onRowClick} />,
          },
        ]
      : []),
  ];

  return (
    <div className="overflow-hidden rounded-card border border-line bg-white shadow-c1">
      {/* ── toolbar ── */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-[#FAFBFD] px-3 py-2">
        {/* filter chips */}
        {hasChips && (
          <div className="-mx-1 flex max-w-full items-center gap-1 overflow-x-auto px-1">
            {filters!.map((f) => (
              <button
                key={f.value}
                onClick={() => {
                  onFilterChange?.(f.value);
                  setPage(1);
                }}
                className={`shrink-0 whitespace-nowrap rounded-[3px] px-2.5 py-1 text-[10.5px] font-bold transition-colors ${
                  activeFilter === f.value
                    ? 'bg-brand-600 text-white'
                    : 'border border-line bg-white text-ink-2 hover:text-ink'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
        {/* search, full width on a phone unless the chips already took the row.
 Only rendered when the page actually wired a search, so the toolbar
 never shows a field that cannot do anything. */}
        {showSearch && (
          <SearchInput
            value={q}
            onChange={handleSearch}
            className={`sm:ml-auto sm:w-auto ${hasChips ? 'w-full' : 'w-full flex-1 sm:flex-none'}`}
          />
        )}
        {toolbarRight}
        {onRefresh && (
          <button
            onClick={onRefresh}
            aria-label="Refresh"
            className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[3px] border border-line bg-white text-ink-muted hover:text-ink"
          >
            <FiRefreshCw size={11} />
          </button>
        )}
      </div>

      {/* ── table ── */}
      {!slice ? (
        <DataGridSkeleton rows={Math.min(6, pageSize)} cols={allCols.length} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px]">
            <thead>
              <tr className="bg-[#FAFBFD] text-left text-[9.5px] font-extrabold uppercase tracking-wider text-ink-muted">
                {allCols.map((col) => (
                  <th
                    key={col.key}
                    className="border-b border-line px-3 py-2 whitespace-nowrap"
                    style={col.width ? { width: col.width } : undefined}
                  >
                    {col.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slice.length === 0 ? (
                <tr>
                  <td
                    colSpan={allCols.length}
                    className="px-3 py-10 text-center text-[12px] text-ink-muted"
                  >
                    {q.trim() ? 'No records match your search' : (empty ?? 'No records')}
                  </td>
                </tr>
              ) : (
                slice.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => onRowClick?.(row)}
                    className={`border-b border-line-2 text-[12px] transition-colors last:border-none ${
                      onRowClick ? 'cursor-pointer hover:bg-[#F5F8FE]' : ''
                    }`}
                  >
                    {allCols.map((col) => (
                      <td key={col.key} className="px-3 py-2.5">
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* ── pagination ── */}
      {total > effectivePageSize && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-[#FAFBFD] px-3 py-2">
          <span className="text-[10.5px] text-ink-muted">
            {(currentPage - 1) * effectivePageSize + 1} to{' '}
            {Math.min(currentPage * effectivePageSize, total)} of {total}
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => goToPage(currentPage - 1)}
              disabled={currentPage === 1}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] border border-line bg-white text-ink-muted disabled:opacity-40 hover:text-ink"
            >
              <FiChevronLeft size={12} />
            </button>
            {Array.from({ length: Math.min(pages, 7) }, (_, i) => {
              const n =
                pages <= 7
                  ? i + 1
                  : currentPage <= 4
                    ? i + 1
                    : currentPage >= pages - 3
                      ? pages - 6 + i
                      : currentPage - 3 + i;
              return (
                <button
                  key={n}
                  onClick={() => goToPage(n)}
                  className={`flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-[3px] px-1 text-[10.5px] font-bold ${
                    n === currentPage
                      ? 'bg-brand-600 text-white'
                      : 'border border-line bg-white text-ink-2 hover:text-ink'
                  }`}
                >
                  {n}
                </button>
              );
            })}
            <button
              onClick={() => goToPage(currentPage + 1)}
              disabled={currentPage === pages}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] border border-line bg-white text-ink-muted disabled:opacity-40 hover:text-ink"
            >
              <FiChevronRight size={12} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Drawer, smooth slide-over for lightweight info ─────────────────────────

export function Drawer({
  open,
  onClose,
  title,
  sub,
  children,
  width = 420,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  sub?: string;
  children: ReactNode;
  width?: number;
}) {
  // trap body scroll while open
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <>
      {/* backdrop */}
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-[#0D1426]/30 backdrop-blur-[2px] transition-opacity duration-200 ${
          open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />
      {/* panel */}
      <aside
        style={{ width, maxWidth: '100vw' }}
        className={`fixed right-0 top-0 z-50 flex h-full flex-col border-l border-line bg-white shadow-[-20px_0_48px_rgba(15,17,21,0.10)] transition-transform duration-200 ease-out ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* header */}
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
          <div className="min-w-0">
            <h3 className="font-display text-[15px] font-bold leading-tight text-ink">{title}</h3>
            {sub && <p className="mt-0.5 text-[11px] text-ink-muted">{sub}</p>}
          </div>
          <button
            onClick={onClose}
            className="ml-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-[3px] border border-line text-ink-muted hover:bg-surface hover:text-ink"
          >
            <FiX size={13} />
          </button>
        </div>
        {/* scrollable body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>
      </aside>
    </>
  );
}

export function PageTabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: string; label: string }>;
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <div className="flex w-max gap-5 border-b border-line">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => onChange(tab.id)}
            className={`-mb-px whitespace-nowrap border-b-2 pb-2.5 text-[12.5px] font-semibold transition-colors ${active === tab.id ? 'border-brand-500 text-brand-600' : 'border-transparent text-ink-muted hover:text-ink'}`}
          >
            {tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── ConfirmDialog, destructive action gate ───────────────────────────────

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  body,
  confirmLabel = 'Confirm',
  danger = false,
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  body: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0D1426]/40 p-4 backdrop-blur-[2px] sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm overflow-hidden rounded-[4px] border border-line bg-white shadow-[0_8px_32px_rgba(0,0,0,0.18)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="band">
          <span className="t">{title}</span>
          <button onClick={onClose} className="ml-auto text-ink-muted hover:text-ink">
            <FiX size={13} />
          </button>
        </div>
        <div className="px-4 py-4">
          <p className="text-[12.5px] leading-relaxed text-ink-2">{body}</p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Pill tone="ghost" onClick={onClose}>
              Cancel
            </Pill>
            <Pill tone={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>
              {busy ? 'Working…' : confirmLabel}
            </Pill>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────── Auth primitives ───────────────────────────

/**
 * Wordmark lockup, gold K + UMVWA, with the letterspaced FINANCE line and its
 * two hairline dashes underneath. Real type, not an image: nothing sits behind
 * it, so it stays crisp on the blue brand panel and on white alike.
 */
function Lockup({
  tone = 'dark',
  size = 'md',
}: {
  tone?: 'light' | 'dark';
  size?: 'sm' | 'md' | 'lg';
}) {
  const wordSize = size === 'lg' ? 'text-[34px]' : size === 'sm' ? 'text-[19px]' : 'text-[26px]';
  const finSize =
    size === 'lg'
      ? 'text-[11px] tracking-[0.62em]'
      : size === 'sm'
        ? 'text-[8px] tracking-[0.5em]'
        : 'text-[9.5px] tracking-[0.56em]';
  const ruleWidth = size === 'lg' ? 'w-9' : size === 'sm' ? 'w-4' : 'w-6';
  const wordColor = tone === 'light' ? 'text-white' : 'text-ink';

  return (
    <div
      className="flex shrink-0 flex-col items-start gap-1.5"
      role="img"
      aria-label="Kumvwa Finance"
    >
      <div
        className={`font-display ${wordSize} font-extrabold uppercase leading-none tracking-[-0.01em]`}
      >
        <span className="text-gold-500">K</span>
        <span className={wordColor}>UMVWA</span>
      </div>
      <div className={`flex items-center gap-2 ${finSize} font-bold uppercase leading-none`}>
        <span className={`h-px ${ruleWidth} bg-gold-500/70`} />
        <span className="text-gold-500">Finance</span>
        <span className={`h-px ${ruleWidth} bg-gold-500/70`} />
      </div>
    </div>
  );
}

/**
 * Full-page split auth layout, the brand dome on the left, one centred form
 * column on the right. Mobile drops the dome and keeps the mark in the header.
 */
/** Decorative console artwork for the brand panel, purely ornamental. */
function AuthArtwork() {
  return (
    <svg viewBox="0 0 340 280" fill="none" aria-hidden="true" className="w-full max-w-[300px]">
      <defs>
        <linearGradient id="aCard" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.04" />
        </linearGradient>
        <linearGradient id="aBar" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.7" />
        </linearGradient>
        <linearGradient id="aGold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="100%" stopColor="#F5B400" />
        </linearGradient>
      </defs>

      {/* halo */}
      <circle cx="170" cy="140" r="116" fill="#FFFFFF" fillOpacity="0.05" />

      {/* back sheet */}
      <g transform="rotate(-7 170 140)">
        <rect
          x="88"
          y="44"
          width="164"
          height="108"
          rx="16"
          fill="url(#aCard)"
          stroke="#FFFFFF"
          strokeOpacity="0.16"
        />
      </g>

      {/* front sheet */}
      <g transform="rotate(4 170 152)">
        <rect
          x="70"
          y="96"
          width="196"
          height="126"
          rx="18"
          fill="#FFFFFF"
          fillOpacity="0.14"
          stroke="#FFFFFF"
          strokeOpacity="0.3"
        />
        <circle cx="88" cy="114" r="3" fill="#FDE68A" />
        <circle cx="98" cy="114" r="3" fill="#FFFFFF" fillOpacity="0.5" />
        <circle cx="108" cy="114" r="3" fill="#FFFFFF" fillOpacity="0.28" />

        <rect x="90" y="170" width="18" height="32" rx="5" fill="url(#aBar)" />
        <rect x="116" y="152" width="18" height="50" rx="5" fill="url(#aBar)" />
        <rect x="142" y="134" width="18" height="68" rx="5" fill="url(#aBar)" />
        <rect x="168" y="112" width="18" height="90" rx="5" fill="url(#aGold)" />

        <path
          d="M92 152 L118 136 L144 118 L170 98"
          stroke="#FDE68A"
          strokeOpacity="0.9"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="170" cy="98" r="4.5" fill="#FDE68A" />

        <rect x="200" y="132" width="48" height="6" rx="3" fill="#FFFFFF" fillOpacity="0.35" />
        <rect x="200" y="146" width="34" height="6" rx="3" fill="#FFFFFF" fillOpacity="0.20" />
        <rect x="200" y="160" width="42" height="6" rx="3" fill="#FFFFFF" fillOpacity="0.20" />
      </g>

      {/* kwacha coins */}
      <g transform="rotate(-6 262 188)">
        <ellipse cx="262" cy="198" rx="30" ry="10" fill="url(#aGold)" />
        <ellipse cx="262" cy="190" rx="30" ry="10" fill="#FDE68A" />
        <ellipse cx="262" cy="182" rx="30" ry="10" fill="url(#aGold)" />
        <path
          d="M250 182h24"
          stroke="#8A5A00"
          strokeOpacity="0.35"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>

      {/* verified badge */}
      <g>
        <circle
          cx="86"
          cy="214"
          r="25"
          fill="#FFFFFF"
          fillOpacity="0.10"
          stroke="#FFFFFF"
          strokeOpacity="0.25"
        />
        <path
          d="M74 214l8 8 16-18"
          stroke="#86EFAC"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>

      {/* sparkles */}
      <path d="M302 92l3 8 8 3-8 3-3 8-3-8-8-3 8-3 3-8z" fill="#FDE68A" fillOpacity="0.9" />
      <circle cx="56" cy="86" r="3" fill="#FFFFFF" fillOpacity="0.35" />
      <circle cx="312" cy="152" r="2.5" fill="#FFFFFF" fillOpacity="0.3" />
    </svg>
  );
}

/**
 * Full-page split auth layout, the brand dome on the left, one centred form
 * column on the right. Neither pane scrolls on its own: the page fits when it
 * can, and falls back to the browser's own scroll when it cannot.
 */
export function AuthLayout({
  banner,
  children,
}: {
  banner: { title: ReactNode; sub: string };
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-[100dvh] flex-col bg-white lg:h-[100dvh] lg:flex-row lg:overflow-hidden">
      {/* ── contact bar ── */}
      <div className="fixed inset-x-0 top-0 z-50 flex h-8 items-center gap-4 border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 text-[11px] font-medium text-[#475569]">
        <span className="mr-1 font-bold text-[#1E3A5F]">Contact us:</span>
        <a
          href="mailto:support@kumvwa.co.zm"
          className="flex items-center gap-1.5 transition-colors hover:text-[#1A4FBF]"
        >
          <FiMail size={11} className="text-[#1A4FBF]" />
          support@kumvwa.co.zm
        </a>
        <span className="text-[#CBD5E1]">·</span>
        <a
          href="https://wa.me/260971234567"
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 transition-colors hover:text-[#128C7E]"
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="#25D366" aria-hidden="true">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
          </svg>
          +260 97 123 4567
        </a>
      </div>
      {/* ── brand panel ── */}
      <aside
        className="relative hidden w-[46%] max-w-[620px] flex-col overflow-hidden p-8 pt-16 text-white lg:flex xl:p-12 xl:pt-16"
        style={{
          background: 'linear-gradient(158deg,#3B72EC 0%,#2E63E6 52%,#123A93 100%)',
        }}
      >
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(680px 420px at 84% -10%,rgba(255,255,255,.16),transparent 70%)',
          }}
        />
        <Lockup tone="light" size="lg" />
        <div className="relative flex min-h-0 flex-1 items-center justify-center py-4">
          <AuthArtwork />
        </div>
        <div className="relative max-w-[430px]">
          <h2 className="text-[30px] font-semibold leading-[1.2] tracking-[-0.2px]">
            {banner.title}
          </h2>
          <p className="mt-3.5 max-w-[400px] text-[15px] leading-[1.65] text-white/80">
            {banner.sub}
          </p>
        </div>
      </aside>

      {/* ── form panel ── */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex items-center px-6 pt-14 lg:hidden">
          <Lockup size="sm" />
        </header>
        <div className="no-scrollbar flex flex-1 overflow-y-auto px-6 py-6 sm:px-10 lg:py-4 lg:pt-16">
          <div className="m-auto w-full max-w-[400px]">{children}</div>
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-6 py-2.5 text-[11px] text-ink-muted sm:px-10">
          <span className="flex items-center gap-1.5">
            <FiLock size={10} />© {new Date().getFullYear()} Kumvwa Finance
          </span>
          <span className="flex items-center gap-4">
            <a
              href={`${import.meta.env.VITE_API_URL ?? 'http://localhost:8080/api/v1'}/terms/platform/terms/pdf`}
              target="_blank"
              rel="noreferrer"
              className="transition-colors hover:text-ink"
            >
              Terms
            </a>
            <a
              href={`${import.meta.env.VITE_API_URL ?? 'http://localhost:8080/api/v1'}/terms/platform/privacy/pdf`}
              target="_blank"
              rel="noreferrer"
              className="transition-colors hover:text-ink"
            >
              Privacy
            </a>
          </span>
        </footer>
      </main>
    </div>
  );
}

// ─────────────────────────── Auth form primitives ───────────────────────────

/** Control shell shared by every auth input: 44dp, 11dp radius, brand focus ring. */
export const authInput =
  'h-[38px] w-full rounded-input border border-line bg-white px-3.5 text-[14px] text-[#3A4050] outline-none placeholder:text-[#9CA3AF] disabled:cursor-not-allowed disabled:bg-surface';

/** Error treatment — the border only, because focus never changes colours. */
export const authInputBad = ' border-danger-500';

/**
 * Label + control + one message slot. Errors and hints share the slot, so a
 * field never changes height when it turns red.
 */
export function AuthField({
  id,
  label,
  optional = false,
  error,
  hint,
  right,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  error?: string;
  hint?: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mb-1.5">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13.5px] font-medium text-ink-2">
          {label}
          {optional && <span className="ml-1 font-normal text-ink-muted">optional</span>}
        </label>
        {right}
      </div>
      {children}
      {error ? (
        <p className="mt-1.5 text-[12.5px] font-medium text-danger-500">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-[12.5px] text-[#6B7280]">{hint}</p>
      ) : null}
    </div>
  );
}

/** Full-width primary action for auth screens. */
export function AuthButton({
  label,
  busy = false,
  busyLabel,
  disabled = false,
  type = 'submit',
  onClick,
}: {
  label: string;
  busy?: boolean;
  busyLabel?: string;
  disabled?: boolean;
  type?: 'submit' | 'button';
  onClick?: () => void;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      className="mt-1 flex h-10 w-full items-center justify-center gap-2 rounded-btn bg-brand-600 text-[14px] font-semibold text-white shadow-[0_8px_20px_-10px_rgba(26,79,191,0.6)] transition-colors hover:bg-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40 disabled:cursor-not-allowed disabled:bg-brand-600/50 disabled:shadow-none"
    >
      {busy && (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
      )}
      {busy ? (busyLabel ?? `${label}…`) : label}
    </button>
  );
}

/** Screen heading on auth pages — Poppins 800 in brand navy, like the app splash. */
export const authTitle = 'text-[30px] font-semibold leading-[1.2] tracking-[-0.2px] text-brand-600';

/** Supporting line under [authTitle] — regular weight, darker grey. */
export const authSub = 'mt-2.5 text-[15px] font-normal leading-[1.65] text-[#4B5563]';

/**
 * Bare auth page: no brand panel, just one wide, white form sheet centred on
 * the surface. Used by registration, where the form is the whole job.
 */
export function AuthPlainLayout({
  children,
  action,
}: {
  children: ReactNode;
  /** Top-right slot — usually the "Already registered? Sign in" link. */
  action?: ReactNode;
}) {
  const apiBase = import.meta.env.VITE_API_URL ?? 'http://localhost:8080/api/v1';
  return (
    <div className="flex min-h-[100dvh] flex-col bg-surface">
      {/* ── contact bar ── */}
      <div className="fixed inset-x-0 top-0 z-50 flex h-8 items-center gap-4 border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 text-[11px] font-medium text-[#475569]">
        <span className="mr-1 font-bold text-[#1E3A5F]">Contact us:</span>
        <a
          href="mailto:support@kumvwa.co.zm"
          className="flex items-center gap-1.5 transition-colors hover:text-[#1A4FBF]"
        >
          <FiMail size={11} className="text-[#1A4FBF]" />
          support@kumvwa.co.zm
        </a>
        <span className="text-[#CBD5E1]">·</span>
        <a
          href="https://wa.me/260971234567"
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 transition-colors hover:text-[#128C7E]"
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="#25D366" aria-hidden="true">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
          </svg>
          +260 97 123 4567
        </a>
      </div>
      <header className="flex items-center justify-between gap-4 px-6 pt-10 pb-2 sm:px-8">
        <Lockup size="sm" />
        {action}
      </header>
      <div className="flex flex-1 flex-col items-center justify-center px-5 pb-5">
        <div className="w-[80%] max-w-[840px]">{children}</div>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-6 py-2 text-[11px] text-ink-muted sm:px-8">
        <span className="flex items-center gap-1.5">
          <FiLock size={10} />© {new Date().getFullYear()} Kumvwa Finance · support@kumvwa.co.zm
        </span>
        <span className="flex items-center gap-4">
          <a
            href={`${apiBase}/terms/platform/terms/pdf`}
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-ink"
          >
            Terms
          </a>
          <a
            href={`${apiBase}/terms/platform/privacy/pdf`}
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-ink"
          >
            Privacy
          </a>
        </span>
      </footer>
    </div>
  );
}

/** Inline text action (forgot password, resend, back). */
export function AuthLink({
  onClick,
  children,
  className = '',
}: {
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-[13px] font-medium text-brand-600 transition-colors hover:text-brand-900 hover:underline ${className}`}
    >
      {children}
    </button>
  );
}

/** 3-step stepper used across auth flows. */
export function AuthStepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <div className="mb-2.5 flex max-w-[430px] items-center gap-2">
      {steps.map((label, i) => {
        const done = i < current;
        const now = i === current;
        return (
          <Fragment key={label}>
            {i > 0 && (
              <div
                className={`h-px min-w-[10px] flex-1 ${done ? 'bg-brand-500' : 'bg-[#C9D2E2]'}`}
              />
            )}
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9.5px] font-bold ${
                done
                  ? 'bg-brand-50 text-brand-600 ring-1 ring-brand-100'
                  : now
                    ? 'bg-brand-600 text-white'
                    : 'bg-surface text-ink-muted ring-1 ring-line'
              }`}
            >
              {done ? <FiCheck className="h-2.5 w-2.5" /> : i + 1}
            </span>
            <span
              className={`hidden whitespace-nowrap text-[11.5px] font-semibold sm:block ${
                now ? 'text-ink' : 'text-ink-muted'
              }`}
            >
              {label}
            </span>
          </Fragment>
        );
      })}
    </div>
  );
}

/** 6-box OTP input — auto-advance, backspace, paste. */
export function OtpInput({
  value,
  onChange,
  error = false,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: boolean;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  /**
   * Removes one digit and keeps focus in the group.
   *
   * A controlled box re-renders from `value`, so a deletion only sticks if the
   * parent value is shortened — letting the browser blank the input without
   * telling the parent put the digit straight back.
   */
  function clearAt(index: number) {
    const next = value.slice(0, index) + value.slice(index + 1);
    onChange(next);
    const focus = Math.max(0, Math.min(index, next.length));
    refs.current[focus]?.focus();
  }

  return (
    <div className="my-3 flex gap-2">
      {Array.from({ length: 6 }).map((_, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1}`}
          aria-invalid={error}
          maxLength={1}
          value={value[i] ?? ''}
          className={`h-11 w-0 min-w-0 flex-1 rounded-input border bg-white text-center font-display text-[16px] font-bold text-ink outline-none ${
            error ? 'border-danger-500' : 'border-line'
          }`}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '');
            // Empty means Backspace/Delete was pressed on a filled box.
            if (!digits) {
              clearAt(i);
              return;
            }
            onChange((value.slice(0, i) + digits + value.slice(i + 1)).slice(0, 6));
            if (i < 5) refs.current[i + 1]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !value[i] && i > 0) {
              e.preventDefault();
              clearAt(i - 1);
            }
          }}
          onPaste={(e) => {
            e.preventDefault();
            const t = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
            if (t) {
              onChange(t);
              refs.current[Math.min(t.length, 5)]?.focus();
            }
          }}
        />
      ))}
    </div>
  );
}
