import 'dart:io';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/util/app_log.dart';

/// Registers the FCM token with the backend. Fully guarded: without Firebase
/// config files this logs once and the app runs normally (in-app notifications
/// still work; push activates the moment google-services.json lands).
class PushService {
  PushService._();

  static bool _loggedMissing = false;

  /// Cheap to call repeatedly — the first successful attempt wins, and the
  /// callers are the post-first-frame hook plus the post-sign-in hook.
  static bool _started = false;

  /// [client] is the app's own authenticated ApiClient, so the device POST
  /// rides the same bearer token as the rest of the app.
  static Future<void> init(ApiClient client) async {
    if (_started) return;
    _started = true;

    try {
      if (Firebase.apps.isEmpty) await Firebase.initializeApp();
    } catch (_) {
      if (!_loggedMissing && kDebugMode) {
        _loggedMissing = true;
        debugLog('PushService: Firebase not configured, push disabled (dev)');
      }
      return;
    }

    final messaging = FirebaseMessaging.instance;
    await messaging.requestPermission(provisional: true);

    Future<void> register(String token) async {
      try {
        await client.postA(
          '/devices',
          data: {
            'token': token,
            'platform': Platform.isIOS ? 'ios' : 'android',
          },
        );
      } catch (_) {
        // Retried on next token refresh / app start.
      }
    }

    final token = await messaging.getToken();
    if (token != null) await register(token);
    messaging.onTokenRefresh.listen(register);
  }
}
