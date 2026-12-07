import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/validators.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/app_field.dart';
import 'package:kumvwa_finance/core/widgets/app_phone_field.dart';
import 'package:kumvwa_finance/core/widgets/dome_header.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/features/auth/presentation/password_reset_controller.dart';

/// One recovery screen for both account types.
///
/// The two paths differ only in how identity is proved: a borrower gets an SMS
/// code that is exchanged for a token, a lender gets an emailed code that is
/// sent straight to the reset call. Presenting them as the same four steps
/// keeps the borrower path — the one most people take — free of a choice.
class PasswordResetScreen extends ConsumerStatefulWidget {
  const PasswordResetScreen({
    super.key,
    this.initialAudience = ResetAudience.borrower,
    this.initialIdentifier = '',
  });

  final ResetAudience initialAudience;

  /// Prefills the phone or email the user already typed on the sign-in form.
  final String initialIdentifier;

  @override
  ConsumerState<PasswordResetScreen> createState() =>
      _PasswordResetScreenState();
}

class _PasswordResetScreenState extends ConsumerState<PasswordResetScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _identifierCtrl;
  final _codeCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _confirmCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _identifierCtrl = TextEditingController(text: widget.initialIdentifier);
  }

  @override
  void dispose() {
    _identifierCtrl.dispose();
    _codeCtrl.dispose();
    _passwordCtrl.dispose();
    _confirmCtrl.dispose();
    super.dispose();
  }

  PasswordResetController get _controller => ref.read(
    passwordResetControllerProvider(widget.initialAudience).notifier,
  );

  void _back() {
    final step = ref
        .read(passwordResetControllerProvider(widget.initialAudience))
        .step;
    switch (step) {
      case ResetStep.identify:
        if (context.canPop()) {
          context.pop();
        } else {
          context.go('/login');
        }
      case ResetStep.verify:
        _controller.backToIdentify();
      case ResetStep.password:
        _controller.backToVerify();
      case ResetStep.done:
        context.go('/login');
    }
  }

  Future<void> _sendCode() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    await _controller.sendCode(_identifierCtrl.text);
  }

  Future<void> _resend() => _controller.sendCode(_identifierCtrl.text);

  Future<void> _confirmCode() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    await _controller.confirmCode(_codeCtrl.text);
  }

  Future<void> _setPassword() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    await _controller.setPassword(_passwordCtrl.text);
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(
      passwordResetControllerProvider(widget.initialAudience),
    );
    final error = state.errorMessage;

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
                title: _titleFor(state),
                subtitle: _subtitleFor(state),
                onBack: _back,
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(
                AppInsets.form,
                24,
                AppInsets.form,
                36,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (error != null) ...[
                    NoticeBanner(
                      message: error,
                      tone: TileTone.red,
                      title: 'Could not continue',
                    ),
                    const SizedBox(height: 18),
                  ],
                  switch (state.step) {
                    ResetStep.identify => _identifyStep(state),
                    ResetStep.verify => _verifyStep(state),
                    ResetStep.password => _passwordStep(state),
                    ResetStep.done => _doneStep(),
                  },
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  String _titleFor(PasswordResetState state) {
    final who = state.isBorrower ? 'your' : 'your lender';
    return switch (state.step) {
      ResetStep.identify => 'Reset $who password',
      ResetStep.verify =>
        'Check your ${state.isBorrower ? 'messages' : 'inbox'}',
      ResetStep.password => 'Choose a new password',
      ResetStep.done => 'Password updated',
    };
  }

  String _subtitleFor(PasswordResetState state) => switch (state.step) {
    ResetStep.identify =>
      state.isBorrower
          ? 'We will text a six-digit code to the number your lender has on file.'
          : 'We will email a six-digit code to your lender account address.',
    ResetStep.verify =>
      state.isBorrower
          ? 'Enter the code we sent to ${state.identifier}.'
          : 'Enter the code we emailed to ${state.identifier}.',
    ResetStep.password =>
      'Use at least 8 characters. Anyone signed in elsewhere will be signed out.',
    ResetStep.done => 'You can sign in with your new password.',
  };

  Widget _identifyStep(PasswordResetState state) {
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (state.isBorrower)
            AppPhoneField(
              label: 'Phone number',
              controller: _identifierCtrl,
              hint: '97 123 4567',
              validator: Validators.zmPhone,
              enabled: !state.isSubmitting,
              onSubmitted: (_) => _sendCode(),
              formFieldKey: const ValueKey('reset-phone'),
            )
          else
            AppField(
              label: 'Email',
              controller: _identifierCtrl,
              hint: 'name@business.co.zm',
              icon: Icons.mail_outline_rounded,
              keyboardType: TextInputType.emailAddress,
              textInputAction: TextInputAction.done,
              enabled: !state.isSubmitting,
              validator: Validators.email,
              onSubmitted: (_) => _sendCode(),
              formFieldKey: const ValueKey('reset-email'),
            ),
          const SizedBox(height: 8),
          Text(
            state.isBorrower
                ? 'Your phone number registered with your lender.'
                : 'Your lender account email.',
            style: AppText.fine,
          ),
          const SizedBox(height: 24),
          AppButton(
            label: 'Send code',
            busy: state.isSubmitting,
            onPressed: _sendCode,
            icon: Icons.sms_outlined,
          ),
        ],
      ),
    );
  }

  Widget _verifyStep(PasswordResetState state) {
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppField(
            label: 'Six-digit code',
            icon: Icons.pin_outlined,
            controller: _codeCtrl,
            hint: '123456',
            keyboardType: TextInputType.number,
            maxLength: 6,
            textInputAction: TextInputAction.done,
            enabled: !state.isSubmitting,
            validator: (value) => (value?.trim().length ?? 0) == 6
                ? null
                : 'Enter the 6-digit code',
            onSubmitted: (_) => _confirmCode(),
            formFieldKey: const ValueKey('reset-code'),
          ),
          if (state.devCode != null) ...[
            const SizedBox(height: 10),
            NoticeBanner(
              tone: TileTone.blue,
              title: 'Development code',
              message: state.devCode!,
            ),
          ],
          const SizedBox(height: 22),
          AppButton(
            label: 'Continue',
            busy: state.isSubmitting,
            onPressed: _confirmCode,
            icon: Icons.arrow_forward_rounded,
          ),
          const SizedBox(height: 4),
          Wrap(
            alignment: WrapAlignment.center,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              TextButton(
                onPressed: state.canResend ? _resend : null,
                child: Text('Resend code', style: AppText.linkLabel),
              ),
              TextButton(
                onPressed: state.isSubmitting
                    ? null
                    : () {
                        _codeCtrl.clear();
                        _controller.backToIdentify();
                      },
                child: Text(
                  state.isBorrower ? 'Change number' : 'Change email',
                  style: AppText.linkLabel,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _passwordStep(PasswordResetState state) {
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppField(
            label: 'New password',
            icon: Icons.lock_outline_rounded,
            controller: _passwordCtrl,
            hint: 'At least 8 characters',
            obscure: true,
            textInputAction: TextInputAction.next,
            enabled: !state.isSubmitting,
            validator: Validators.password,
            formFieldKey: const ValueKey('reset-password'),
          ),
          const SizedBox(height: 14),
          AppField(
            label: 'Confirm new password',
            icon: Icons.lock_outline_rounded,
            controller: _confirmCtrl,
            hint: 'Type it again',
            obscure: true,
            textInputAction: TextInputAction.done,
            enabled: !state.isSubmitting,
            validator: (value) =>
                value == _passwordCtrl.text ? null : 'Passwords do not match',
            onSubmitted: (_) => _setPassword(),
            formFieldKey: const ValueKey('reset-confirm'),
          ),
          const SizedBox(height: 24),
          AppButton(
            label: 'Update password',
            busy: state.isSubmitting,
            onPressed: _setPassword,
            icon: Icons.lock_reset_rounded,
          ),
        ],
      ),
    );
  }

  Widget _doneStep() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Center(
          child: IconTile(
            tone: TileTone.green,
            icon: Icons.check_rounded,
            size: 56,
          ),
        ),
        const SizedBox(height: 18),
        Text(
          'Your new password is ready',
          textAlign: TextAlign.center,
          style: AppText.cardTitle.copyWith(fontSize: 18),
        ),
        const SizedBox(height: 6),
        Text(
          'Every device signed in to this account was signed out. Use the new password from now on.',
          textAlign: TextAlign.center,
          style: AppText.paragraph.copyWith(color: AppColors.muted),
        ),
        const SizedBox(height: 26),
        AppButton(
          label: 'Back to sign in',
          onPressed: () => context.go('/login'),
          icon: Icons.login_rounded,
        ),
      ],
    );
  }
}
