import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/app_field.dart';
import 'package:kumvwa_finance/core/widgets/dome_header.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/features/clients/data/invite_repository.dart';
import 'package:kumvwa_finance/features/clients/domain/client_invite.dart';

/// Pre-login invite entry: a client types the short code their lender gave
/// them, sees WHO invited them (verified via the public lookup), then
/// continues to the account-creation form.
///
/// Uses the shared dome header, field and button so the step sits inside the
/// same flow as sign-in rather than switching to a stock AppBar and inputs.
class InviteCodeScreen extends ConsumerStatefulWidget {
  const InviteCodeScreen({super.key});

  @override
  ConsumerState<InviteCodeScreen> createState() => _InviteCodeScreenState();
}

class _InviteCodeScreenState extends ConsumerState<InviteCodeScreen> {
  final _codeCtrl = TextEditingController();
  bool _checking = false;
  String? _error;
  ClientInvite? _invite;

  @override
  void dispose() {
    _codeCtrl.dispose();
    super.dispose();
  }

  /// Normalises whatever the user typed: uppercase, separators stripped.
  /// "kmv 7xq4p" → "KMV-7XQ4P" (canonical server form).
  String get _normalized {
    final raw = _codeCtrl.text.trim().toUpperCase().replaceAll(
      RegExp(r'[\s-]'),
      '',
    );
    if (raw.isEmpty) return '';
    final body = raw.startsWith('KMV') ? raw.substring(3) : raw;
    return body.isEmpty ? 'KMV-' : 'KMV-$body';
  }

  Future<void> _lookup() async {
    final code = _normalized;
    if (code.length < 5) {
      setState(() => _error = 'Enter the full code from your lender');
      return;
    }
    setState(() {
      _checking = true;
      _error = null;
      _invite = null;
    });
    try {
      final invite = await ref.read(inviteRepositoryProvider).getByCode(code);
      setState(() {
        _checking = false;
        _invite = invite;
      });
    } on InviteException catch (e) {
      setState(() {
        _checking = false;
        _error = e.message;
      });
    } catch (_) {
      setState(() {
        _checking = false;
        _error = 'Cannot reach the server. Check your connection.';
      });
    }
  }

  void _continue() {
    if (_invite == null) return;
    context.push('/invite/${_invite!.code}');
  }

  @override
  Widget build(BuildContext context) {
    final invite = _invite;
    return Scaffold(
      backgroundColor: AppColors.card,
      body: SafeArea(
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            DomeHeader(
              small: true,
              padding: const EdgeInsets.fromLTRB(
                AppInsets.form,
                14,
                AppInsets.form,
                40,
              ),
              child: DomeTitle(
                title: 'Have an invite code?',
                subtitle: 'Your lender gives you a code like KMV-7XQ4P.',
                onBack: () =>
                    context.canPop() ? context.pop() : context.go('/splash'),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(
                AppInsets.form,
                24,
                AppInsets.form,
                32,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  AppField(
                    label: 'Invite code',
                    controller: _codeCtrl,
                    hint: 'KMV-7XQ4P',
                    icon: Icons.key_outlined,
                    textCapitalization: TextCapitalization.characters,
                    textInputAction: TextInputAction.done,
                    autofocus: true,
                    enabled: invite == null && !_checking,
                    error: _error,
                    onSubmitted: (_) => _lookup(),
                    formFieldKey: const ValueKey('invite-code'),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'Enter it exactly as your lender sent it.',
                    style: AppText.fine,
                  ),
                  const SizedBox(height: 22),
                  if (invite == null) ...[
                    AppButton(
                      label: 'Verify code',
                      busy: _checking,
                      onPressed: _lookup,
                      icon: Icons.arrow_forward_rounded,
                    ),
                  ] else ...[
                    // Who invited whom — verified against the server before the
                    // client commits any personal data.
                    NoticeBanner(
                      tone: TileTone.green,
                      title:
                          '${invite.businessName} invited '
                          '${invite.clientName}',
                      message: (invite.phoneMasked ?? '').isNotEmpty
                          ? 'For the phone ending ${invite.phoneMasked}'
                          : 'Confirm this is your lender before you continue.',
                    ),
                    const SizedBox(height: 16),
                    AppButton(
                      label: 'Create my account',
                      onPressed: _continue,
                      icon: Icons.arrow_forward_rounded,
                    ),
                    const SizedBox(height: 2),
                    TextButton(
                      onPressed: () => setState(() {
                        _invite = null;
                        _codeCtrl.clear();
                      }),
                      child: Text(
                        'Use a different code',
                        style: AppText.linkLabel.copyWith(fontSize: 12.5),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
