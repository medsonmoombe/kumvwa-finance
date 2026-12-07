import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/navigation/back.dart';
import 'package:kumvwa_finance/core/network/api_exception.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/app_field.dart';
import 'package:kumvwa_finance/core/widgets/app_state.dart';
import 'package:kumvwa_finance/core/widgets/client_dome_header.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';
import 'package:kumvwa_finance/features/clients/data/clients_repository.dart';
import 'package:kumvwa_finance/features/clients/data/selected_lender_store.dart';
import 'package:kumvwa_finance/features/clients/domain/lender_invite.dart';
import 'package:kumvwa_finance/features/clients/domain/profile_requirements.dart';
import 'package:kumvwa_finance/features/loans/data/loan_requests_repository.dart';
import 'package:kumvwa_finance/features/loans/data/loans_repository.dart';

/// The borrower's lenders in one place: join or switch lender, and accept a
/// new lender's invite by typing the code from their email.
class MyLendersScreen extends ConsumerStatefulWidget {
  const MyLendersScreen({super.key});

  @override
  ConsumerState<MyLendersScreen> createState() => _MyLendersScreenState();
}

class _MyLendersScreenState extends ConsumerState<MyLendersScreen> {
  LenderRequirements? _switchingTo;

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(borrowerRequirementsProvider);
    ref.invalidate(lenderInvitesProvider);
    ref.invalidate(borrowerStandingProvider);
    ref.invalidate(clientMeProvider);
    try {
      await Future.wait([
        ref.read(borrowerRequirementsProvider.future),
        ref.read(lenderInvitesProvider.future),
      ]);
    } catch (_) {
      // The sections show their own error state; a refresh must not throw.
    }
  }

  Future<void> _openCodeSheet(BuildContext context, WidgetRef ref) async {
    final accepted = await showModalBottomSheet<AcceptedLenderInvite>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => const _InviteCodeSheet(),
    );
    if (accepted == null || !context.mounted) return;

    ref.invalidate(lenderInvitesProvider);
    ref.invalidate(borrowerRequirementsProvider);
    ref.invalidate(borrowerStandingProvider);
    ref.invalidate(clientMeProvider);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          accepted.alreadyLinked
              ? 'You are already linked to ${accepted.lenderName}'
              : 'You joined ${accepted.lenderName}. Select it above to use it.',
        ),
      ),
    );
  }

  Future<bool> _confirmSwitch(LenderRequirements lender) async {
    final confirmed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _SwitchLenderSheet(lender: lender),
    );
    return confirmed ?? false;
  }

  Future<void> _selectLender(LenderRequirements lender) async {
    final current = ref.read(selectedLenderProvider);
    if (current == lender.lenderId) {
      if (mounted) context.push('/c/lenders/${lender.lenderId}');
      return;
    }
    if (!await _confirmSwitch(lender) || !mounted) return;

    setState(() => _switchingTo = lender);
    try {
      await ref.read(selectedLenderProvider.notifier).select(lender.lenderId);

      ref.invalidate(borrowerRequirementsProvider);
      ref.invalidate(borrowerStandingProvider);
      ref.invalidate(clientLoansProvider);
      final userId = ref.read(authControllerProvider).session?.userId;
      if (userId != null && userId.isNotEmpty) {
        ref.invalidate(loanRequestsByClientProvider(userId));
      }

      await Future.wait([
        ref.read(borrowerRequirementsProvider.future),
        ref.read(borrowerStandingProvider.future),
        ref.read(clientLoansProvider.future),
      ]);

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Now using ${lender.lenderName}. History and applications show this lender only.',
          ),
        ),
      );
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            '${lender.lenderName} is selected. Some details could not refresh yet.',
          ),
        ),
      );
    } finally {
      if (mounted) setState(() => _switchingTo = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final requirements = ref.watch(borrowerRequirementsProvider);
    final invites = ref.watch(lenderInvitesProvider);
    final selectedId = ref.watch(selectedLenderProvider);

    String? selectedName;
    final lenders = requirements.valueOrNull?.items;
    if (selectedId != null && lenders != null) {
      for (final lender in lenders) {
        if (lender.lenderId == selectedId) {
          selectedName = lender.lenderName;
          break;
        }
      }
    }

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: Stack(
        children: [
          RefreshIndicator(
            color: AppColors.blue500,
            onRefresh: () => _refresh(ref),
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: EdgeInsets.zero,
              children: [
                ClientDomeHeader(
                  title: 'My lenders',
                  subtitle: selectedName == null
                      ? 'Select the lender used for History and applications'
                      : 'Using $selectedName across the app',
                  onBack: () => popOrGoHome(context),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 28),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const _SectionLabel('Your lenders'),
                      const SizedBox(height: 8),
                      requirements.when(
                        loading: () => const Padding(
                          padding: EdgeInsets.symmetric(vertical: 24),
                          child: Center(
                            child: SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.2,
                              ),
                            ),
                          ),
                        ),
                        error: (_, _) => AppStateView(
                          icon: Icons.cloud_off_outlined,
                          title: 'Could not load your lenders',
                          message: 'Check your connection and try again.',
                          actionLabel: 'Try again',
                          onAction: () =>
                              ref.invalidate(borrowerRequirementsProvider),
                        ),
                        data: (result) => result.items.isEmpty
                            ? const _EmptyNote(
                                'You have not joined a lender yet. Enter the code '
                                'from a lender invite below to get started.',
                              )
                            : Column(
                                children: [
                                  for (final lender in result.items)
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 8),
                                      child: _LenderCard(
                                        lender: lender,
                                        selected: lender.lenderId == selectedId,
                                        onTap: () => _selectLender(lender),
                                      ),
                                    ),
                                ],
                              ),
                      ),
                      const SizedBox(height: 22),
                      const _SectionLabel('Invites from lenders'),
                      const SizedBox(height: 8),
                      invites.when(
                        loading: () => const SizedBox.shrink(),
                        error: (_, _) => const _EmptyNote(
                          'Invites could not be loaded right now.',
                        ),
                        data: (items) => items.isEmpty
                            ? const _EmptyNote(
                                'No pending invites. If a lender invited you, '
                                'enter the code from your email below.',
                              )
                            : Column(
                                children: [
                                  for (final invite in items)
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 8),
                                      child: _InviteCard(
                                        invite: invite,
                                        onAccept: () =>
                                            _openCodeSheet(context, ref),
                                      ),
                                    ),
                                ],
                              ),
                      ),
                      const SizedBox(height: 10),
                      AppButton(
                        label: 'I have an invite code',
                        onPressed: () => _openCodeSheet(context, ref),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (_switchingTo != null)
            _SwitchingOverlay(lenderName: _switchingTo!.lenderName),
        ],
      ),
    );
  }
}

