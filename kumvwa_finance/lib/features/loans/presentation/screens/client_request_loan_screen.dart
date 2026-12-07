import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/navigation/back.dart';
import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/network/api_exception.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/app_field.dart';
import 'package:kumvwa_finance/core/widgets/app_note.dart';
import 'package:kumvwa_finance/core/widgets/app_state.dart';
import 'package:kumvwa_finance/core/widgets/client_dome_header.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/core/widgets/skeleton.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';
import 'package:kumvwa_finance/features/clients/data/clients_repository.dart';
import 'package:kumvwa_finance/features/clients/data/selected_lender_store.dart';
import 'package:kumvwa_finance/features/clients/domain/profile_requirements.dart';
import 'package:kumvwa_finance/features/loans/data/loan_requests_repository.dart';

/// A lender with its own resolved limit + product terms for THIS client.
class _LenderLimit {
  const _LenderLimit({
    required this.id,
    required this.name,
    required this.limitKwacha,
    required this.tier,
    required this.maxTermMonths,
    required this.ratePct,
    required this.feePct,
    required this.productMaxTerm,
    this.blockedReason,
  });

  final String id;
  final String name;
  final double limitKwacha;
  final String tier;
  final int maxTermMonths;
  final double ratePct;
  final double feePct;
  final int productMaxTerm;
  final String? blockedReason;

  bool get blocked => blockedReason != null;
}

/// Resolves the selected lender's limit and product terms. Applying is always
/// scoped to one lender, so this never loads or displays another lender's
/// figures.
final _applyLimitProvider = FutureProvider.autoDispose
    .family<_LenderLimit, ({String clientId, String lenderId})>((
      ref,
      key,
    ) async {
      final lenders = await ref.watch(
        linkedLendersProvider(key.clientId).future,
      );
      ({String id, String name})? linked;
      for (final lender in lenders) {
        if (lender.id == key.lenderId) {
          linked = lender;
          break;
        }
      }
      if (linked == null) {
        throw const ApiException(
          'This lender is no longer linked to your account. Choose another lender.',
        );
      }

      final repo = ref.read(loanRequestsRepositoryProvider);
      try {
        final limit = await repo.creditLimit(
          key.clientId,
          lenderId: key.lenderId,
        );
        final terms = await repo.productTerms(key.lenderId);
        return _LenderLimit(
          id: key.lenderId,
          name: linked.name,
          limitKwacha: limit.limitKwacha,
          tier: limit.tier,
          maxTermMonths: limit.maxTermMonths,
          blockedReason: limit.blockedReason,
          ratePct: terms?.ratePct ?? 15,
          feePct: terms?.feePct ?? 0,
          productMaxTerm: terms?.maxTermMonths ?? 12,
        );
      } on DioException catch (e) {
        throw ApiException.fromDio(e);
      }
    });

class ClientRequestLoanScreen extends ConsumerStatefulWidget {
  const ClientRequestLoanScreen({super.key});

  @override
  ConsumerState<ClientRequestLoanScreen> createState() =>
      _ClientRequestLoanScreenState();
}

