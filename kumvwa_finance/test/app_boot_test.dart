import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:kumvwa_finance/app.dart';
import 'package:kumvwa_finance/core/splash/kumvwa_splash.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';

void main() {
  const storageChannel = MethodChannel(
    'plugins.it_nomads.com/flutter_secure_storage',
  );

  setUpAll(() {
    // Never hit the network for fonts in tests.
  });

  // Regression guard for the Phase 4 router dead-end: the cold-start gate is a
  // waiting room. Once session restore resolves it must always bounce
  // somewhere — never sit there animating forever.
  testWidgets('boot always resolves — lands on Login when logged out', (
    tester,
  ) async {
    // No stored session: `read` returns null → logged out.
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, (call) async => null);
    addTearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(storageChannel, null);
    });

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          // Skip the brand moment — tests assert state transitions, not the
          // splash's on-screen duration. This is also the switch that keeps
          // every other widget test off the splash widget.
          splashHoldDurationProvider.overrideWithValue(Duration.zero),
        ],
        child: const KumvwaApp(),
      ),
    );

    // A zeroed hold means no brand moment at all: the router is in charge from
    // the first frame, while the session restore still resolves.
    expect(find.byType(KumvwaSplash), findsNothing);

    // Let the async restore resolve, then let the router re-run its redirect.
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    // Fail-safe: even if the platform read never answered, AuthController's
    // 6s timeout must still land us on Login rather than trapping the gate.
    await tester.pump(const Duration(seconds: 7));

    expect(find.byType(KumvwaSplash), findsNothing);
    expect(find.text('Get Started'), findsOneWidget);
  });

  // The test above zeroes the hold, so on its own it would still pass if the
  // brand moment had quietly stopped working. This one uses the shipped
  // duration and pins the splash as genuinely on screen for it.
  testWidgets('splash holds for the brand beat before leaving', (tester) async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storageChannel, (call) async => null);
    addTearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(storageChannel, null);
    });

    await tester.pumpWidget(const ProviderScope(child: KumvwaApp()));

    expect(find.byType(KumvwaSplash), findsOneWidget);

    // An instant restore must not cut the brand moment short.
    await tester.pump(const Duration(milliseconds: 400));
    expect(
      find.byType(KumvwaSplash),
      findsOneWidget,
      reason: 'restore resolves in ms, but the splash is a brand moment',
    );

    await tester.pump(const Duration(milliseconds: 1000));
    expect(find.byType(KumvwaSplash), findsOneWidget);

    // Past the sequence (2.4s) it must move on, or the app is a splash screen.
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 250));
      await tester.pump();
      if (find.byType(KumvwaSplash).evaluate().isEmpty) break;
      debugPrint('still on splash after ${(i + 1) * 250}ms of extra pumping');
    }
    expect(find.byType(KumvwaSplash), findsNothing);
    // Logged out: the marketing landing page took over from the brand splash.
    expect(find.text('Get Started'), findsOneWidget);

    // Let the boot-time client-gate request settle so no timer outlives the
    // test (the router kicks it off as soon as the app mounts).
    await tester.pump(const Duration(seconds: 10));
  });
}
