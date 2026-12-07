import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/app_field.dart';
import 'package:kumvwa_finance/core/widgets/app_phone_field.dart';
import 'package:kumvwa_finance/features/auth/data/auth_repository.dart';
import 'package:kumvwa_finance/features/auth/domain/user_session.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';
import 'package:kumvwa_finance/features/auth/presentation/password_reset_controller.dart';
import 'package:kumvwa_finance/features/auth/presentation/screens/login_screen.dart';
import 'package:kumvwa_finance/features/auth/presentation/screens/password_reset_screen.dart';
import 'package:kumvwa_finance/features/auth/presentation/screens/splash_screen.dart';

/// Screen-level guards for sign-in and recovery.
///
/// `flutter test` substitutes a font whose glyphs are a full em square, so text
/// here measures wider than Poppins on a device: anything that fits at 320dp in
/// these tests has real slack on a phone.
class _FakeAuthRepository implements AuthRepository {
  final List<({String phone, String password})> logins = [];
  final List<({String? phone, String? email})> resetRequests = [];
  final List<({String phone, String code})> resetVerifications = [];
  final List<
    ({
      String? phone,
      String? email,
      String? code,
      String? otpToken,
      String newPassword,
    })
  >
  resets = [];

  Object? loginError;

  static const _session = UserSession(
    token: 'token',
    userId: 'user',
    displayName: 'Mwansa Bwalya',
    phone: '+260971234567',
    role: 'client',
  );

  @override
  Future<UserSession> login({
    required String phone,
    required String password,
  }) async {
    logins.add((phone: phone, password: password));
    final failure = loginError;
    if (failure != null) throw failure;
    return _session;
  }

  @override
  Future<String?> requestPasswordReset({String? phone, String? email}) async {
    resetRequests.add((phone: phone, email: email));
    return '123456';
  }

  @override
  Future<String> verifyPasswordResetCode({
    required String phone,
    required String code,
  }) async {
    resetVerifications.add((phone: phone, code: code));
    return 'otp-token';
  }

  @override
  Future<void> resetPassword({
    String? phone,
    String? email,
    String? code,
    String? otpToken,
    required String newPassword,
  }) async {
    resets.add((
      phone: phone,
      email: email,
      code: code,
      otpToken: otpToken,
      newPassword: newPassword,
    ));
  }

  @override
  Future<UserSession?> restoreSession() async => null;

  @override
  Future<LenderSignInResult> loginLender({
    required String email,
    required String password,
  }) => Future<LenderSignInResult>.error(const AuthException('nope'));

  @override
  Future<UserSession> verifyLenderOtp({
    required String preToken,
    required String code,
  }) => Future<UserSession>.error(const AuthException('nope'));

  @override
  Future<UserSession> redeemLenderAccessCode(String code) =>
      Future<UserSession>.error(const AuthException('nope'));

  @override
  Future<void> logout() async {}

  @override
  Future<UserSession?> refreshProfileImage() async => null;
}

