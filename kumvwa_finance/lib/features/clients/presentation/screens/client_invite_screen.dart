import 'package:flutter/material.dart';
import 'package:kumvwa_finance/core/widgets/image_decode.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/color_x.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/core/utils/validators.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/app_checkbox.dart';
import 'package:kumvwa_finance/core/widgets/app_field.dart';
import 'package:kumvwa_finance/core/widgets/app_state.dart';
import 'package:kumvwa_finance/core/widgets/dome_header.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/core/widgets/skeleton.dart';
import 'package:kumvwa_finance/features/clients/data/invite_repository.dart';
import 'package:kumvwa_finance/features/clients/domain/client_invite.dart';

/// Account creation from an invite code (Option-A onboarding): the code
/// verifies WHO invited whom, this form sets the name + password, and the
/// KYC details (NRC / DOB / address) are completed post-login in the
/// profile wizard — which gates the loan features until 100%.
class ClientInviteScreen extends ConsumerWidget {
  const ClientInviteScreen({super.key, required this.code});

  final String code;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final inviteAsync = ref.watch(inviteByCodeProvider(code));

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: inviteAsync.when(
        loading: () => const Padding(
          padding: EdgeInsets.all(16),
          child: Column(
            children: [
              SizedBox(height: 24),
              Skeleton(width: double.infinity, height: 64, radius: 14),
              SizedBox(height: 20),
              SkeletonCard(),
              SizedBox(height: 9),
              SkeletonCard(),
              SizedBox(height: 9),
              SkeletonCard(showBadge: true),
            ],
          ),
        ),
        error: (e, _) => _ErrorView(
          message: e is InviteException
              ? e.message
              : 'This invite code is invalid or has expired. '
                    'Please ask your lender to send a new one.',
        ),
        data: (invite) => invite.completed
            ? const _AlreadyCompletedView()
            : _AccountForm(invite: invite),
      ),
    );
  }
}

// ---------- error: bad / expired / used code ----------

class _ErrorView extends StatelessWidget {
  const _ErrorView({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: EdgeInsets.zero,
      children: [
        const LenderDomeHeader(
          title: 'Invite not found',
          subtitle: 'This link is no longer usable',
        ),
        AppStateView(
          icon: Icons.link_off_rounded,
          tone: TileTone.red,
          title: 'We could not open this invite',
          message: message,
          actionLabel: 'Go to sign in',
          onAction: () => context.go('/login'),
        ),
      ],
    );
  }
}

// ---------- already claimed ----------

class _AlreadyCompletedView extends StatelessWidget {
  const _AlreadyCompletedView();

  @override
  Widget build(BuildContext context) {
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: EdgeInsets.zero,
      children: [
        const LenderDomeHeader(
          title: 'Code already used',
          subtitle: 'Your account is waiting for you',
        ),
        AppStateView(
          icon: Icons.task_alt_rounded,
          tone: TileTone.green,
          title: 'This invite has been claimed',
          message: 'If it was you, sign in with your phone number to continue.',
          actionLabel: 'Go to sign in',
          onAction: () => context.go('/login'),
        ),
      ],
    );
  }
}

// ---------- account creation (name + password + consent) ----------
// KYC (NRC / DOB / address) is intentionally NOT collected here — it is
// completed post-login in the profile wizard, which gates loan features
// until the profile reaches 100%.

/// The dome header these screens share. Wraps [DomeHeader] so the invite flow
/// reads as part of the same brand as sign-in and registration.
class LenderDomeHeader extends StatelessWidget {
  const LenderDomeHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.onBack,
  });

  final String title;
  final String? subtitle;
  final VoidCallback? onBack;

  @override
  Widget build(BuildContext context) {
    return DomeHeader(
      small: true,
      // The dome is the first item of the page's scroll view, so it carries the
      // status-bar inset itself.
      padding: EdgeInsets.fromLTRB(
        AppInsets.page,
        MediaQuery.paddingOf(context).top + 16,
        AppInsets.page,
        22,
      ),
      child: DomeTitle(title: title, subtitle: subtitle, onBack: onBack),
    );
  }
}

class _AccountForm extends ConsumerStatefulWidget {
  const _AccountForm({required this.invite});

  final ClientInvite invite;

  @override
  ConsumerState<_AccountForm> createState() => _AccountFormState();
}

