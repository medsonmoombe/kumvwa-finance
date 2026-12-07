import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/router/app_router.dart';
import 'package:kumvwa_finance/core/storage/last_route_store.dart';
import 'package:kumvwa_finance/core/storage/token_store.dart';
import 'package:kumvwa_finance/core/theme/app_theme.dart';
import 'package:kumvwa_finance/core/widgets/dome_header.dart';
import 'package:kumvwa_finance/features/auth/data/auth_repository.dart';
import 'package:kumvwa_finance/features/auth/domain/user_session.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';
import 'package:kumvwa_finance/features/auth/presentation/client_gate.dart';
import 'package:kumvwa_finance/features/legal/data/legal_documents_repository.dart';
import 'package:kumvwa_finance/features/loans/data/loans_repository.dart';

/// Regression guard for "Back takes me to the splash screen".
///
/// A cold start restores the remembered screen as the *only* entry in the
/// router's stack. On a tab that is fine — the shell has the tab's home under
/// it. On a pushed screen (loan detail, receipts, a legal document) there was
/// nothing to pop, so Back reached the activity and finished it, and the next
/// open replayed the splash. Back has to land on the home tab instead.
class _FakeAuthRepository implements AuthRepository {
  @override
  Future<UserSession?> restoreSession() async => const UserSession(
    token: 'test-jwt',
    userId: 'u_001',
    displayName: 'Mwansa Bwalya',
    phone: '0971234567',
    role: 'client',
    profileComplete: true,
    profilePercent: 100,
  );

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeApiClient extends ApiClient {
  _FakeApiClient() : super(tokenStore: TokenStore(), onSessionExpired: () {});

  @override
  Future<Response<dynamic>> getA(
    String path, {
    Map<String, dynamic>? query,
  }) async => Response<dynamic>(
    requestOptions: RequestOptions(path: path),
    data: <String, dynamic>{},
    statusCode: 200,
  );
}

/// Captures the platform call that finishes the activity.
List<MethodCall> _capturePlatformCalls(WidgetTester tester) {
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

bool _exited(List<MethodCall> calls) =>
    calls.any((call) => call.method == 'SystemNavigator.pop');

/// Boots the real app router as if the previous run had closed on [seeded].
Future<ProviderContainer> _boot(WidgetTester tester, String? seeded) async {
  SharedPreferences.setMockInitialValues(
    seeded == null ? <String, Object>{} : {'kumvwa.last_route': seeded},
  );
  final prefs = await SharedPreferences.getInstance();

  tester.view.physicalSize = const Size(400, 900);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  final container = ProviderContainer(
    overrides: [
      splashHoldDurationProvider.overrideWithValue(Duration.zero),
      authRepositoryProvider.overrideWithValue(_FakeAuthRepository()),
      apiClientProvider.overrideWithValue(_FakeApiClient()),
      lastRouteStoreProvider.overrideWithValue(LastRouteStore(prefs)),
      // Borrower-only gate; keep it pending so no request fires.
      clientGateProvider.overrideWith(
        (ref) => Completer<ClientGateState>().future,
      ),
      clientLoansProvider.overrideWith((ref) async => const []),
      legalDocumentsRepositoryProvider.overrideWithValue(
        MockLegalDocumentsRepository(),
      ),
    ],
  );
  addTearDown(container.dispose);

  final router = container.read(appRouterProvider);
  addTearDown(router.dispose);

  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp.router(theme: AppTheme.light(), routerConfig: router),
    ),
  );
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 200));
  }
  return container;
}

/// The screen on top of the stack (a pushed entry keeps the base route's
/// `uri`, so the last match is the one that is actually visible).
String _location(ProviderContainer container) => container
    .read(appRouterProvider)
    .routerDelegate
    .currentConfiguration
    .matches
    .last
    .matchedLocation;

Future<void> _pressSystemBack(WidgetTester tester) async {
  await tester.binding.handlePopRoute();
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 200));
  }
}

void main() {
  setUpAll(() {});

  testWidgets('Back from a restored detail screen returns to the home tab', (
    tester,
  ) async {
    final calls = _capturePlatformCalls(tester);
    final container = await _boot(tester, '/legal/terms');

    expect(
      _location(container),
      '/legal/terms',
      reason: 'the remembered screen is still the one resumed',
    );

    await _pressSystemBack(tester);

    expect(_location(container), '/c/home');
    expect(_exited(calls), isFalse, reason: 'the app must not leave');
  });

  testWidgets('the back arrow on a restored detail screen goes home too', (
    tester,
  ) async {
    final container = await _boot(tester, '/legal/terms');

    await tester.tap(find.byType(DomeBackButton));
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 200));
    }

    expect(_location(container), '/c/home');
  });

  testWidgets('a restored tab still leaves the app from its root', (
    tester,
  ) async {
    final calls = _capturePlatformCalls(tester);
    final container = await _boot(tester, '/c/home');

    expect(_location(container), '/c/home');
    await _pressSystemBack(tester);

    expect(_exited(calls), isTrue);
  });

  testWidgets('a pushed detail still pops to the tab it came from', (
    tester,
  ) async {
    final calls = _capturePlatformCalls(tester);
    final container = await _boot(tester, '/c/profile');
    final router = container.read(appRouterProvider);

    unawaited(router.push('/c/payments'));
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    expect(_location(container), '/c/payments');

    await _pressSystemBack(tester);

    expect(_location(container), '/c/profile');
    expect(_exited(calls), isFalse);
  });
}
