/// What one lender requires before a borrower may apply to them.
///
/// The server decides what is missing — the app only renders it — so the
/// checklist on the application screen cannot disagree with the check that
/// runs when the application is submitted.
class LenderRequirementField {
  const LenderRequirementField({
    required this.field,
    required this.label,
    required this.required,
    required this.satisfied,
    this.custom = false,
    this.kind = 'text',
    this.note,
  });

  final String field;
  final String label;
  final bool required;
  final bool satisfied;

  /// True when this is the lender's own field, answered by the borrower.
  final bool custom;

  /// text | number | date | yes_no | file. Only meaningful for custom fields.
  final String kind;

  /// The lender's own wording, shown under the field when set.
  final String? note;

  factory LenderRequirementField.fromJson(Map<String, dynamic> j) =>
      LenderRequirementField(
        field: j['field'] as String? ?? '',
        label: j['label'] as String? ?? '',
        required: j['required'] as bool? ?? false,
        satisfied: j['satisfied'] as bool? ?? false,
        custom: j['custom'] as bool? ?? false,
        kind: j['kind'] as String? ?? 'text',
        note: j['note'] as String?,
      );
}

class LenderRequirements {
  const LenderRequirements({
    required this.lenderId,
    required this.lenderName,
    required this.fields,
    required this.missing,
    required this.readyToApply,
  });

  final String lenderId;
  final String lenderName;
  final List<LenderRequirementField> fields;

  /// Field keys the server reports as still missing.
  final List<String> missing;
  final bool readyToApply;

  List<LenderRequirementField> get missingFields =>
      fields.where((f) => f.required && !f.satisfied).toList();

  factory LenderRequirements.fromJson(Map<String, dynamic> j) =>
      LenderRequirements(
        lenderId: j['lenderId'] as String? ?? '',
        lenderName: j['lenderName'] as String? ?? '',
        fields: (j['fields'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(LenderRequirementField.fromJson)
            .toList(),
        missing: (j['missing'] as List<dynamic>? ?? const [])
            .whereType<String>()
            .toList(),
        readyToApply: j['readyToApply'] as bool? ?? true,
      );
}

class BorrowerRequirements {
  const BorrowerRequirements({required this.items});
  final List<LenderRequirements> items;

  static const empty = BorrowerRequirements(items: []);

  LenderRequirements? forLender(String lenderId) {
    for (final item in items) {
      if (item.lenderId == lenderId) return item;
    }
    return null;
  }

  factory BorrowerRequirements.fromJson(Map<String, dynamic> j) =>
      BorrowerRequirements(
        items: (j['items'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(LenderRequirements.fromJson)
            .toList(),
      );
}
