import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'package:kumvwa_finance/core/util/app_log.dart';
import 'package:kumvwa_finance/features/auth/domain/user_session.dart';

/// Encrypted on-disk session storage (Android Keystore / iOS Keychain).
/// Never store auth tokens in plain SharedPreferences.
class TokenStore {
  static const _key = 'kumvwa_session';
  static const _lenderDeviceKey = 'kumvwa_lender_device';

  /// `resetOnError` matters on a restored device or after an OS upgrade: the
  /// Keystore key that wraps the ciphertext can disappear, and without it the
  /// plugin throws on every read for the life of the install. Wiping the
  /// unreadable entry instead means the worst case is "sign in again".
  ///
  /// `first_unlock_this_device` keeps the token out of iCloud Keychain and off
  /// any other device, and makes it readable only after the first unlock.
  final _storage = const FlutterSecureStorage(
    aOptions: AndroidOptions(resetOnError: true),
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.first_unlock_this_device,
    ),
  );

  Future<void> saveSession(UserSession session) =>
      _storage.write(key: _key, value: jsonEncode(session.toJson()));

  Future<UserSession?> readSession() async {
    String? raw;
    try {
      raw = await _storage.read(key: _key);
    } catch (e) {
      // Keystore / platform failure — treat as logged out rather than
      // bubbling an exception that would leave the app on the splash.
      debugLog('TokenStore.read failed', e);
      return null;
    }
    if (raw == null) return null;
    try {
      return UserSession.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      // Corrupted entry — remove it so the next launch does not repeat the
      // same failed parse, and treat the user as signed out.
      await clear();
      return null;
    }
  }

  Future<void> clear() => _storage.delete(key: _key);

  Future<String?> readLenderDeviceToken() =>
      _storage.read(key: _lenderDeviceKey);

  Future<void> saveLenderDeviceToken(String token) =>
      _storage.write(key: _lenderDeviceKey, value: token);
}
