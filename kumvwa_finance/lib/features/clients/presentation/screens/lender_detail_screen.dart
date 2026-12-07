import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/domain/loan_status.dart';
import 'package:kumvwa_finance/core/navigation/back.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/app_state.dart';
import 'package:kumvwa_finance/core/widgets/client_dome_header.dart';
import 'package:kumvwa_finance/features/clients/data/clients_repository.dart';
import 'package:kumvwa_finance/features/clients/data/selected_lender_store.dart';
import 'package:kumvwa_finance/features/clients/domain/lender_standing.dart';
import 'package:kumvwa_finance/features/loans/data/loans_repository.dart';
import 'package:kumvwa_finance/features/loans/domain/loan.dart';

/// ONE lender's workspace. Requirements, standing and loans are all filtered
/// to this lender, so switching lenders can never carry another one's data.
class LenderDetailScreen extends ConsumerWidget {
  const LenderDetailScreen({super.key, required this.lenderId});

  final String lenderId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final requirements = ref.watch(borrowerRequirementsProvider).valueOrNull;
    final standing = ref.watch(borrowerStandingProvider).valueOrNull;
    final loans = ref.watch(clientLoansProvider).valueOrNull ?? const <Loan>[];
    final isSelected = ref.watch(selectedLenderProvider) == lenderId;

    final lenderRequirements = requirements?.forLender(lenderId);
    LenderStandingView? view;
    if (standing != null) {
      for (final item in standing.items) {
        if (item.lenderId == lenderId) {
          view = LenderStandingView(item);
          break;
        }
      }
    }
    var loanLenderName = '';
    for (final l in loans) {
      if (l.tenantId == lenderId) {
        loanLenderName = l.lenderName;
        break;
      }
    }
    final lenderName =
        lenderRequirements?.lenderName ??
        view?.item.lenderName ??
        (loanLenderName.isEmpty ? 'Lender' : loanLenderName);
    final lenderLoans = loans
        .where(
          (l) =>
              l.tenantId == lenderId ||
              (l.tenantId == null && l.lenderName == lenderName),
        )
        .toList();