class _AccountFormState extends ConsumerState<_AccountForm> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _nameCtrl;
  final _passwordCtrl = TextEditingController();
  var _consent = false;
  var _agreeError = false;
  var _submitting = false;
  var _done = false;
  String? _error;

  ClientInvite get invite => widget.invite;

  @override
  void initState() {
    super.initState();
    _nameCtrl = TextEditingController(text: invite.clientName);
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _agreeError = !_consent;
      _error = null;
    });
    if (!(_formKey.currentState?.validate() ?? false)) return;
    if (!_consent) return;

    setState(() => _submitting = true);
    try {
      await ref
          .read(inviteRepositoryProvider)
          .submitAccount(
            code: invite.code,
            fullName: _nameCtrl.text,
            password: _passwordCtrl.text,
            consent: _consent,
          );
      if (mounted) setState(() => _done = true);
    } catch (e) {
      if (mounted) {
        setState(() {
          _submitting = false;
          _error = e is InviteException
              ? e.message
              : 'Could not create your account. Check your connection.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_done) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.zero,
        children: [
          const LenderDomeHeader(
            title: 'You are in',
            subtitle: 'Finish your profile to request a loan',
          ),
          const AppStateView(
            icon: Icons.check_circle_outline_rounded,
            tone: TileTone.green,
            title: 'Account created',
            message:
                'Your account is ready. Log in with your phone number to '
                'complete your profile and request your first loan.',
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppInsets.form),
            child: AppButton(
              label: 'Go to sign in',
              onPressed: () => context.go('/login'),
            ),
          ),
        ],
      );
    }

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: EdgeInsets.zero,
      children: [
        LenderDomeHeader(
          title: 'Create your account',
          subtitle: 'Welcome, ${invite.clientName}',
          onBack: () => context.canPop() ? context.pop() : context.go('/login'),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(
            AppInsets.form,
            20,
            AppInsets.form,
            32,
          ),
          child: Form(
            key: _formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // The lender's mark, colour and tagline arrive with the
                // public invite lookup — so the borrower sees who invited
                // them before typing anything.
                AppCard(
                  child: Row(
                    children: [
                      _LenderMark(invite: invite),
                      const SizedBox(width: 11),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              invite.businessName,
                              style: AppText.rowTitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                            if (invite.tagline != null &&
                                invite.tagline!.trim().isNotEmpty) ...[
                              const SizedBox(height: 2),
                              Text(
                                invite.tagline!,
                                style: AppText.rowSub,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  '${invite.businessName} is your lender and invited you to '
                  'the Kumvwa Finance app.',
                  style: AppText.paragraph,
                ),
                const SizedBox(height: 20),
                AppField(
                  label: 'Full name',
                  icon: Icons.person_outline_rounded,
                  controller: _nameCtrl,
                  textCapitalization: TextCapitalization.words,
                  textInputAction: TextInputAction.next,
                  enabled: !_submitting,
                  validator: (v) => Validators.required(v, field: 'Full name'),
                ),
                const SizedBox(height: 12),
                AppField(
                  label: 'Password',
                  icon: Icons.lock_outline_rounded,
                  controller: _passwordCtrl,
                  hint: 'Min 8 characters',
                  obscure: true,
                  textInputAction: TextInputAction.done,
                  enabled: !_submitting,
                  validator: Validators.password,
                ),
                const SizedBox(height: 14),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: AppCheckbox(
                        checked: _consent,
                        onChanged: (v) => setState(() {
                          _consent = v;
                          _agreeError = false;
                        }),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: GestureDetector(
                        onTap: () => setState(() {
                          _consent = !_consent;
                          _agreeError = false;
                        }),
                        child: Text(
                          'I agree that ${invite.businessName} and Kumvwa '
                          '(the platform it uses) may keep my KYC details '
                          'for lending decisions.',
                          style: AppText.fine,
                        ),
                      ),
                    ),
                  ],
                ),
                if (_agreeError) ...[
                  const SizedBox(height: 5),
                  const Text(
                    'Please accept to continue.',
                    style: AppText.fieldError,
                  ),
                ],
                if (_error != null) ...[
                  const SizedBox(height: 12),
                  NoticeBanner(tone: TileTone.red, message: _error!),
                ],
                const SizedBox(height: 22),
                AppButton(
                  label: 'Create account',
                  onPressed: _submit,
                  busy: _submitting,
                ),
                const SizedBox(height: 12),
                const Text(
                  'Your NRC, date of birth and address are completed after '
                  'you sign in.',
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

// ---------- the inviting lender's mark (pre-login white-label) ----------

/// The lender's uploaded logo (a presigned storage URL), or their initials on
/// their brand colour when no logo is set — same contract as `LenderAvatar`,
/// without needing the signed-in lender map.
class _LenderMark extends StatelessWidget {
  const _LenderMark({required this.invite});

  final ClientInvite invite;

  static const _size = 44.0;

  @override
  Widget build(BuildContext context) {
    final color = invite.primaryColor.toColor() ?? AppColors.blue600;
    final logo = invite.logoUrl;

    return Container(
      width: _size,
      height: _size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      child: logo == null
          ? _initials(_size)
          : ClipOval(
              child: Image.network(
                logo,
                width: _size,
                height: _size,
                cacheWidth: decodeWidthFor(context, _size),
                fit: BoxFit.cover,
                // A dead/expired presigned URL must degrade, never break the
                // first screen a borrower ever sees.
                errorBuilder: (_, _, _) => _initials(_size),
              ),
            ),
    );
  }

  Widget _initials(double size) => Text(
    Fmt.initials(invite.businessName),
    style: TextStyle(
      fontSize: size * 0.3,
      fontWeight: FontWeight.w700,
      color: Colors.white,
    ),
  );
}
