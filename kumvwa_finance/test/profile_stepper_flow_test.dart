import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:kumvwa_finance/features/auth/domain/user_session.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';
import 'package:kumvwa_finance/features/clients/data/clients_repository.dart';
import 'package:kumvwa_finance/features/onboarding/presentation/screens/profile_stepper_screen.dart';

/// Confirms the borrower's 3-step registration stepper really walks
/// employment → NRC → kin and does not submit (or leave) early.
class _Authed extends AuthController {
  @override
  AuthState build() => const AuthState.authenticated(
    UserSession(
      token: 't',
      userId: 'clt_001',
      displayName: 'Mwansa Bwalya',
      phone: '0971112233',
      role: 'client',
      profileComplete: true,
      profilePercent: 100,
    ),
  );
}

void main() {
  setUpAll(() {});

  testWidgets('stepper advances through all three steps', (tester) async {
    await tester.binding.setSurfaceSize(const Size(800, 2000));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authControllerProvider.overrideWith(_Authed.new),
          clientMeProvider.overrideWith(
            (ref) async => clientProfileFromJson(const {
              'fullName': 'Mwansa Bwalya',
              'phone': '0971112233',
              'email': null,
            }),
          ),
        ],
        child: const MaterialApp(home: ProfileStepperScreen()),
      ),
    );
    await tester.pumpAndSettle();

    // Step 0: employment + education + income.
    await tester.enterText(
      find.byType(TextFormField).first,
      'mwansa@example.zm',
    );
    await tester.tap(find.text('Informal work'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Select education level'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Diploma').last);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Select income range'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('K1,001 to K3,000').last);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();

    // Still inside the stepper, now on the NRC step.
    expect(
      find.text('NRC photos'),
      findsOneWidget,
      reason: 'step 0 must advance to the NRC step, not leave the flow',
    );

    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();

    expect(
      find.text('Next of kin name'),
      findsOneWidget,
      reason: 'the NRC step must advance to the next-of-kin step',
    );
    expect(find.text('Submit Profile'), findsOneWidget);

    // Kin validation still holds the borrower on the last step.
    await tester.tap(find.text('Submit Profile'));
    await tester.pumpAndSettle();
    expect(find.text('Next of kin name'), findsOneWidget);
  });
}