class _ClientRequestLoanScreenState
    extends ConsumerState<ClientRequestLoanScreen> {
  static const _minAmount = 100.0;

  final _purposeCtrl = TextEditingController();
  double _amount = 1000;
  int _termMonths = 2;
  var _submitting = false;

  @override
  void dispose() {
    _purposeCtrl.dispose();
    super.dispose();
  }

  int _maxTermFor(_LenderLimit l) {
    final cap = l.maxTermMonths < l.productMaxTerm
        ? l.maxTermMonths
        : l.productMaxTerm;
    return cap < 1 ? 1 : cap;
  }

  /// Takes the borrower through every outstanding requirement for ONE lender.
  /// The checklist exposes this as a single action; the internal split between
  /// profile fields, identity and the lender's own fields stays in the app.
  Future<void> _completeRequirements(LenderRequirements lender) async {
    const wizardFields = {
      'email',
      'employment',
      'education',
      'income',
      'next_of_kin',
      'nrc_photo',
    };
    const identityFields = {'nrc', 'date_of_birth', 'address'};

    Future<LenderRequirements> refresh() async {
      ref.invalidate(borrowerRequirementsProvider);
      ref.invalidate(clientMeProvider);
      try {
        final fresh = await ref.read(borrowerRequirementsProvider.future);
        return fresh.forLender(lender.lenderId) ?? lender;
      } catch (_) {
        return lender;
      }
    }

    var current = lender;
    var needed = current.missingFields.map((f) => f.field).toSet();

    if (needed.any(wizardFields.contains)) {
      await context.push('/c/register', extra: needed);
      if (!mounted) return;
      current = await refresh();
      needed = current.missingFields.map((f) => f.field).toSet();
    }

    if (needed.any(identityFields.contains)) {
      await context.push(
        '/c/complete-profile',
        extra: {'returnAfterSave': true},
      );
      if (!mounted) return;
      current = await refresh();
      needed = current.missingFields.map((f) => f.field).toSet();
    }

    if (current.missingFields.any((f) => f.custom)) {
      final saved = await showModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => _CustomRequirementSheet(lender: current),
      );
      if (saved == true) await refresh();
    }
  }

  Future<void> _submit(WidgetRef ref, _LenderLimit lender) async {
    final purpose = _purposeCtrl.text.trim();
    if (purpose.length < 3) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Add a short description of what the loan is for'),
        ),
      );
      return;
    }
    final session = ref.read(authControllerProvider).session;
    if (session == null) return;

    final maxTerm = _maxTermFor(lender);
    final maxAmount = lender.limitKwacha < _minAmount
        ? _minAmount
        : lender.limitKwacha;
    final amount = _amount.clamp(_minAmount, maxAmount).toDouble();
    final term = _termMonths > maxTerm ? maxTerm : _termMonths;

    setState(() => _submitting = true);
    try {
      await ref
          .read(loanRequestsRepositoryProvider)
          .create(
            clientId: session.userId,
            clientName: session.displayName,
            lenderId: lender.id,
            lenderName: lender.name,
            amount: amount,
            termInstallments: term,
            purpose: purpose,
          );
      if (!mounted) return;
      // The applications strip + history refresh; the home hero already
      // defaults to the under-review card the moment a pending request exists.
      ref.invalidate(loanRequestsByClientProvider(session.userId));
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Application sent. Your lender will review it'),
        ),
      );
      context.pop();
    } on ApiException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(e.message)));
    } on DioException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(ApiException.fromDio(e).message)));
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Something went wrong. Please try again.'),
        ),
      );
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(authControllerProvider).session;
    if (session == null) return const SizedBox.shrink();
    final lenderId = ref.watch(selectedLenderProvider);
    if (lenderId == null) {
      return Scaffold(
        backgroundColor: AppColors.bg,
        body: _frame(
          AppStateView(
            icon: Icons.account_balance_rounded,
            title: 'Choose a lender first',
            message:
                'Select the lender you want in My lenders, then come back to apply.',
            actionLabel: 'Choose a lender',
            onAction: () => context.push('/c/lenders'),
          ),
          subtitle: 'Select a lender in My lenders first',
        ),
      );
    }

    final limitAsync = ref.watch(
      _applyLimitProvider((clientId: session.userId, lenderId: lenderId)),
    );

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: limitAsync.when(
        loading: () => _frame(
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 16, 16, 24),
            child: Column(
              children: [
                Skeleton(width: double.infinity, height: 150, radius: 16),
                SizedBox(height: 14),
                Skeleton(width: double.infinity, height: 40, radius: 16),
                SizedBox(height: 14),
                Skeleton(width: double.infinity, height: 150, radius: 16),
                SizedBox(height: 14),
                Skeleton(width: double.infinity, height: 50, radius: 15),
              ],
            ),
          ),
        ),
        error: (e, _) => _frame(
          AppStateView(
            icon: Icons.cloud_off_outlined,
            title: 'Could not load this lender',
            message: e is ApiException
                ? e.message
                : 'Check your connection and try again.',
            tone: TileTone.red,
            actionLabel: 'Choose another lender',
            onAction: () => context.push('/c/lenders'),
          ),
        ),
        data: (limit) => _buildForm(ref, limit),
      ),
    );
  }

  /// Every state of this page shares one scroll frame: the dome is the first
  /// item, so it scrolls away with the form instead of sitting pinned above it.
  Widget _frame(Widget child, {String? subtitle}) => ListView(
    physics: const AlwaysScrollableScrollPhysics(),
    padding: EdgeInsets.zero,
    children: [
      ClientDomeHeader(
        title: 'Apply for loan',
        subtitle: subtitle ?? 'Set your amount and repayment period',
        onBack: () => popOrGoHome(context),
      ),
      child,
    ],
  );

  Widget _buildForm(WidgetRef ref, _LenderLimit selected) {
    // The lender's own checklist. This is progressive: the borrower joins with
    // a name and phone, and only sees each lender's requirements here, at the
    // point of applying. The submit endpoint enforces the same list.
    final requirements = ref
        .watch(borrowerRequirementsProvider)
        .valueOrNull
        ?.forLender(selected.id);
    final needsSetup = requirements != null && !requirements.readyToApply;
    final hasLimit = !selected.blocked;
    final sliderMax = hasLimit && selected.limitKwacha >= _minAmount
        ? selected.limitKwacha
        : _minAmount * 2;
    final displayedMax = hasLimit ? selected.limitKwacha : _minAmount;
    final clampedAmount = _amount.clamp(_minAmount, sliderMax).toDouble();
    final maxTerm = _maxTermFor(selected);
    final clampedTerm = _termMonths > maxTerm ? maxTerm : _termMonths;

    return _frame(
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 28),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (hasLimit) ...[
              Text.rich(
                TextSpan(
                  style: const TextStyle(fontSize: 12, color: AppColors.muted),
                  children: [
                    const TextSpan(text: 'Available limit: '),
                    TextSpan(
                      text: Fmt.money(selected.limitKwacha),
                      style: const TextStyle(
                        color: AppColors.blue600,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (selected.tier.isNotEmpty)
                      TextSpan(
                        text: '  ·  ${selected.tier}',
                        style: const TextStyle(
                          color: AppColors.green700,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                  ],
                ),
              ),
            ],

            // ── amount hero + slider (banner holds the number; slider below) ──
            const SizedBox(height: 16),
            _AmountHero(
              amount: clampedAmount,
              min: _minAmount,
              max: sliderMax,
              displayMax: displayedMax,
              enabled: hasLimit,
              onChanged: (v) => setState(() {
                _amount = (v / 10).roundToDouble() * 10;
                if (_amount > sliderMax) _amount = sliderMax;
                if (_amount < _minAmount) _amount = _minAmount;
              }),
            ),

            // ── repayment period (capped by the tier + product) ──
            const SizedBox(height: 12),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text('Repayment period', style: AppText.rowTitle),
                Text(
                  '$clampedTerm month${clampedTerm == 1 ? '' : 's'}',
                  style: AppText.rowAmount,
                ),
              ],
            ),
            SliderTheme(
              data: SliderTheme.of(context).copyWith(
                activeTrackColor: AppColors.blue500,
                inactiveTrackColor: AppColors.line2,
                thumbColor: AppColors.blue600,
                overlayColor: AppColors.blue500.withValues(alpha: 0.12),
                trackHeight: 5,
              ),
              child: Slider(
                value: clampedTerm.toDouble(),
                min: 1,
                max: maxTerm.toDouble(),
                divisions: maxTerm > 1 ? maxTerm - 1 : 1,
                label: '$clampedTerm mo',
                onChanged: hasLimit
                    ? (v) => setState(() => _termMonths = v.round())
                    : null,
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('1 month', style: AppText.fine),
                  Text('$maxTerm months', style: AppText.fine),
                ],
              ),
            ),

            // ── live breakdown ──
            const SizedBox(height: 16),
            _Breakdown(
              principal: clampedAmount,
              ratePct: selected.ratePct,
              feePct: selected.feePct,
              termMonths: clampedTerm,
            ),

            const SizedBox(height: 16),
            AppField(
              label: 'What is the loan for?',
              controller: _purposeCtrl,
              hint: 'e.g. Restock shop inventory',
              icon: Icons.edit_note_rounded,
              maxLines: 2,
              enabled: !_submitting,
            ),

            if (selected.blocked) ...[
              const SizedBox(height: 12),
              AppNote(
                child: Text(selected.blockedReason!, style: AppText.rowSub),
              ),
            ],
            const SizedBox(height: 14),

            if (needsSetup) ...[
              _RequirementsChecklist(
                // Keyed by lender: switching lenders rebuilds the checklist
                // instead of reusing the previous lender's card.
                key: ValueKey(requirements.lenderId),
                lender: requirements,
                onComplete: () => _completeRequirements(requirements),
              ),
              const SizedBox(height: 12),
            ],

            AppButton(
              label: 'Submit application',
              icon: Icons.arrow_forward_rounded,
              busy: _submitting,
              onPressed: (_submitting || selected.blocked || needsSetup)
                  ? null
                  : () => _submit(ref, selected),
            ),

            // ── approval process strip ──
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(13),
              decoration: BoxDecoration(
                color: AppColors.blue50,
                borderRadius: BorderRadius.circular(AppRadii.card),
                border: Border.all(color: AppColors.line2),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Row(
                    children: [
                      Icon(
                        Icons.verified_outlined,
                        size: 13,
                        color: AppColors.blue600,
                      ),
                      SizedBox(width: 5),
                      Text(
                        'APPROVAL PROCESS',
                        style: TextStyle(
                          fontSize: 9.5,
                          fontWeight: FontWeight.w800,
                          letterSpacing: .12,
                          color: AppColors.blue600,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      _step(1, 'Submit', AppColors.blue600),
                      const _StepArrow(),
                      _step(2, 'Lender review', const Color(0xFF5B8DEF)),
                      const _StepArrow(),
                      _step(3, 'Loan active\n& repay', AppColors.green500),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
      subtitle: 'Applying with ${selected.name}',
    );
  }

  Widget _step(int n, String label, Color color) => Expanded(
    child: Column(
      children: [
        Container(
          width: 20,
          height: 20,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
          child: Center(
            child: Text(
              '$n',
              style: const TextStyle(
                fontSize: 9.5,
                fontWeight: FontWeight.w800,
                color: Colors.white,
              ),
            ),
          ),
        ),
        const SizedBox(height: 5),
        Text(
          label,
          textAlign: TextAlign.center,
          style: const TextStyle(
            fontSize: 8.5,
            fontWeight: FontWeight.w700,
            color: AppColors.ink2,
            height: 1.3,
          ),
        ),
      ],
    ),
  );
}

class _StepArrow extends StatelessWidget {
  const _StepArrow();

  @override
  Widget build(BuildContext context) {
    return const Padding(
      padding: EdgeInsets.only(top: 6),
      child: Icon(
        Icons.chevron_right_rounded,
        size: 14,
        color: Color(0xFFB9C6E8),
      ),
    );
  }
}

/// Giant draggable amount: a gradient banner holding only the number, with the
/// slider + Min/Max labels on the page background below it.
class _AmountHero extends StatelessWidget {
  const _AmountHero({
    required this.amount,
    required this.min,
    required this.max,
    required this.displayMax,
    required this.enabled,
    required this.onChanged,
  });

  final double amount;
  final double min;
  final double max;
  final double displayMax;
  final bool enabled;
  final ValueChanged<double> onChanged;

  @override
  Widget build(BuildContext context) {
    final label = Fmt.money(amount);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // ── gradient banner: the amount only ──
        Container(
          padding: const EdgeInsets.fromLTRB(18, 24, 18, 22),
          decoration: BoxDecoration(
            gradient: AppGradients.navy,
            borderRadius: BorderRadius.circular(AppRadii.card),
            boxShadow: AppShadows.sh2,
          ),
          child: Column(
            children: [
              const Text('SELECT LOAN AMOUNT', style: AppText.eyebrow),
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.baseline,
                textBaseline: TextBaseline.alphabetic,
                children: [
                  Text(
                    'K ',
                    style: AppText.domeTitleSm.copyWith(
                      fontSize: 20,
                      color: AppColors.goldAccent,
                    ),
                  ),
                  Text(
                    label.substring(2),
                    style: AppText.heroNumber.copyWith(
                      fontSize: 44,
                      color: Colors.white,
                      letterSpacing: -1.5,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                'Drag the slider below to adjust',
                style: AppText.fine.copyWith(color: AppColors.onGradientSub),
              ),
            ],
          ),
        ),

        // ── slider: BELOW the banner, on the page background ──
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: SliderTheme(
            data: SliderTheme.of(context).copyWith(
              activeTrackColor: AppColors.blue500,
              inactiveTrackColor: AppColors.line2,
              thumbColor: AppColors.blue600,
              overlayColor: AppColors.blue500.withValues(alpha: .15),
              thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 13),
              trackHeight: 6,
            ),
            child: Slider(
              value: amount.clamp(min, max),
              min: min,
              max: max,
              onChanged: enabled ? onChanged : null,
            ),
          ),
        ),

        // ── min/max labels below the slider, dark text like the reference ──
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text('Min: ${Fmt.money(min)}', style: AppText.fine),
              Text('Max: ${Fmt.money(displayMax)}', style: AppText.fine),
            ],
          ),
        ),
      ],
    );
  }
}