    final missing = lenderRequirements?.missingFields ?? const [];
    final ready = lenderRequirements?.readyToApply ?? false;

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: ListView(
        padding: EdgeInsets.zero,
        children: [
          ClientDomeHeader(
            title: lenderName,
            subtitle: isSelected ? 'Your selected lender' : 'Lender details',
            onBack: () => popOrGoHome(context),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (view != null) _StandingCard(view: view),
                if (view == null)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 20),
                    child: Center(
                      child: SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2.2),
                      ),
                    ),
                  ),
                const SizedBox(height: 18),
                _SectionTitle(
                  ready
                      ? 'Requirements complete'
                      : 'Requirements from $lenderName',
                ),
                const SizedBox(height: 8),
                if (lenderRequirements == null)
                  const AppStateView(
                    icon: Icons.info_outline_rounded,
                    title: 'Could not load requirements',
                    message: 'Pull down and try again.',
                  )
                else if (ready)
                  _Note(
                    icon: Icons.check_circle_rounded,
                    color: AppColors.green700,
                    text:
                        'You have everything $lenderName needs. You can apply now.',
                  )
                else
                  Container(
                    padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
                    decoration: BoxDecoration(
                      color: AppColors.card,
                      borderRadius: BorderRadius.circular(AppRadii.card),
                      border: Border.all(color: AppColors.line2),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        for (final f in missing)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 6),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Icon(
                                  Icons.radio_button_unchecked_rounded,
                                  size: 12,
                                  color: AppColors.muted,
                                ),
                                const SizedBox(width: 7),
                                Expanded(
                                  child: Text(
                                    f.note == null || f.note!.isEmpty
                                        ? f.label
                                        : '${f.label}, ${f.note}',
                                    style: AppText.rowSub,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        const SizedBox(height: 6),
                        if (isSelected)
                          AppButton(
                            label: 'Complete details and apply',
                            onPressed: () => context.push('/c/request'),
                          ),
                      ],
                    ),
                  ),
                if (ready && isSelected) ...[
                  const SizedBox(height: 12),
                  AppButton(
                    label: 'Apply for a loan',
                    onPressed: () => context.push('/c/request'),
                  ),
                ],
                if (!isSelected) ...[
                  const SizedBox(height: 12),
                  _Note(
                    icon: Icons.info_outline_rounded,
                    color: AppColors.blue600,
                    text:
                        'Select $lenderName in My lenders before applying. History and requirements will then use this lender.',
                  ),
                  const SizedBox(height: 8),
                  AppButton(
                    label: 'Go to My lenders',
                    tone: AppButtonTone.outline,
                    onPressed: () => context.push('/c/lenders'),
                  ),
                ],
                const SizedBox(height: 22),
                _SectionTitle(
                  lenderLoans.isEmpty
                      ? 'No loans with $lenderName yet'
                      : 'Loans with $lenderName',
                ),
                const SizedBox(height: 8),
                for (final loan in lenderLoans)
                  _LoanRow(
                    loan: loan,
                    onTap: () => context.push('/c/loan/${loan.id}'),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class LenderStandingView {
  const LenderStandingView(this.item);

  final LenderStanding item;

  String get name => item.lenderName;
  double get outstanding => item.outstanding;
  double get overdue => item.overdue;
  int get activeLoans => item.activeLoans;
  int get clearedLoans => item.clearedLoans;
  int get onTime => item.onTimeInstallments;
  int get judged => item.judgedInstallments;
}

class _StandingCard extends StatelessWidget {
  const _StandingCard({required this.view});

  final LenderStandingView view;

  @override
  Widget build(BuildContext context) {
    final settled = view.outstanding <= 0 && view.activeLoans == 0;
    return Container(
      padding: const EdgeInsets.fromLTRB(15, 14, 15, 14),
      decoration: BoxDecoration(
        gradient: AppGradients.navy,
        borderRadius: BorderRadius.circular(16),
        boxShadow: AppShadows.sh2,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'OUTSTANDING',
            style: AppText.eyebrow.copyWith(color: AppColors.goldAccent),
          ),
          const SizedBox(height: 3),
          Text(
            settled ? 'Nothing outstanding' : Fmt.money(view.outstanding),
            style: AppText.splashTitle.copyWith(
              color: Colors.white,
              fontSize: settled ? 20 : 26,
            ),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              _Chip(
                settled
                    ? 'Settled'
                    : view.overdue > 0
                    ? 'Overdue'
                    : 'Active',
                bad: view.overdue > 0,
              ),
              if (view.activeLoans > 0)
                _Chip(
                  view.activeLoans == 1
                      ? '1 active loan'
                      : '${view.activeLoans} active loans',
                ),
              if (view.clearedLoans > 0)
                _Chip(
                  view.clearedLoans == 1
                      ? '1 cleared'
                      : '${view.clearedLoans} cleared',
                ),
              if (view.judged > 0)
                _Chip('${view.onTime} of ${view.judged} on time'),
            ],
          ),
        ],
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip(this.text, {this.bad = false});

  final String text;
  final bool bad;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
    decoration: BoxDecoration(
      color: bad
          ? AppColors.red.withValues(alpha: 0.22)
          : Colors.white.withValues(alpha: 0.12),
      borderRadius: BorderRadius.circular(99),
    ),
    child: Text(
      text,
      style: AppText.caption.copyWith(
        color: bad ? const Color(0xFFFF9A94) : AppColors.onGradientSub,
        fontWeight: FontWeight.w600,
      ),
    ),
  );
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);

  final String text;

  @override
  Widget build(BuildContext context) =>
      Text(text.toUpperCase(), style: AppText.eyebrowInk);
}

class _Note extends StatelessWidget {
  const _Note({required this.icon, required this.color, required this.text});

  final IconData icon;
  final Color color;
  final String text;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: AppColors.card,
      borderRadius: BorderRadius.circular(AppRadii.card),
      border: Border.all(color: AppColors.line2),
    ),
    child: Row(
      children: [
        Icon(icon, size: 16, color: color),
        const SizedBox(width: 8),
        Expanded(child: Text(text, style: AppText.fine)),
      ],
    ),
  );
}

class _LoanRow extends StatelessWidget {
  const _LoanRow({required this.loan, required this.onTap});

  final Loan loan;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cleared = loan.status == LoanStatus.cleared;
    final label = switch (loan.status) {
      LoanStatus.active => 'Active',
      LoanStatus.overdue => 'Overdue',
      LoanStatus.cleared => 'Cleared',
    };
    final statusColor = switch (loan.status) {
      LoanStatus.active => AppColors.blue600,
      LoanStatus.overdue => AppColors.red,
      LoanStatus.cleared => AppColors.green700,
    };
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      decoration: BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(AppRadii.card),
        border: Border.all(color: AppColors.line2),
      ),
      child: ListTile(
        dense: true,
        onTap: onTap,
        title: Text(
          Fmt.money(cleared ? loan.principal : loan.outstanding),
          style: AppText.rowSub.copyWith(fontWeight: FontWeight.w700),
        ),
        subtitle: Text(
          cleared ? 'Repaid in full' : '${loan.termInstallments} month term',
          style: AppText.caption.copyWith(color: AppColors.muted),
        ),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: AppText.caption.copyWith(
                color: statusColor,
                fontWeight: FontWeight.w700,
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
