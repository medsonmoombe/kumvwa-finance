/// One lender's slice of a borrower's record — the borrower's OWN view.
///
/// This is deliberately per lender: the app never merges two lenders' figures
/// into a single score, because that score would be something no lender is
/// entitled to see. Borrowers get the whole picture; lenders get only theirs.
class LenderStanding {
  const LenderStanding({
    required this.lenderId,
    required this.lenderName,
    required this.loans,
    required this.activeLoans,
    required this.clearedLoans,
    required this.borrowed,
    required this.repaid,
    required this.outstanding,
    required this.overdue,
    required this.onTimeRate,
    required this.hasHistory,
    required this.onTimeInstallments,
    required this.judgedInstallments,
    this.nextDueAt,
    this.nextDueAmount = 0,
    this.nextLoanId,
    this.lastPaymentAt,
  });

  final String lenderId;
  final String lenderName;
  final int loans;
  final int activeLoans;
  final int clearedLoans;
  final double borrowed;
  final double repaid;
  final double outstanding;

  /// Amount already past its due date, computed on the server's business date.
  final double overdue;

  /// Amount of the next unpaid installment, whichever loan it belongs to.
  final double nextDueAmount;

  /// The loan the next payment belongs to, so "pay now" can open the right one.
  final String? nextLoanId;

  /// Counts behind [onTimeRate]: "8 of 9 on time" cannot be misread the way a
  /// percentage can, and it cannot flatter a borrower with one lucky payment.
  final int onTimeInstallments;
  final int judgedInstallments;

  /// Share of judged installments settled on time, 0 to 100. Meaningless until
  /// [hasHistory] is true, so callers must not render it as a bad record.
  final double onTimeRate;
  final bool hasHistory;
  final DateTime? nextDueAt;
  final DateTime? lastPaymentAt;

  factory LenderStanding.fromJson(Map<String, dynamic> j) => LenderStanding(
    lenderId: j['lenderId'] as String? ?? '',
    lenderName: j['lenderName'] as String? ?? '',
    loans: (j['loans'] as num?)?.toInt() ?? 0,
    activeLoans: (j['activeLoans'] as num?)?.toInt() ?? 0,
    clearedLoans: (j['clearedLoans'] as num?)?.toInt() ?? 0,
    borrowed: (j['borrowed'] as num?)?.toDouble() ?? 0,
    repaid: (j['repaid'] as num?)?.toDouble() ?? 0,
    outstanding: (j['outstanding'] as num?)?.toDouble() ?? 0,
    overdue: (j['overdue'] as num?)?.toDouble() ?? 0,
    onTimeRate: (j['onTimeRate'] as num?)?.toDouble() ?? 0,
    hasHistory: j['hasHistory'] as bool? ?? false,
    onTimeInstallments: (j['onTimeInstallments'] as num?)?.toInt() ?? 0,
    judgedInstallments: (j['judgedInstallments'] as num?)?.toInt() ?? 0,
    nextDueAt: DateTime.tryParse(j['nextDueAt'] as String? ?? ''),
    nextDueAmount: (j['nextDueAmount'] as num?)?.toDouble() ?? 0,
    nextLoanId: j['nextDueLoanId'] as String?,
    lastPaymentAt: DateTime.tryParse(j['lastPaymentAt'] as String? ?? ''),
  );
}

/// The borrower's whole book, plus totals across every lender.
class BorrowerStanding {
  const BorrowerStanding({
    required this.items,
    required this.lenders,
    required this.borrowed,
    required this.repaid,
    required this.outstanding,
    this.overdue = 0,
    this.activeLoans = 0,
    this.nextDueAt,
    this.nextDueAmount = 0,
    this.nextDueLenderName,
    this.nextLoanId,
  });

  final List<LenderStanding> items;
  final int lenders;
  final double borrowed;
  final double repaid;
  final double outstanding;

  /// Everything past due, across lenders. Served by the API so the phone never
  /// disagrees with what a lender's own dashboard shows.
  final double overdue;
  final int activeLoans;
  final DateTime? nextDueAt;
  final double nextDueAmount;
  final String? nextDueLenderName;
  final String? nextLoanId;

  static const empty = BorrowerStanding(
    items: [],
    lenders: 0,
    borrowed: 0,
    repaid: 0,
    outstanding: 0,
  );

  bool get isEmpty => items.isEmpty;

  factory BorrowerStanding.fromJson(Map<String, dynamic> d) {
    final raw = d['items'] as List<dynamic>? ?? const [];
    final totals = d['totals'] as Map<String, dynamic>? ?? const {};
    return BorrowerStanding(
      items: raw
          .whereType<Map<String, dynamic>>()
          .map(LenderStanding.fromJson)
          .toList(),
      lenders: (totals['lenders'] as num?)?.toInt() ?? raw.length,
      borrowed: (totals['borrowed'] as num?)?.toDouble() ?? 0,
      repaid: (totals['repaid'] as num?)?.toDouble() ?? 0,
      outstanding: (totals['outstanding'] as num?)?.toDouble() ?? 0,
      overdue: (totals['overdue'] as num?)?.toDouble() ?? 0,
      activeLoans: (totals['activeLoans'] as num?)?.toInt() ?? 0,
      nextDueAt: DateTime.tryParse(totals['nextDueAt'] as String? ?? ''),
      nextDueAmount: (totals['nextDueAmount'] as num?)?.toDouble() ?? 0,
      nextDueLenderName: totals['nextDueLenderName'] as String?,
      nextLoanId: totals['nextDueLoanId'] as String?,
    );
  }
}