class _SectionLabel extends StatelessWidget {
  const _SectionLabel(this.text);

  final String text;

  @override
  Widget build(BuildContext context) =>
      Text(text.toUpperCase(), style: AppText.eyebrowInk);
}

class _LenderCard extends StatelessWidget {
  const _LenderCard({
    required this.lender,
    required this.selected,
    required this.onTap,
  });

  final LenderRequirements lender;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final needed = lender.missingFields.length;
    return Material(
      color: selected ? AppColors.blue50 : AppColors.card,
      borderRadius: BorderRadius.circular(AppRadii.card),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadii.card),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(AppRadii.card),
            border: Border.all(
              color: selected ? AppColors.blue500 : AppColors.line2,
              width: selected ? 1.4 : 1,
            ),
          ),
          child: Row(
            children: [
              Container(
                width: 36,
                height: 36,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: AppColors.blue600.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: const Icon(
                  Icons.account_balance_rounded,
                  size: 18,
                  color: AppColors.blue600,
                ),
              ),
              const SizedBox(width: 11),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      lender.lenderName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppText.rowTitle.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      selected
                          ? 'Selected, tap to open'
                          : lender.readyToApply
                          ? 'Ready to apply'
                          : '$needed ${needed == 1 ? 'detail' : 'details'} still needed',
                      style: AppText.fine.copyWith(
                        color: selected || lender.readyToApply
                            ? AppColors.green700
                            : AppColors.muted,
                        fontWeight: selected || lender.readyToApply
                            ? FontWeight.w600
                            : FontWeight.w400,
                      ),
                    ),
                  ],
                ),
              ),
              Container(
                width: 20,
                height: 20,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: selected ? AppColors.blue500 : Colors.transparent,
                  border: Border.all(
                    color: selected
                        ? AppColors.blue500
                        : const Color(0xFFC9D2E4),
                    width: 1.6,
                  ),
                ),
                child: selected
                    ? const Icon(
                        Icons.check_rounded,
                        size: 12,
                        color: Colors.white,
                      )
                    : null,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _InviteCard extends StatelessWidget {
  const _InviteCard({required this.invite, required this.onAccept});

  final LenderInvite invite;
  final VoidCallback onAccept;

  @override
  Widget build(BuildContext context) {
    final expires = invite.expiresAt;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(AppRadii.card),
        border: Border.all(color: AppColors.line2),
      ),
      child: Row(
        children: [
          Container(
            width: 36,
            height: 36,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: const Color(0xFFFBBF24).withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(
              Icons.mail_outline_rounded,
              size: 18,
              color: AppColors.ink2,
            ),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  invite.lenderName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppText.rowTitle.copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 2),
                Text(
                  expires == null
                      ? 'Invitation pending'
                      : 'Expires ${Fmt.date(expires)}',
                  style: AppText.fine,
                ),
              ],
            ),
          ),
          TextButton(
            onPressed: onAccept,
            style: TextButton.styleFrom(
              foregroundColor: AppColors.blue600,
              padding: const EdgeInsets.symmetric(horizontal: 6),
              minimumSize: Size.zero,
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              textStyle: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
              ),
            ),
            child: const Text('Enter code'),
          ),
        ],
      ),
    );
  }
}