void main() {
  setUpAll(() {});

  Future<void> pumpAt(
    WidgetTester tester,
    Widget child, {
    Size size = const Size(360, 780),
    _FakeAuthRepository? repo,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    final router = GoRouter(
      initialLocation: '/',
      routes: [
        GoRoute(path: '/', builder: (_, _) => child),
        GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
        GoRoute(
          path: '/forgot-password',
          builder: (_, state) => PasswordResetScreen(
            initialAudience: state.uri.queryParameters['audience'] == 'lender'
                ? ResetAudience.lender
                : ResetAudience.borrower,
            initialIdentifier: state.uri.queryParameters['identifier'] ?? '',
          ),
        ),
        GoRoute(
          path: '/register/client',
          builder: (_, _) => const Scaffold(body: Text('REGISTER_ROUTE')),
        ),
        GoRoute(
          path: '/splash',
          builder: (_, _) => const Scaffold(body: Text('SPLASH_ROUTE')),
        ),
      ],
    );
    addTearDown(router.dispose);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          splashHoldDurationProvider.overrideWithValue(Duration.zero),
          authRepositoryProvider.overrideWithValue(
            repo ?? _FakeAuthRepository(),
          ),
        ],
        child: MaterialApp.router(routerConfig: router),
      ),
    );
    await tester.pump();
  }

  group('SplashScreen', () {
    testWidgets('uses the brand mark and the shared button system', (
      tester,
    ) async {
      await pumpAt(tester, const SplashScreen());

      // The brand lockup is on the stage above the carousel.
      expect(
        find.byWidgetPredicate(
          (w) =>
              w is Image &&
              (w.image as AssetImage).assetName ==
                  'assets/images/kumvwa_logo.png',
        ),
        findsOneWidget,
      );
      expect(find.text('Borrow with confidence.'), findsOneWidget);
      expect(find.widgetWithText(AppButton, 'Get Started'), findsOneWidget);
      expect(find.widgetWithText(AppButton, 'Sign in'), findsOneWidget);
    });

    testWidgets('fits the narrowest phone without clipping the button', (
      tester,
    ) async {
      await pumpAt(tester, const SplashScreen(), size: const Size(320, 568));
      expect(tester.takeException(), isNull);
      expect(find.widgetWithText(AppButton, 'Get Started'), findsOneWidget);
    });

    testWidgets('fits a tall phone too', (tester) async {
      await pumpAt(tester, const SplashScreen(), size: const Size(412, 915));
      expect(tester.takeException(), isNull);
    });
  });

  group('LoginScreen', () {
    testWidgets('opens on the borrower form, with recovery one tap away', (
      tester,
    ) async {
      await pumpAt(tester, const LoginScreen());

      expect(find.byType(AppPhoneField), findsOneWidget);
      expect(find.text('Forgot password?'), findsOneWidget);
      expect(find.text("I'm a lender"), findsOneWidget);
      expect(find.widgetWithText(AppButton, 'Sign in'), findsOneWidget);
      // Lender fields are not competing with the borrower form.
      expect(find.text('Email'), findsNothing);
    });

    testWidgets('switches to email sign-in without leaving the screen', (
      tester,
    ) async {
      await pumpAt(tester, const LoginScreen());

      await tester.tap(find.text("I'm a lender"));
      await tester.pumpAndSettle();

      expect(find.byType(AppPhoneField), findsNothing);
      expect(find.widgetWithText(AppField, 'Email'), findsOneWidget);
      expect(find.text('Sign in as a borrower'), findsOneWidget);
    });

    testWidgets('blocks an empty submit and names both fields', (tester) async {
      final repo = _FakeAuthRepository();
      await pumpAt(tester, const LoginScreen(), repo: repo);

      await tester.tap(find.widgetWithText(AppButton, 'Sign in'));
      await tester.pumpAndSettle();

      expect(find.text('Phone number is required'), findsOneWidget);
      expect(find.text('Password is required'), findsOneWidget);
      expect(repo.logins, isEmpty);
    });

    testWidgets('submits the phone and password it was given', (tester) async {
      final repo = _FakeAuthRepository();
      await pumpAt(tester, const LoginScreen(), repo: repo);

      await tester.enterText(find.byType(TextField).at(0), '971234567');
      await tester.enterText(find.byType(TextField).at(1), 'kumvwa123');
      await tester.tap(find.widgetWithText(AppButton, 'Sign in'));
      await tester.pumpAndSettle();

      expect(repo.logins.single.phone, '971234567');
      expect(repo.logins.single.password, 'kumvwa123');
    });

    testWidgets('shows a rejected sign-in under the password field', (
      tester,
    ) async {
      final repo = _FakeAuthRepository()
        ..loginError = const AuthException(
          'Phone number or password is incorrect',
        );
      await pumpAt(tester, const LoginScreen(), repo: repo);

      await tester.enterText(find.byType(TextField).at(0), '971234567');
      await tester.enterText(find.byType(TextField).at(1), 'wrongpass');
      await tester.tap(find.widgetWithText(AppButton, 'Sign in'));
      await tester.pumpAndSettle();

      // Inline: the message is part of the field, not a transient snackbar.
      expect(
        find.text('Phone number or password is incorrect'),
        findsOneWidget,
      );
      expect(find.byType(SnackBar), findsNothing);
    });

    testWidgets('routes "Forgot password?" to recovery with the typed phone', (
      tester,
    ) async {
      await pumpAt(tester, const LoginScreen());

      await tester.enterText(find.byType(TextField).at(0), '971234567');
      await tester.tap(find.text('Forgot password?'));
      await tester.pumpAndSettle();

      expect(find.text('Reset your password'), findsOneWidget);
      expect(find.byType(TextField), findsOneWidget);
    });

    testWidgets('gives the password toggle a 48dp target', (tester) async {
      await pumpAt(tester, const LoginScreen());

      final eye = find.byTooltip('Show password');
      expect(eye, findsOneWidget);
      final size = tester.getSize(eye);
      expect(size.width, greaterThanOrEqualTo(48));
      expect(size.height, greaterThanOrEqualTo(48));

      await tester.tap(eye);
      await tester.pump();
      expect(
        tester.widget<TextField>(find.byType(TextField).at(1)).obscureText,
        isFalse,
      );
    });

    testWidgets('does not overflow on the narrowest phone', (tester) async {
      await pumpAt(
        tester,
        const LoginScreen(),
        size: const Size(320, 568),
        repo: _FakeAuthRepository(),
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('the lender form does not overflow either', (tester) async {
      await pumpAt(tester, const LoginScreen(), size: const Size(320, 568));

      await tester.tap(find.text("I'm a lender"));
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
    });
  });

  group('PasswordResetScreen', () {
    testWidgets('borrower verifies an SMS code before choosing a password', (
      tester,
    ) async {
      final repo = _FakeAuthRepository();
      await pumpAt(
        tester,
        const PasswordResetScreen(initialIdentifier: '971234567'),
        repo: repo,
      );

      expect(find.text('Reset your password'), findsOneWidget);
      await tester.tap(find.widgetWithText(AppButton, 'Send code'));
      await tester.pumpAndSettle();

      expect(repo.resetRequests.single.phone, '971234567');
      expect(find.text('Check your messages'), findsOneWidget);

      await tester.enterText(find.byType(TextField).first, '123456');
      await tester.tap(find.widgetWithText(AppButton, 'Continue'));
      await tester.pumpAndSettle();

      expect(repo.resetVerifications.single.code, '123456');
      expect(find.text('Choose a new password'), findsOneWidget);

      await tester.enterText(find.byType(TextField).at(0), 'newpass123');
      await tester.enterText(find.byType(TextField).at(1), 'newpass123');
      await tester.tap(find.widgetWithText(AppButton, 'Update password'));
      await tester.pumpAndSettle();

      expect(repo.resets.single.otpToken, 'otp-token');
      expect(repo.resets.single.newPassword, 'newpass123');
      expect(find.text('Your new password is ready'), findsOneWidget);
    });

    testWidgets('lender sends the emailed code straight to the reset call', (
      tester,
    ) async {
      final repo = _FakeAuthRepository();
      await pumpAt(
        tester,
        const PasswordResetScreen(initialAudience: ResetAudience.lender),
        repo: repo,
      );

      expect(find.text('Reset your lender password'), findsOneWidget);
      await tester.enterText(find.byType(TextField).first, 'owner@sacco.zm');
      await tester.tap(find.widgetWithText(AppButton, 'Send code'));
      await tester.pumpAndSettle();

      expect(repo.resetRequests.single.email, 'owner@sacco.zm');
      expect(find.text('Check your inbox'), findsOneWidget);

      await tester.enterText(find.byType(TextField).first, '123456');
      await tester.tap(find.widgetWithText(AppButton, 'Continue'));
      await tester.pumpAndSettle();

      // Email recovery proves identity with the code itself — no OTP exchange.
      expect(repo.resetVerifications, isEmpty);
      expect(find.text('Choose a new password'), findsOneWidget);

      await tester.enterText(find.byType(TextField).at(0), 'newpass123');
      await tester.enterText(find.byType(TextField).at(1), 'newpass123');
      await tester.tap(find.widgetWithText(AppButton, 'Update password'));
      await tester.pumpAndSettle();

      expect(repo.resets.single.email, 'owner@sacco.zm');
      expect(repo.resets.single.code, '123456');
    });

    testWidgets('refuses a mismatched confirmation without calling the API', (
      tester,
    ) async {
      final repo = _FakeAuthRepository();
      await pumpAt(
        tester,
        const PasswordResetScreen(initialIdentifier: '971234567'),
        repo: repo,
      );

      await tester.tap(find.widgetWithText(AppButton, 'Send code'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, '123456');
      await tester.tap(find.widgetWithText(AppButton, 'Continue'));
      await tester.pumpAndSettle();

      await tester.enterText(find.byType(TextField).at(0), 'newpass123');
      await tester.enterText(find.byType(TextField).at(1), 'different1');
      await tester.tap(find.widgetWithText(AppButton, 'Update password'));
      await tester.pumpAndSettle();

      expect(find.text('Passwords do not match'), findsOneWidget);
      expect(repo.resets, isEmpty);
    });
  });
}