/// Reconciles principal + interest + fee = total, the figure the client is
/// committing to, shown before they tap submit.
class _Breakdown extends StatelessWidget {
  const _Breakdown({
    required this.principal,
    required this.ratePct,
    required this.feePct,
    required this.termMonths,
  });

  final double principal;
  final double ratePct;
  final double feePct;
  final int termMonths;

  String get _rateLabel {
    final whole = ratePct % 1 == 0;
    return whole ? ratePct.round().toString() : ratePct.toStringAsFixed(1);
  }

  @override
  Widget build(BuildContext context) {
    final interest = principal * ratePct / 100;
    final fee = principal * feePct / 100;
    final total = principal + interest + fee;

    Widget row(String label, String value, {bool total = false}) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 11),
      decoration: BoxDecoration(
        color: total ? AppColors.blue50 : Colors.white,
        border: total
            ? null
            : Border(bottom: BorderSide(color: Colors.grey.shade100)),
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            label,
            style: TextStyle(
              fontSize: 12,
              fontWeight: total ? FontWeight.w800 : FontWeight.w500,
              color: total ? AppColors.blue600 : AppColors.ink2,
            ),
          ),
          Text(
            value,
            style: TextStyle(
              fontSize: total ? 14 : 12,
              fontWeight: FontWeight.w700,
              color: total ? AppColors.blue600 : AppColors.ink,
            ),
          ),
        ],
      ),
    );

    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(AppRadii.card),
        border: Border.all(color: AppColors.line2),
        boxShadow: AppShadows.sh1,
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 9),
            color: AppColors.blue50,
            child: const Row(
              children: [
                Icon(
                  Icons.request_quote_rounded,
                  size: 12,
                  color: AppColors.blue600,
                ),
                SizedBox(width: 5),
                Text('LOAN BREAKDOWN', style: AppText.eyebrowInk),
              ],
            ),
          ),
          row('Principal amount', Fmt.money(principal)),
          row('Interest ($_rateLabel%, one-off)', Fmt.money(interest)),
          row('Processing fee', Fmt.money(fee)),
          row('Total due at maturity', Fmt.money(total), total: true),
          Padding(
            padding: const EdgeInsets.fromLTRB(15, 10, 15, 12),
            child: Text(
              '$_rateLabel% is charged once on the principal, so the '
              '$termMonths-month term does not add interest.',
              style: AppText.fine,
            ),
          ),
        ],
      ),
    );
  }
}