class _EmptyNote extends StatelessWidget {
  const _EmptyNote(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: AppColors.card,
      borderRadius: BorderRadius.circular(AppRadii.card),
      border: Border.all(color: AppColors.line2),
    ),
    child: Text(text, style: AppText.fine.copyWith(height: 1.5)),
  );
}

/// Confirms a lender switch. It is deliberately explicit: a new invite must
/// not silently take over the borrower's Home or History.
class _SwitchLenderSheet extends StatelessWidget {
  const _SwitchLenderSheet({required this.lender});

  final LenderRequirements lender;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      padding: const EdgeInsets.fromLTRB(18, 18, 18, 22),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Switch to ${lender.lenderName}?',
            style: AppText.rowTitle.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 5),
          Text(
            'Home totals still cover all your lenders. History, requirements '
            'and applications will show ${lender.lenderName} only.',
            style: AppText.fine.copyWith(height: 1.45),
          ),
          const SizedBox(height: 16),
          AppButton(
            label: 'Switch to ${lender.lenderName}',
            onPressed: () => Navigator.of(context).pop(true),
          ),
          const SizedBox(height: 8),
          AppButton(
            label: 'Cancel',
            tone: AppButtonTone.outline,
            onPressed: () => Navigator.of(context).pop(false),
          ),
        ],
      ),
    );
  }
}

class _SwitchingOverlay extends StatelessWidget {
  const _SwitchingOverlay({required this.lenderName});

  final String lenderName;

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        const ModalBarrier(dismissible: false, color: Colors.black26),
        Center(
          child: Container(
            width: 250,
            padding: const EdgeInsets.fromLTRB(20, 20, 20, 18),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(16),
              boxShadow: AppShadows.sh2,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const SizedBox(
                  width: 24,
                  height: 24,
                  child: CircularProgressIndicator(strokeWidth: 2.4),
                ),
                const SizedBox(height: 14),
                Text(
                  'Switching to $lenderName',
                  textAlign: TextAlign.center,
                  style: AppText.rowTitle.copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 3),
                Text(
                  'Loading this lender\'s details',
                  textAlign: TextAlign.center,
                  style: AppText.fine,
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _InviteCodeSheet extends ConsumerStatefulWidget {
  const _InviteCodeSheet();

  @override
  ConsumerState<_InviteCodeSheet> createState() => _InviteCodeSheetState();
}

class _InviteCodeSheetState extends ConsumerState<_InviteCodeSheet> {
  final _codeCtrl = TextEditingController();
  var _saving = false;
  String? _error;

  @override
  void dispose() {
    _codeCtrl.dispose();
    super.dispose();
  }

  Future<void> _accept() async {
    final code = _codeCtrl.text.trim();
    if (code.length < 3) {
      setState(() => _error = 'Enter the code from your invite email.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final accepted = await ref
          .read(clientsRepositoryProvider)
          .acceptInvite(code);
      if (!mounted) return;
      Navigator.of(context).pop(accepted);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e is ApiException
            ? e.message
            : 'Could not accept this invite. Please try again.';
      });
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
              'Accept a lender invite',
              style: AppText.rowTitle.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 4),
            Text(
              'Type the code from the invite email. It is the same code the '
              'lender sent you.',
              style: AppText.fine,
            ),
            const SizedBox(height: 14),
            AppField(
              label: 'Invite code',
              controller: _codeCtrl,
              hint: 'KMV-XXXXX',
              enabled: !_saving,
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(_error!, style: AppText.fine.copyWith(color: AppColors.red)),
            ],
            const SizedBox(height: 12),
            AppButton(
              label: 'Accept invite',
              busy: _saving,
              onPressed: _saving ? null : _accept,
            ),
          ],
        ),
      ),
    );
  }
}
