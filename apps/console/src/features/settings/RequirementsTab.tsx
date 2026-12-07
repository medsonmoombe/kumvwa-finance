import { useEffect, useState } from 'react';
import { FiCheck } from 'react-icons/fi';

import { ErrorBox, labelCls } from '../../components/ui';
import { Pill } from '../../components/kit';
import { api, apiError } from '../../lib/api';

/**
 * What a borrower must have on file before applying to THIS lender.
 *
 * Every change that alters the LIST (adding, removing, required, answer type)
 * saves immediately. The old build kept those edits local until a separate
 * Save press, so an added field silently disappeared on refresh.
 */
interface Requirement {
  field: string;
  label: string;
  required: boolean;
  note: string | null;
  sortOrder: number;
  custom?: boolean;
  kind?: string;
}

type Kind = 'text' | 'number' | 'date' | 'yes_no' | 'file';

const KINDS: ReadonlyArray<{ value: Kind; label: string }> = [
  { value: 'text', label: 'Short text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'yes_no', label: 'Yes or no' },
  { value: 'file', label: 'File upload' },
];

const HINTS: Record<string, string> = {
  email: 'Needed for statements and receipts.',
  employment: 'Formal, self-employed, farming, informal or other.',
  education: 'Highest level completed.',
  income: 'Monthly income band, not an exact figure.',
  next_of_kin: 'Two contacts, with different phone numbers.',
  nrc: 'Identity number, checked against the card photo.',
  date_of_birth: 'Used for age limits in your credit policy.',
  address: 'Where the borrower can be found.',
  nrc_photo: 'Front and back of the National Registration Card.',
};

const KIND_HINT: Record<Kind, string> = {
  text: 'The borrower types a short answer.',
  number: 'A numeric answer with a number keypad.',
  date: 'A date picker.',
  yes_no: 'A yes or no toggle.',
  file: 'The borrower uploads a photo or PDF (for example a payslip).',
};

/** "Latest payslip" → "latest_payslip" (a stable key the app can store). */
function slugify(label: string): string {
  const slug = label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return /^[a-z]/.test(slug) ? slug : `field_${slug}`;
}

export function RequirementsTab({
  onFlash,
  onError,
}: {
  onFlash: (m: string) => void;
  onError: (m: string) => void;
}) {
  const [items, setItems] = useState<Requirement[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newKind, setNewKind] = useState<Kind>('text');

  useEffect(() => {
    api
      .get<{ items: Requirement[] }>('/tenants/me/profile-requirements')
      .then((r) => setItems(r.data.items))
      .catch(() => setError('Could not load your requirements'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function persist(next: Requirement[], message: string) {
    setSaving(true);
    setError('');
    onError('');
    try {
      const res = await api.put<{ items: Requirement[] }>('/tenants/me/profile-requirements', {
        items: next.map((i, index) => ({
          field: i.field,
          label: i.custom ? i.label : undefined,
          required: i.required,
          note: i.note?.trim() || undefined,
          kind: i.custom ? (i.kind ?? 'text') : undefined,
          sortOrder: index,
        })),
      });
      // Trust the server's list: it is what a refresh will show.
      setItems(res.data.items);
      setDirty(false);
      onFlash(message);
    } catch (e) {
      const msg = apiError(e);
      setError(msg);
      onError(msg);
    } finally {
      setSaving(false);
    }
  }

  if (!items) {
    return (
      <div className="rounded-card border border-line bg-white p-5 text-[12.5px] text-ink-muted">
        Loading requirements…
      </div>
    );
  }

  // Captured after the null check so the handlers below keep the narrowing.
  const rows = items;
  const requiredCount = rows.filter((i) => i.required).length;

  function update(field: string, patch: Partial<Requirement>) {
    setItems((prev) => (prev ?? []).map((i) => (i.field === field ? { ...i, ...patch } : i)));
    setDirty(true);
  }

  function addField() {
    const label = newLabel.trim();
    if (label.length < 2) return;
    const field = slugify(label);
    if (rows.some((i) => i.field === field)) {
      setError('You already have a field with that name');
      return;
    }
    const next: Requirement[] = [
      ...rows,
      {
        field,
        label,
        required: true,
        note: null,
        custom: true,
        kind: newKind,
        sortOrder: rows.length,
      },
    ];
    setNewLabel('');
    setNewKind('text');
    void persist(next, `${label} added and saved`);
  }

  function removeField(field: string) {
    const next = rows.filter((i) => i.field !== field);
    void persist(next, 'Field removed');
  }

  function changeKind(field: string, kind: Kind) {
    const next = rows.map((i) => (i.field === field ? { ...i, kind } : i));
    void persist(next, 'Answer type saved');
  }

  function toggleRequired(field: string, required: boolean) {
    const next = rows.map((i) => (i.field === field ? { ...i, required } : i));
    void persist(next, required ? 'Field is now required' : 'Field is now optional');
  }

  return (
    <div className="overflow-hidden rounded-card border border-line bg-white">
      <div className="band">
        <span className="t">What Borrowers Must Add Before Applying</span>
      </div>
      <div className="p-4">
        <p className="mb-4 max-w-2xl text-[12px] leading-relaxed text-ink-muted">
          Borrowers join with just a name and phone number. Everything you mark as required is
          collected when they apply to you, not at sign-up, so they are never asked for your
          paperwork before they need it. The app shows this list on the application form and refuses
          to submit until it is complete.
        </p>

        <div className="mb-3 flex items-center gap-2 text-[11.5px] font-bold uppercase tracking-wide text-ink-muted">
          {requiredCount} of {items.length} required
          {saving && <span className="font-normal normal-case">· Saving…</span>}
          {!saving && dirty && <span className="font-normal normal-case">· Unsaved edits</span>}
        </div>

        <div className="divide-y divide-line rounded-[3px] border border-line">
          {rows.map((i) => (
            <div key={i.field} className="p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {i.custom ? (
                    <input
                      className="w-full rounded-[3px] border border-line bg-white px-2 py-1 text-[12.5px] font-semibold"
                      value={i.label}
                      maxLength={80}
                      placeholder="What do you need?"
                      onChange={(e) => update(i.field, { label: e.target.value })}
                    />
                  ) : (
                    <div className="text-[12.5px] font-semibold text-ink">{i.label}</div>
                  )}
                  <div className="text-[11px] text-ink-muted">
                    {i.custom ? KIND_HINT[(i.kind ?? 'text') as Kind] : HINTS[i.field] ?? ''}
                  </div>
                </div>
                {i.custom && (
                  <select
                    className="rounded-[3px] border border-line bg-white px-2 py-1 text-[11.5px] font-semibold"
                    value={i.kind ?? 'text'}
                    onChange={(e) => changeKind(i.field, e.target.value as Kind)}
                  >
                    {KINDS.map((k) => (
                      <option key={k.value} value={k.value}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                )}
                {i.custom && (
                  <button
                    type="button"
                    className="text-[11px] font-bold text-red-600 hover:underline"
                    onClick={() => removeField(i.field)}
                  >
                    Remove
                  </button>
                )}
                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] font-bold text-ink-muted">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-brand-600"
                    checked={i.required}
                    onChange={(e) => toggleRequired(i.field, e.target.checked)}
                  />
                  {i.required ? 'Required' : 'Optional'}
                </label>
              </div>
              {i.required && (
                <div className="mt-2">
                  <label className={labelCls}>Your own wording (optional)</label>
                  <input
                    className="w-full rounded-[3px] border border-line bg-white px-3 py-1.5 text-[12px]"
                    value={i.note ?? ''}
                    maxLength={160}
                    placeholder="e.g. Bring the payslip to the branch"
                    onChange={(e) => update(i.field, { note: e.target.value })}
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="mt-3 rounded-[3px] border border-dashed border-line p-3">
          <label className={labelCls}>Add a field of your own</label>
          <div className="flex flex-wrap items-end gap-2">
            <input
              className="min-w-0 flex-1 rounded-[3px] border border-line bg-white px-3 py-1.5 text-[12px]"
              value={newLabel}
              maxLength={80}
              placeholder="e.g. Latest payslip"
              onChange={(e) => setNewLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addField();
                }
              }}
            />
            <select
              className="rounded-[3px] border border-line bg-white px-2 py-1.5 text-[12px] font-semibold"
              value={newKind}
              onChange={(e) => setNewKind(e.target.value as Kind)}
            >
              {KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
            <Pill onClick={addField} disabled={newLabel.trim().length < 2}>
              Add and save
            </Pill>
          </div>
          <p className="mt-2 text-[11px] text-ink-muted">
            {KIND_HINT[newKind]} A payslip is a File upload. Adding saves it straight away.
          </p>
        </div>

        {error && (
          <div className="mt-3">
            <ErrorBox message={error} />
          </div>
        )}

        <div className="mt-4 flex items-center gap-2">
          <Pill
            onClick={() => persist(rows, 'Requirements saved')}
            disabled={saving || !dirty}
          >
            {saving ? (
              'Saving…'
            ) : (
              <>
                <FiCheck className="mr-1 inline" /> Save wording
              </>
            )}
          </Pill>
          <span className="text-[11px] text-ink-muted">
            Required, answer type, adding and removing save immediately. This button saves your
            wording and notes.
          </span>
        </div>
      </div>
    </div>
  );
}
