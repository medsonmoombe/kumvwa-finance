import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:kumvwa_finance/core/splash/kumvwa_splash.dart';

void main() {
  // The sequence is the launch gate: it must always end, exactly once, and it
  // must not keep animating after the hand-over.
  testWidgets('plays the full sequence and fires onFinish once', (
    tester,
  ) async {
    var finishes = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: KumvwaSplash(
          style: const KumvwaSplashStyle(totalSeconds: 0.3),
          onFinish: () => finishes++,
        ),
      ),
    );

    // Brand lockup is on screen from the first frame.
    expect(find.text('K'), findsOneWidget);
    expect(find.text('FINANCE'), findsOneWidget);

    await tester.pump(const Duration(milliseconds: 200));
    expect(finishes, 0, reason: 'the sequence must not finish early');

    await tester.pump(const Duration(milliseconds: 200));
    expect(finishes, 1);

    // Late frames (and a rebuild) never fire it again.
    await tester.pump(const Duration(milliseconds: 500));
    expect(finishes, 1);

    // Dispose the ticker-backed widget so no animation outlives the test.
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('reduced motion snaps to the finished logo', (tester) async {
    var finishes = 0;
    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(disableAnimations: true),
        child: MaterialApp(
          home: KumvwaSplash(
            style: const KumvwaSplashStyle(totalSeconds: 3.4),
            onFinish: () => finishes++,
          ),
        ),
      ),
    );

    await tester.pump();
    expect(finishes, 0);
    await tester.pump(const Duration(milliseconds: 120));
    expect(
      finishes,
      1,
      reason: 'with animations off the 3.4s sequence must not be played',
    );

    await tester.pumpWidget(const SizedBox());
  });
}