/// The lender's apply-before checklist: the fields that are still missing,
/// and ONE action that walks the borrower through them in order. The internal
/// split between profile, identity and lender fields stays inside the app.
class _RequirementsChecklist extends StatelessWidget {
  const _RequirementsChecklist({
    super.key,
    required this.lender,
    required this.onComplete,
  });

  final LenderRequirements lender;
  final Future<void> Function() onComplete;

  @override
  Widget build(BuildContext context) {
    final missing = lender.missingFields;

    return AppNote(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${lender.lenderName} needs a few more details first',
            style: AppText.rowTitle.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 6),
          for (final f in missing)
            Padding(
              padding: const EdgeInsets.only(bottom: 5),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(
                    Icons.radio_button_unchecked_rounded,
                    size: 12,
                    color: AppColors.muted,
                  ),
                  const SizedBox(width: 6),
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
          const SizedBox(height: 10),
          // A link, not a filled button: this sits inside a note the borrower
          // is reading, so the action should not shout over the explanation.
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: () => onComplete(),
              icon: const Icon(Icons.arrow_forward_rounded, size: 16),
              label: const Text('Complete your profile details'),
              style: TextButton.styleFrom(
                foregroundColor: AppColors.blue600,
                padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 6),
                minimumSize: Size.zero,
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                textStyle: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Answers to a lender's OWN fields. The lender picks the answer type in the
/// console (text, number, date, yes or no, or a file such as a payslip), so the
/// borrower gets the right input instead of a blank text box.
class _CustomRequirementSheet extends ConsumerStatefulWidget {
  const _CustomRequirementSheet({required this.lender});

  final LenderRequirements lender;

  @override
  ConsumerState<_CustomRequirementSheet> createState() =>
      _CustomRequirementSheetState();
}

class _CustomRequirementSheetState
    extends ConsumerState<_CustomRequirementSheet> {
  late final List<LenderRequirementField> _fields = widget.lender.missingFields
      .where((f) => f.custom)
      .toList();

  late final Map<String, TextEditingController> _ctrls = {
    for (final f in _fields) f.field: TextEditingController(),
  };

  /// Answers for every kind that is not typed free text.
  final Map<String, String> _values = {};
  final Map<String, String> _fileNames = {};
  String? _uploading;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    for (final c in _ctrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _pickDate(LenderRequirementField f) async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime(now.year - 20, now.month, now.day),
      firstDate: DateTime(1940),
      lastDate: now,
    );
    if (picked == null) return;
    final iso =
        '${picked.year.toString().padLeft(4, '0')}-'
        '${picked.month.toString().padLeft(2, '0')}-'
        '${picked.day.toString().padLeft(2, '0')}';
    setState(() {
      _values[f.field] = iso;
      _ctrls[f.field]!.text = Fmt.date(picked);
    });
  }

  Future<void> _pickFile(LenderRequirementField f) async {
    final result = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['jpg', 'jpeg', 'png', 'pdf'],
    );
    if (result.isEmpty) return;
    final file = result.first;
    setState(() {
      _uploading = f.field;
      _error = null;
    });
    try {
      final bytes = await file.readAsBytes();
      final mime = switch (file.extension?.toLowerCase()) {
        'png' => 'image/png',
        'pdf' => 'application/pdf',
        _ => 'image/jpeg',
      };
      final api = ref.read(apiClientProvider);
      final urlRes = await api.postA(
        '/files/client/upload-url',
        data: {'kind': 'kyc_document', 'mime': mime, 'size': bytes.length},
      );
      final data = urlRes.data as Map<String, dynamic>;
      final fileId = data['fileId'] as String;
      final uploadUrl = data['uploadUrl'] as String;
      await Dio().put<void>(
        uploadUrl,
        data: bytes,
        options: Options(
          headers: {'Content-Type': mime, 'Content-Length': bytes.length},
        ),
      );
      await api.postA('/files/client/$fileId/confirm');
      setState(() {
        _values[f.field] = fileId;
        _fileNames[f.field] = file.name;
        _uploading = null;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _uploading = null;
          final data = e is DioException ? e.response?.data : null;
          final serverMessage = data is Map && data['message'] is String
              ? data['message'] as String
              : null;
          _error =
              serverMessage ??
              'Could not upload ${file.name}. Please try again.';
        });
      }
    }
  }

