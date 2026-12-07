import {
  hasRequirement,
  missingRequirements,
  resolveRequirements,
  type RequirementProfile,
} from './profile-requirements';

const EMPTY: RequirementProfile = {
  email: null,
  nrcHash: null,
  dob: null,
  address: null,
  employmentStatus: null,
  educationLevel: null,
  incomeBand: null,
  kinName: null,
  kinPhone: null,
  kin2Name: null,
  kin2Phone: null,
  nrcPhotoFileId: null,
  nrcBackPhotoFileId: null,
};

const FULL: RequirementProfile = {
  email: 'a@b.zm',
  nrcHash: 'hash',
  dob: new Date('1997-03-03'),
  address: 'Plot 12, Kabwata',
  employmentStatus: 'formal_employment',
  educationLevel: 'degree',
  incomeBand: 'b3001_6000',
  kinName: 'Jane Doe',
  kinPhone: '0965000001',
  kin2Name: 'John Doe',
  kin2Phone: '0975000002',
  nrcPhotoFileId: 'f1',
  nrcBackPhotoFileId: 'f2',
};

describe('profile requirements', () => {
  it('gives an unconfigured lender the platform defaults', () => {
    const resolved = resolveRequirements([]);
    const required = resolved.filter((r) => r.required).map((r) => r.field);

    expect(required).toEqual(['email', 'employment', 'education', 'income', 'next_of_kin', 'nrc']);
    // The NRC is required by default; the photos and the rest stay optional
    // until a lender asks for them.
    expect(required).toContain('nrc');
    expect(required).not.toContain('nrc_photo');
    expect(required).not.toContain('address');
  });

  it('treats saved rows as the whole answer, so a switched-off field stays off', () => {
    const resolved = resolveRequirements([
      { field: 'email', required: false, note: null, sortOrder: 0 },
      { field: 'nrc', required: true, note: 'Bring the card', sortOrder: 1 },
    ]);

    expect(resolved.find((r) => r.field === 'email')?.required).toBe(false);
    // Not stored at all → off, not "back to the default".
    expect(resolved.find((r) => r.field === 'income')?.required).toBe(false);
    expect(resolved.find((r) => r.field === 'nrc')?.required).toBe(true);
    expect(resolved.find((r) => r.field === 'nrc')?.note).toBe('Bring the card');
  });

  it('reports exactly the required fields the borrower has not filled', () => {
    const resolved = resolveRequirements([
      { field: 'email', required: true, note: null, sortOrder: 0 },
      { field: 'next_of_kin', required: true, note: null, sortOrder: 1 },
      { field: 'nrc', required: true, note: null, sortOrder: 2 },
    ]);

    const missing = missingRequirements(resolved, EMPTY).map((m) => m.field);
    expect(missing).toEqual(['email', 'next_of_kin', 'nrc']);

    expect(missingRequirements(resolved, { ...FULL, kin2Phone: null }).map((m) => m.field)).toEqual(
      ['next_of_kin'],
    );
    expect(missingRequirements(resolved, FULL)).toEqual([]);
  });

  it('carries a lender own field with its label and answer', () => {
    const resolved = resolveRequirements([
      {
        field: 'payslip',
        label: 'Latest payslip',
        required: true,
        note: 'Upload it at the branch',
        sortOrder: 0,
      },
    ]);
    const custom = resolved.find((r) => r.field === 'payslip')!;
    expect(custom.label).toBe('Latest payslip');
    expect(custom.custom).toBe(true);

    expect(missingRequirements(resolved, FULL, {}).map((m) => m.field)).toEqual(['payslip']);
    expect(missingRequirements(resolved, FULL, { payslip: ' March ' }).map((m) => m.field)).toEqual(
      [],
    );
  });

  it('counts an NRC photo requirement as met only with both sides', () => {
    expect(hasRequirement('nrc_photo', { ...FULL, nrcBackPhotoFileId: null })).toBe(false);
    expect(hasRequirement('nrc_photo', FULL)).toBe(true);
  });
});
