import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/features/clients/data/clients_repository.dart';
import 'package:kumvwa_finance/features/clients/domain/lender_standing.dart';
import 'package:kumvwa_finance/features/loans/data/loans_repository.dart';
import 'package:kumvwa_finance/features/loans/domain/loan.dart';
import 'package:kumvwa_finance/features/loans/presentation/widgets/pay_sheet.dart';

/// "Your lenders" — the borrower's standing with each lender they are linked
/// to, plus one summary card across all of them.
///
/// Renders nothing until there is at least one lender, so a brand-new borrower
/// never sees an empty shell.
///
/// Every number here is served by the API. The phone sorts and formats; it does
/// not add up balances or decide what is overdue, so the borrower's screen can
/// never disagree with the lender's.
///
/// Deliberately no combined score and no cross-lender average: a 94% with one
/// lender and a 61% with another do not make a 77% borrower. Only the platform
/// aggregates (Kumvwa-360), and that is never surfaced here.
class LenderStandingSection extends ConsumerWidget {
  const LenderStandingSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(borrowerStandingProvider).valueOrNull;
    if (data == null || data.isEmpty) return const SizedBox.shrink();

    // The next payment lives on one specific loan, so "pay now" opens that
    // loan's sheet rather than guessing which lender the money belongs to.
    Loan? payable;
    if (data.nextLoanId != null) {
      for (final l
          in ref.watch(clientLoansProvider).valueOrNull ?? const <Loan>[]) {
        if (l.id == data.nextLoanId) {
          payable = l;
          break;
        }
      }
    }
    final loan = payable;
    final onPay = loan == null || loan.nextInstallment == null
        ? null
        : () => showPaySheet(context, ref, loan);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Text('YOUR LENDERS', style: AppText.eyebrow),
            const Spacer(),
            Text(
              data.lenders == 1 ? '1 lender' : '${data.lenders} lenders',
              style: AppText.caption.copyWith(color: AppColors.muted),
            ),
          ],
        ),
        const SizedBox(height: 8),
        _TotalsCard(data: data, onPay: onPay),
        const SizedBox(height: 10),
        _LenderSummary(data: data),
      ],
    );
  }
}

/// A compact view of the lender book: the three lenders that need attention,
/// then a single count for everyone else. A borrower with a hundred lenders
/// must not get a hundred tall cards on their home screen.
class _LenderSummary extends StatelessWidget {
  const _LenderSummary({required this.data});

  final BorrowerStanding data;

  static const _maxRows = 3;