  String _answerFor(LenderRequirementField f) =>
      f.kind == 'text' || f.kind == 'number'
      ? _ctrls[f.field]!.text.trim()
      : (_values[f.field] ?? '').trim();

  Future<void> _save() async {
    if (_fields.any((f) => _answerFor(f).isEmpty)) {
      setState(() => _error = 'Please fill in every field above.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref
          .read(clientsRepositoryProvider)
          .saveRequirementValues(
            lenderId: widget.lender.lenderId,
            values: {for (final f in _fields) f.field: _answerFor(f)},
          );
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e is ApiException
            ? e.message
            : 'Could not save. Please check your connection.';
      });
    }
  }

  Widget _fieldLabel(String text) => Text(
    text,
    style: AppText.rowSub.copyWith(
      fontWeight: FontWeight.w600,
      color: AppColors.ink2,
    ),
  );

  Widget _field(LenderRequirementField f) {
    switch (f.kind) {
      case 'number':
        return AppField(
          label: f.label,
          controller: _ctrls[f.field],
          hint: f.note ?? 'Enter a number',
          keyboardType: TextInputType.number,
          enabled: !_saving,
        );
      case 'date':
        return AppField(
          label: f.label,
          controller: _ctrls[f.field],
          hint: f.note ?? 'Choose a date',
          readOnly: true,
          enabled: !_saving,
          onTap: () => _pickDate(f),
        );
      case 'yes_no':
        final value = _values[f.field];
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _fieldLabel(f.label),
            const SizedBox(height: 6),
            Row(
              children: [
                for (final option in ['Yes', 'No'])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(option),
                      selected: value == option,
                      onSelected: _saving
                          ? null
                          : (_) => setState(() => _values[f.field] = option),
                    ),
                  ),
              ],
            ),
          ],
        );
      case 'file':
        final name = _fileNames[f.field];
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _fieldLabel(f.label),
            const SizedBox(height: 6),
            OutlinedButton.icon(
              onPressed: _saving || _uploading != null
                  ? null
                  : () => _pickFile(f),
              icon: _uploading == f.field
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.attach_file_rounded, size: 16),
              label: Text(name ?? (f.note ?? 'Choose a file')),
            ),
          ],
        );
      default:
        return AppField(
          label: f.label,
          controller: _ctrls[f.field],
          hint: f.note ?? 'Type your answer',
          enabled: !_saving,
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
        padding: const EdgeInsets.fromLTRB(18, 16, 18, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '${widget.lender.lenderName} also needs',
              style: AppText.rowTitle.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 4),
            Text(
              'Only this lender sees what you enter here.',
              style: AppText.fine,
            ),
            const SizedBox(height: 14),
            for (final f in _fields) ...[_field(f), const SizedBox(height: 12)],
            if (_error != null) ...[
              Text(_error!, style: AppText.fine.copyWith(color: AppColors.red)),
              const SizedBox(height: 8),
            ],
            AppButton(
              label: 'Save details',
              busy: _saving,
              onPressed: _saving ? null : _save,
            ),
          ],
        ),
      ),
    );
  }
}
