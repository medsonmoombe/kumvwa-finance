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
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';

/// Sign-in is borrower-first by design.
///
/// The two account types authenticate against different endpoints with
/// different proof requirements, so one combined "phone or email" field hid
/// that split and turned every mismatch into "invalid email or password".
/// Here the borrower form is the screen; a lender is one tap away, and the
/// failure message never says which kind of account a number belongs to.
enum _Mode { borrower, lender, lenderOtp }

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _phoneCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _codeCtrl = TextEditingController();

  _Mode _mode = _Mode.borrower;
  String? _preToken;
  String? _devCode;

  bool get _isLender => _mode != _Mode.borrower;

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _codeCtrl.dispose();
    super.dispose();
  }

  void _switchTo(_Mode mode) {
    ref.read(authControllerProvider.notifier).clearError();
    setState(() {
      _mode = mode;
      _preToken = null;
      _devCode = null;
      _codeCtrl.clear();
      _passwordCtrl.clear();
    });
  }

  void _openReset() {
    ref.read(authControllerProvider.notifier).clearError();
    final identifier = _isLender
        ? _emailCtrl.text.trim()
        : _phoneCtrl.text.trim();
    // The typed identifier rides along so recovery does not ask for it twice.
    context.push(
      Uri(
        path: '/forgot-password',
        queryParameters: {
          'audience': _isLender ? 'lender' : 'borrower',
          if (identifier.isNotEmpty) 'identifier': identifier,
        },
      ).toString(),
    );
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final auth = ref.read(authControllerProvider.notifier);
    switch (_mode) {
      case _Mode.borrower:
        await auth.login(_phoneCtrl.text.trim(), _passwordCtrl.text);
      case _Mode.lender:
        final result = await auth.loginLender(
          _emailCtrl.text.trim(),
          _passwordCtrl.text,
        );
        if (!mounted || result == null) return;
        if (result.needsOtp) {
          setState(() {
            _mode = _Mode.lenderOtp;
            _preToken = result.preToken;
            _devCode = result.devCode;
          });
        }
      case _Mode.lenderOtp:
        final token = _preToken;
        if (token == null) return;
        await auth.verifyLenderOtp(token, _codeCtrl.text.trim());
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final error = auth.errorMessage;
    // Redis-backed lockout arrives as a 429 with the API's own wording. It is
    // not a field error, the credentials may be perfect, so it sits above
    // the button instead of tinting the password box.
    final lockout = error != null && error.toLowerCase().contains('too many');
    final fieldError = (error == null || lockout) ? null : error;

    return Scaffold(
      backgroundColor: AppColors.card,
      body: SafeArea(
        top: false,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _LoginHero(mode: _mode, onBack: () => context.go('/splash')),
              Padding(
                padding: const EdgeInsets.fromLTRB(
                  AppInsets.form,
                  26,
                  AppInsets.form,
                  36,
                ),
                child: Form(
                  key: _formKey,
                  child: _formBody(auth, fieldError, lockout),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _formBody(AuthState auth, String? fieldError, bool lockout) {
    final busy = auth.isSubmitting;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ...switch (_mode) {
          _Mode.borrower => _borrowerFields(busy, fieldError),
          _Mode.lender => _lenderFields(busy, fieldError),
          _Mode.lenderOtp => _otpFields(busy, fieldError),
        },
        if (lockout) ...[
          NoticeBanner(
            message: auth.errorMessage!,
            tone: TileTone.amber,
            title: 'Too many attempts',
          ),
          const SizedBox(height: 18),
        ],
        AppButton(
          label: _submitLabel,
          busy: busy,
          onPressed: _submit,
          icon: switch (_mode) {
            _Mode.borrower => Icons.arrow_forward_rounded,
            _Mode.lender => Icons.arrow_forward_rounded,
            _Mode.lenderOtp => Icons.verified_rounded,
          },
        ),
        const SizedBox(height: 6),
        if (_mode == _Mode.borrower)
          TextButton(
            onPressed: busy ? null : () => _switchTo(_Mode.lender),
            child: Text(
              "I'm a lender",
              style: AppText.linkLabel.copyWith(fontSize: 12.5),
            ),
          )
        else
          TextButton(
            onPressed: busy ? null : () => _switchTo(_Mode.borrower),
            // Regular weight: the escape link must not compete with the
            // primary action or with "Forgot password?".
            child: Text(
              'Sign in as a borrower',
              style: AppText.linkLabel.copyWith(
                fontSize: 12.5,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
        if (_mode == _Mode.borrower) ...[
          const SizedBox(height: 14),
          Row(
            children: [
              const Expanded(child: Divider(color: AppColors.line2)),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 10),
                child: Text(
                  'NEW TO KUMVWA?',
                  style: AppText.eyebrowTiny.copyWith(color: AppColors.muted),
                ),
              ),
              const Expanded(child: Divider(color: AppColors.line2)),
            ],
          ),
          TextButton(
            onPressed: busy ? null : () => context.go('/register/client'),
            child: Text(
              'Register with an invite code',
              style: AppText.linkLabel,
            ),
          ),
        ],
      ],
    );
  }

  String get _submitLabel => switch (_mode) {
    _Mode.borrower => 'Sign in',
    _Mode.lender => 'Sign in',
    _Mode.lenderOtp => 'Verify and sign in',
  };

  List<Widget> _borrowerFields(bool busy, String? fieldError) => [
    AppPhoneField(
      label: 'Phone number',
      controller: _phoneCtrl,
      hint: '97 123 4567',
      enabled: !busy,
      validator: Validators.zmPhone,
      error: null,
      onSubmitted: (_) => _submit(),
      formFieldKey: const ValueKey('login-phone'),
    ),
    const SizedBox(height: 6),
    const Text(
      'Your phone number registered with your lender.',
      style: AppText.fine,
    ),
    const SizedBox(height: 16),
    AppField(
      label: 'Password',
      icon: Icons.lock_outline_rounded,
      controller: _passwordCtrl,
      hint: 'Enter your password',
      obscure: true,
      textInputAction: TextInputAction.done,
      enabled: !busy,
      error: fieldError,
      onSubmitted: (_) => _submit(),
      validator: _signInPassword,
      formFieldKey: const ValueKey('login-password'),
    ),
    const SizedBox(height: 8),
    Align(
      alignment: Alignment.centerRight,
      child: TextButton(
        onPressed: busy ? null : _openReset,
        style: TextButton.styleFrom(
          minimumSize: const Size(0, 48),
          padding: const EdgeInsets.symmetric(horizontal: 8),
        ),
        child: Text('Forgot password?', style: AppText.linkLabel),
      ),
    ),
    const SizedBox(height: 12),
  ];

  List<Widget> _lenderFields(bool busy, String? fieldError) => [
    AppField(
      label: 'Email',
      controller: _emailCtrl,
      hint: 'name@business.co.zm',
      icon: Icons.mail_outline_rounded,
      keyboardType: TextInputType.emailAddress,
      textInputAction: TextInputAction.next,
      enabled: !busy,
      validator: Validators.email,
      formFieldKey: const ValueKey('login-email'),
    ),
    const SizedBox(height: 14),
    AppField(
      label: 'Password',
      icon: Icons.lock_outline_rounded,
      controller: _passwordCtrl,
      hint: 'Enter your password',
      obscure: true,
      textInputAction: TextInputAction.done,
      enabled: !busy,
      error: fieldError,
      onSubmitted: (_) => _submit(),
      validator: _signInPassword,
      formFieldKey: const ValueKey('login-password'),
    ),
    const SizedBox(height: 8),
    Align(
      alignment: Alignment.centerRight,
      child: TextButton(
        onPressed: busy ? null : _openReset,
        // 48dp tap target: this is the one recovery path on the screen and it
        // was a 12pt word with a 44dp box.
        style: TextButton.styleFrom(
          minimumSize: const Size(0, 48),
          padding: const EdgeInsets.symmetric(horizontal: 8),
        ),
        child: Text('Forgot password?', style: AppText.linkLabel),
      ),
    ),
    const SizedBox(height: 4),
  ];

  List<Widget> _otpFields(bool busy, String? fieldError) => [
    Text(
      'Enter the six-digit code sent to ${_emailCtrl.text.trim()}.',
      style: AppText.paragraph,
    ),
    const SizedBox(height: 16),
    AppField(
      label: 'Sign-in code',
      icon: Icons.pin_outlined,
      controller: _codeCtrl,
      hint: '123456',
      keyboardType: TextInputType.number,
      maxLength: 6,
      textInputAction: TextInputAction.done,
      enabled: !busy,
      error: fieldError,
      validator: (value) =>
          (value?.trim().length ?? 0) == 6 ? null : 'Enter the 6-digit code',
      onSubmitted: (_) => _submit(),
      formFieldKey: const ValueKey('login-code'),
    ),
    if (_devCode != null) ...[
      const SizedBox(height: 12),
      NoticeBanner(
        tone: TileTone.blue,
        title: 'Development code',
        message: _devCode!,
      ),
    ],
    TextButton(
      onPressed: busy ? null : () => _switchTo(_Mode.lender),
      child: Text('Back to sign in', style: AppText.linkLabel),
    ),
  ];

  /// Sign-in must not enforce the password-creation rule: an account made
  /// before the 8-character minimum exists, and "Must be at least 8 characters"
  /// would blame the user's password for a server rejection that never ran.
  static String? _signInPassword(String? value) {
    if (value == null || value.isEmpty) return 'Password is required';
    return null;
  }
}

class _LoginHero extends StatelessWidget {
  const _LoginHero({required this.mode, required this.onBack});

  final _Mode mode;
  final VoidCallback onBack;

  @override
  Widget build(BuildContext context) {
    final topPad = MediaQuery.paddingOf(context).top;
    // Short phones: the dome was tall enough to push the Sign in button below
    // the fold, so it gives up its subtitle there rather than hide the action.
    final compact = MediaQuery.sizeOf(context).height < 700;
    final (eyebrow, title, subtitle) = switch (mode) {
      _Mode.borrower => (
        'WELCOME BACK',
        'Sign in to Kumvwa.',
        'Use the phone number your lender has on file, plus your password.',
      ),
      _Mode.lender => (
        'LENDER ACCESS',
        'Sign in to Kumvwa.',
        'Use the email and password for your lender account.',
      ),
      _Mode.lenderOtp => (
        'VERIFY THIS DEVICE',
        'Check your inbox.',
        'One last step: the six-digit code we emailed you.',
      ),
    };

    return ClipRRect(
      borderRadius: const BorderRadius.only(
        bottomLeft: Radius.circular(32),
        bottomRight: Radius.circular(32),
      ),
      child: Container(
        width: double.infinity,
        decoration: const BoxDecoration(gradient: AppGradients.navy),
        padding: EdgeInsets.fromLTRB(
          10,
          topPad + 6,
          AppInsets.form,
          compact ? 18 : 28,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            IconButton(
              onPressed: onBack,
              tooltip: 'Back',
              icon: const Icon(
                Icons.arrow_back_ios_new_rounded,
                color: Colors.white,
                size: 20,
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(left: 8, right: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    eyebrow,
                    style: AppText.eyebrow.copyWith(
                      color: AppColors.goldAccent,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text.rich(
                    TextSpan(
                      style: AppText.splashTitle.copyWith(
                        color: Colors.white,
                        fontSize: compact ? 26 : null,
                      ),
                      children: [TextSpan(text: title)],
                    ),
                  ),
                  if (!compact) ...[
                    const SizedBox(height: 8),
                    Text(
                      subtitle,
                      style: AppText.paragraph.copyWith(
                        color: AppColors.onGradientSub,
                        fontSize: 13.5,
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
