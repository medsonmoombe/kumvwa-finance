import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:kumvwa_finance/app.dart';
import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/network/push_service.dart';
import 'package:kumvwa_finance/core/storage/last_route_store.dart';
import 'package:kumvwa_finance/core/util/app_log.dart';
import 'package:kumvwa_finance/features/clients/data/selected_lender_store.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Read the remembered route before the first frame: `GoRouter.initialLocation`
  // is consumed synchronously by the router, so prefs have to be warm already.
  final prefs = await SharedPreferences.getInstance();

  // One container owned by main so post-startup work (push registration)
  // shares the same provider graph — and the same authenticated ApiClient —
  // as the widget tree.
  final container = ProviderContainer(
    overrides: [
      lastRouteStoreProvider.overrideWithValue(LastRouteStore(prefs)),
      selectedLenderStoreProvider.overrideWithValue(SelectedLenderStore(prefs)),
    ],
  );

  // Errors caught by Flutter framework (widget build errors, etc.)
  FlutterError.onError = (details) {
    FlutterError.presentError(details);
    // TODO: send to crash reporting (Sentry/Firebase Crashlytics) later
    debugLog('FATAL(flutter)', details.exception, details.stack);
  };

  // Errors outside Flutter (platform channels, async zones)
  PlatformDispatcher.instance.onError = (error, stack) {
    debugLog('FATAL(platform)', error, stack);
    return true;
  };

  runApp(
    UncontrolledProviderScope(container: container, child: const KumvwaApp()),
  );

  // Push registration waits for the first frame. It used to be awaited before
  // `runApp`, which put Firebase init, the notification permission prompt and
  // a network round-trip for the FCM token all ahead of the splash.
  WidgetsBinding.instance.addPostFrameCallback((_) {
    final client = container.read(apiClientProvider);
    if (client.accessToken != null) {
      unawaited(PushService.init(client));
    }
  });
}
