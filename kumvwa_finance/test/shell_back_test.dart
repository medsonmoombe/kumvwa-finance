import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/theme/app_theme.dart';
import 'package:kumvwa_finance/core/widgets/client_shell.dart';

/// Regression guard for the "back closes the app" bug: the root navigator only
/// holds the shell, so Back has to be delegated to the active branch instead of
/// reaching the activity and finishing it.
void main() {
  setUpAll(() {});

  GoRouter buildRouter() => GoRouter(
    initialLocation: '/home',
    routes: [
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) => ClientShell(shell: shell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/home',
                builder: (_, _) => const Text('HOME'),
                routes: [
                  GoRoute(
                    path: 'detail',
                    builder: (_, _) => const Text('DETAIL'),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/history',
                builder: (_, _) => const Text('HISTORY'),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(path: '/alerts', builder: (_, _) => const Text('ALERTS')),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/profile',
                builder: (_, _) => const Text('PROFILE'),
              ),
            ],
          ),
        ],
      ),
    ],
  );

  /// Captures the platform calls that would finish the activity.
  List<MethodCall> capturePlatformCalls(WidgetTester tester) {
    final calls = <MethodCall>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        calls.add(call);
        return null;
      },
    );
    addTearDown(() {
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      );
    });
    return calls;
  }

  bool exited(List<MethodCall> calls) =>
      calls.any((call) => call.method == 'SystemNavigator.pop');

  Future<void> pressSystemBack(WidgetTester tester) async {
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
  }

  testWidgets('back pops the tab history instead of exiting', (tester) async {
    final platformCalls = capturePlatformCalls(tester);
    final router = buildRouter();
    addTearDown(router.dispose);

    await tester.pumpWidget(
      MaterialApp.router(theme: AppTheme.light(), routerConfig: router),
    );
    await tester.pumpAndSettle();
    expect(find.text('HOME'), findsOneWidget);

    router.go('/home/detail');
    await tester.pumpAndSettle();
    expect(find.text('DETAIL'), findsOneWidget);

    await pressSystemBack(tester);

    expect(find.text('DETAIL'), findsNothing, reason: 'the detail popped');
    expect(find.text('HOME'), findsOneWidget);
    expect(exited(platformCalls), isFalse);
  });

  testWidgets('back from another tab returns to the first tab', (tester) async {
    final platformCalls = capturePlatformCalls(tester);
    final router = buildRouter();
    addTearDown(router.dispose);

    await tester.pumpWidget(
      MaterialApp.router(theme: AppTheme.light(), routerConfig: router),
    );
    await tester.pumpAndSettle();

    router.go('/history');
    await tester.pumpAndSettle();
    expect(find.text('HISTORY'), findsOneWidget);

    await pressSystemBack(tester);

    expect(find.text('HOME'), findsOneWidget);
    expect(exited(platformCalls), isFalse);
  });

  testWidgets('back from the first tab root is the only place the app leaves', (
    tester,
  ) async {
    final platformCalls = capturePlatformCalls(tester);
    final router = buildRouter();
    addTearDown(router.dispose);

    await tester.pumpWidget(
      MaterialApp.router(theme: AppTheme.light(), routerConfig: router),
    );
    await tester.pumpAndSettle();
    expect(find.text('HOME'), findsOneWidget);

    await pressSystemBack(tester);

    expect(exited(platformCalls), isTrue);
  });
}
