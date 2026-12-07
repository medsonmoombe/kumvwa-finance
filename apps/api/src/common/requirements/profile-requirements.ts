/**
 * Lender-defined profile requirements.
 *
 * A lender decides what a borrower must have on file before applying to them.
 * The catalogue below is the only vocabulary the console can configure — a
 * lender cannot invent a field the app has no screen for, and the same list
 * drives the borrower's checklist, the server-side check and the console
 * editor, so all three can never disagree.
 *
 * Invited borrowers sign up with a name and phone only. Everything else is
 * asked for at the point a lender actually needs it (when applying), not at
 * login.
 */

export interface RequirementField {
  key: string;
  label: string;
  /** What a lender gets when they have never configured anything. */
  defaultRequired: boolean;
  /** Shown under the toggle in the console. */
  hint: string;
}

export const REQUIREMENT_KINDS = [
  'text',
  'number',
  'date',
  'yes_no',
  'file',
] as const;

export type RequirementKind = (typeof REQUIREMENT_KINDS)[number];

export const PROFILE_REQUIREMENT_FIELDS: readonly RequirementField[] = [
  {
    key: 'email',
    label: 'Email address',
    defaultRequired: true,
    hint: 'Needed for statements and receipts.',
  },
  {
    key: 'employment',
    label: 'Employment status',
    defaultRequired: true,
    hint: 'Formal, self-employed, farming, informal or other.',
  },
  {
    key: 'education',
    label: 'Education level',
    defaultRequired: true,
    hint: 'Highest level completed.',
  },
  {
    key: 'income',
    label: 'Income range',
    defaultRequired: true,
    hint: 'Monthly income band, not an exact figure.',
  },
  {
    key: 'next_of_kin',
    label: 'Next of kin',
    defaultRequired: true,
    hint: 'Two contacts, with different phone numbers.',
  },
  {
    key: 'nrc',
    label: 'NRC number',
    // Identity is required unless a lender explicitly waives it: a loan book
    // without a verified NRC is the one thing a lender cannot defend later.
    defaultRequired: true,
    hint: 'Identity number, checked against the card photo.',
  },
  {
    key: 'date_of_birth',
    label: 'Date of birth',
    defaultRequired: false,
    hint: 'Used for age limits in your credit policy.',
  },
  {
    key: 'address',
    label: 'Home address',
    defaultRequired: false,
    hint: 'Where the borrower can be found.',
  },
  {
    key: 'nrc_photo',
    label: 'NRC photos (both sides)',
    defaultRequired: false,
    hint: 'Front and back of the National Registration Card.',
  },
] as const;

export type RequirementKey = (typeof PROFILE_REQUIREMENT_FIELDS)[number]['key'];

const BY_KEY = new Map(PROFILE_REQUIREMENT_FIELDS.map((f) => [f.key, f]));

export function isRequirementKey(value: string): value is RequirementKey {
  return BY_KEY.has(value);
}

export function requirementLabel(key: string): string {
  return BY_KEY.get(key as RequirementKey)?.label ?? key;
}

/** The profile columns a requirement is judged against. */
export interface RequirementProfile {
  email: string | null;
  nrcHash: string | null;
  dob: Date | null;
  address: string | null;
  employmentStatus: string | null;
  educationLevel: string | null;
  incomeBand: string | null;
  kinName: string | null;
  kinPhone: string | null;
  kin2Name: string | null;
  kin2Phone: string | null;
  nrcPhotoFileId: string | null;
  nrcBackPhotoFileId: string | null;
}

/** Whether the borrower already has what this requirement asks for. */
export function hasRequirement(key: RequirementKey, p: RequirementProfile): boolean {
  switch (key) {
    case 'email':
      return !!p.email;
    case 'employment':
      return !!p.employmentStatus;
    case 'education':
      return !!p.educationLevel;
    case 'income':
      return !!p.incomeBand;
    case 'next_of_kin':
      return !!(p.kinName && p.kinPhone && p.kin2Name && p.kin2Phone);
    case 'nrc':
      return !!p.nrcHash;
    case 'date_of_birth':
      return !!p.dob;
    case 'address':
      return !!p.address;
    case 'nrc_photo':
      return !!(p.nrcPhotoFileId && p.nrcBackPhotoFileId);
    default:
      return false;
  }
}

export interface StoredRequirement {
  field: string;
  required: boolean;
  note: string | null;
  /** Set for lender-defined fields. */
  label?: string | null;
  /** True when `field` is the lender's own slug. */
  custom?: boolean;
  /** text | number | date | yes_no | file */
  kind?: string;
  sortOrder: number;
}

export interface ResolvedRequirement {
  field: string;
  label: string;
  required: boolean;
  note: string | null;
  custom: boolean;
  kind: string;
  sortOrder: number;
}

/**
 * A lender may add their own field, but only as a stable machine key: lowercase,
 * digits and underscores. Catalogue keys are reserved so a custom field can
 * never shadow a platform field the app already renders.
 */
export function isValidCustomFieldKey(key: string): boolean {
  return /^[a-z][a-z0-9_]{1,39}$/.test(key) && !BY_KEY.has(key);
}

/** Whether one requirement is met, including a lender's own fields. */
export function requirementSatisfied(
  key: string,
  profile: RequirementProfile,
  values: Record<string, string | undefined> = {},
): boolean {
  if (isRequirementKey(key)) return hasRequirement(key, profile);
  return !!values[key]?.trim();
}

/**
 * A lender with no saved rows gets the defaults. Once they save, their rows
 * are the whole answer — a field they switched off is off, not "back to the
 * default", which is what makes the console predictable.
 */
export function resolveRequirements(rows: readonly StoredRequirement[]): ResolvedRequirement[] {
  if (rows.length === 0) {
    return PROFILE_REQUIREMENT_FIELDS.map((f, i) => ({
      field: f.key,
      label: f.label,
      required: f.defaultRequired,
      note: null,
      custom: false,
      kind: 'text',
      sortOrder: i,
    }));
  }
  const byKey = new Map(rows.map((r) => [r.field, r]));
  const known: ResolvedRequirement[] = PROFILE_REQUIREMENT_FIELDS.map((f, i) => {
    const row = byKey.get(f.key);
    return {
      field: f.key,
      label: f.label,
      required: row?.required ?? false,
              note: row?.note ?? null,
        custom: false,
        kind: 'text',
        sortOrder: row?.sortOrder ?? i,
    };
  });
  // Lender-defined fields: never in the catalogue, carried with their own label.
  const custom: ResolvedRequirement[] = rows
    .filter((r) => !BY_KEY.has(r.field) && !!r.label?.trim())
    .map((r) => ({
      field: r.field,
      label: r.label!.trim(),
      required: r.required,
      note: r.note,
      custom: true,
      kind: r.kind ?? 'text',
      sortOrder: r.sortOrder,
    }));

  return [...known, ...custom].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label),
  );
}

/** Missing required fields for one borrower at one lender. */
export function missingRequirements(
  requirements: readonly ResolvedRequirement[],
  profile: RequirementProfile,
  values: Record<string, string | undefined> = {},
): ResolvedRequirement[] {
  return requirements.filter((r) => r.required && !requirementSatisfied(r.field, profile, values));
}