  @override
  Widget build(BuildContext context) {
    final sorted = [...data.items]..sort(_byUrgency);
    final active = sorted
        .where((l) => l.outstanding > 0 || l.activeLoans > 0 || l.overdue > 0)
        .toList();
    final shown = active.take(_maxRows).toList();
    final settledCount = data.items.length - active.length;
    final hidden = data.lenders - shown.length;

    return Container(
      decoration: BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.line),
      ),
      child: Column(
        children: [
          if (shown.isEmpty)
            _AllSettledRow(lenderCount: data.lenders)
          else
            for (var i = 0; i < shown.length; i++) ...[
              _CompactLenderRow(standing: shown[i]),
              if (i < shown.length - 1)
                const Divider(height: 1, color: AppColors.line2),
            ],
          if (active.isNotEmpty && settledCount > 0) ...[
            const Divider(height: 1, color: AppColors.line2),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              child: Row(
                children: [
                  const Icon(
                    Icons.check_circle_outline_rounded,
                    size: 14,
                    color: AppColors.green700,
                  ),
                  const SizedBox(width: 7),
                  Expanded(
                    child: Text(
                      settledCount == 1
                          ? '1 settled lender'
                          : '$settledCount settled lenders',
                      style: AppText.caption.copyWith(color: AppColors.muted),
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (hidden > 0) ...[
            const Divider(height: 1, color: AppColors.line2),
            InkWell(
              onTap: () => context.push('/c/lenders'),
              borderRadius: const BorderRadius.vertical(
                bottom: Radius.circular(14),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 11,
                ),
                child: Row(
                  children: [
                    Text(
                      'View all ${data.lenders} lenders',
                      style: AppText.caption.copyWith(
                        color: AppColors.blue600,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const Spacer(),
                    const Icon(
                      Icons.chevron_right_rounded,
                      size: 16,
                      color: AppColors.blue600,
                    ),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _AllSettledRow extends StatelessWidget {
  const _AllSettledRow({required this.lenderCount});

  final int lenderCount;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () => context.push('/c/lenders'),
      borderRadius: BorderRadius.circular(14),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        child: Row(
          children: [
            Container(
              width: 32,
              height: 32,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: AppColors.green50,
                borderRadius: BorderRadius.circular(9),
              ),
              child: const Icon(
                Icons.check_rounded,
                size: 17,
                color: AppColors.green700,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'All caught up',
                    style: AppText.rowSub.copyWith(fontWeight: FontWeight.w700),
                  ),
                  const SizedBox(height: 1),
                  Text(
                    lenderCount == 1
                        ? 'Nothing outstanding with your lender'
                        : 'Nothing outstanding with your $lenderCount lenders',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppText.caption.copyWith(color: AppColors.muted),
                  ),
                ],
              ),
            ),
            const Icon(
              Icons.chevron_right_rounded,
              size: 16,
              color: AppColors.muted,
            ),
          ],
        ),
      ),
    );
  }
}

/// One lender, one line. Tapping opens that lender's own application view,
/// where its limit, terms and requirements live, never another lender's.
class _CompactLenderRow extends StatelessWidget {
  const _CompactLenderRow({required this.standing});

  final LenderStanding standing;

  @override
  Widget build(BuildContext context) {
    final l = standing;
    final overdue = l.overdue > 0;
    final label = overdue
        ? 'Overdue'
        : l.outstanding > 0
        ? '${Fmt.money(l.outstanding, decimals: 2)} outstanding'
        : '${l.activeLoans} active ${l.activeLoans == 1 ? 'loan' : 'loans'}';
    final tone = overdue ? AppColors.red : AppColors.ink;

    return InkWell(
      onTap: () => context.push('/c/lenders/${l.lenderId}'),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        child: Row(
          children: [
            Container(
              width: 32,
              height: 32,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: overdue
                    ? AppColors.red50
                    : AppColors.blue600.withValues(alpha: 0.07),
                borderRadius: BorderRadius.circular(9),
              ),
              child: Icon(
                Icons.account_balance_rounded,
                size: 16,
                color: overdue ? AppColors.red : AppColors.blue600,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    l.lenderName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppText.rowSub.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 1),
                  Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppText.caption.copyWith(
                      color: tone,
                      fontWeight: overdue ? FontWeight.w700 : FontWeight.w400,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            const Icon(
              Icons.chevron_right_rounded,
              size: 16,
              color: AppColors.muted,
            ),
          ],
        ),
      ),
    );
  }
}

int _byUrgency(LenderStanding a, LenderStanding b) {
  final aOverdue = a.overdue > 0;
  final bOverdue = b.overdue > 0;
  if (aOverdue != bOverdue) return aOverdue ? -1 : 1;
  if (aOverdue && bOverdue) return b.overdue.compareTo(a.overdue);
  final aDue = a.nextDueAt;
  final bDue = b.nextDueAt;
  if (aDue != null && bDue != null) return aDue.compareTo(bDue);
  if (aDue != null) return -1;
  if (bDue != null) return 1;
  return a.lenderName.compareTo(b.lenderName);
}

/// The one navy surface in the borrower's feed. It answers four questions in
/// the order they get asked: how much do I owe, what is due next, am I in
/// trouble, how much is running.
class _TotalsCard extends StatelessWidget {
  const _TotalsCard({required this.data, this.onPay});

  final BorrowerStanding data;

  /// Opens the pay sheet for the next installment, when it is known.
  final VoidCallback? onPay;

  @override
  Widget build(BuildContext context) {
    final overdue = data.overdue;
    final next = data.nextDueAt;

    return Container(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 15),
      decoration: BoxDecoration(
        gradient: AppGradients.navy,
        borderRadius: BorderRadius.circular(18),
        boxShadow: AppShadows.sh2,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'TOTAL OUTSTANDING',
            style: AppText.eyebrow.copyWith(color: AppColors.goldAccent),
          ),
          const SizedBox(height: 4),
          Text(
            Fmt.money(data.outstanding, decimals: 2),
            style: AppText.splashTitle.copyWith(
              color: Colors.white,
              fontSize: 27,
              fontFeatures: AppText.tabular,
            ),
          ),
          const SizedBox(height: 13),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _MiniStat(
                label: next == null
                    ? 'You are up to date'
                    : [
                        Fmt.date(next),
                        if (data.nextDueLenderName != null)
                          data.nextDueLenderName!,
                      ].join(' · '),
                value: next == null
                    ? 'None due'
                    : Fmt.money(data.nextDueAmount, decimals: 2),
                emphasise:
                    next != null && next.difference(DateTime.now()).inDays <= 3,
                onTap: next == null ? null : onPay,
              ),
              const _MiniDivider(),
              _MiniStat(
                label: 'Overdue',
                value: overdue > 0 ? Fmt.money(overdue, decimals: 2) : 'None',
                bad: overdue > 0,
              ),
              const _MiniDivider(),
              _MiniStat(
                label: data.activeLoans == 1
                    ? 'across ${data.lenders} lender'
                    : 'across ${data.lenders} lenders',
                value: '${data.activeLoans}',
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _MiniStat extends StatelessWidget {
  const _MiniStat({
    required this.label,
    required this.value,
    this.bad = false,
    this.emphasise = false,
    this.onTap,
  });

  final String label;
  final String value;

  /// Set on "next payment" so the number itself is the pay button.
  final VoidCallback? onTap;

  /// Overdue: light red, because dark red on navy is unreadable.
  final bool bad;

  /// Due within three days: gold, the same colour the app uses for "act now".
  final bool emphasise;

  @override
  Widget build(BuildContext context) {
    final ink = bad
        ? const Color(0xFFFF9A94)
        : emphasise
        ? AppColors.goldAccent
        : Colors.white;
    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: Text(
                value,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppText.rowTitle.copyWith(
                  color: ink,
                  fontWeight: FontWeight.w700,
                  fontSize: 14,
                  fontFeatures: AppText.tabular,
                ),
              ),
            ),
            if (onTap != null)
              Icon(
                Icons.chevron_right_rounded,
                size: 15,
                color: AppColors.onGradientSub,
              ),
          ],
        ),
        const SizedBox(height: 1),
        Text(
          label,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: AppText.caption.copyWith(color: AppColors.onGradientSub),
        ),
      ],
    );

    return Expanded(
      child: onTap == null
          ? content
          : Semantics(
              button: true,
              label: 'Pay next installment',
              child: Material(
                type: MaterialType.transparency,
                child: InkWell(
                  onTap: onTap,
                  borderRadius: BorderRadius.circular(8),
                  child: content,
                ),
              ),
            ),
    );
  }
}

class _MiniDivider extends StatelessWidget {
  const _MiniDivider();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 1,
      height: 30,
      margin: const EdgeInsets.symmetric(horizontal: 9),
      color: Colors.white.withValues(alpha: 0.16),
    );
  }
}

