import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:kumvwa_finance/core/config/env.dart';
import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/network/api_exception.dart';
import 'package:kumvwa_finance/core/network/api_parse.dart';
import 'package:kumvwa_finance/core/storage/token_store.dart';
import 'package:kumvwa_finance/features/auth/domain/user_session.dart';

/// Thrown for expected auth failures (bad credentials etc.).
/// Message is safe to show directly to the user.
class AuthException implements Exception {
  const AuthException(this.message);
  final String message;
}

class LenderSignInResult {
  const LenderSignInResult.session(this.session)
    : preToken = null,
      devCode = null;
  const LenderSignInResult.otp(this.preToken, {this.devCode}) : session = null;

  final UserSession? session;
  final String? preToken;
  final String? devCode;
  bool get needsOtp => preToken != null;
}

abstract class AuthRepository {
  /// Returns the restored session, or null if not logged in.
  Future<UserSession?> restoreSession();

  Future<UserSession> login({required String phone, required String password});

  Future<LenderSignInResult> loginLender({
    required String email,
    required String password,
  });
  Future<UserSession> verifyLenderOtp({
    required String preToken,
    required String code,
  });
  Future<UserSession> redeemLenderAccessCode(String code);

  /// Starts password recovery for a borrower (phone) or a lender (email).
  ///
  /// The API answers identically whether or not the account exists, so a
  /// successful call is not proof that anything was sent. Returns a
  /// development-only code when the server echoes one, otherwise null.
  Future<String?> requestPasswordReset({String? phone, String? email});

  /// Exchanges a borrower's SMS code for the token [resetPassword] needs.
  ///
  /// Lender recovery emails the code itself, so it goes straight to
  /// [resetPassword] and never calls this.
  Future<String> verifyPasswordResetCode({
    required String phone,
    required String code,
  });

  /// Sets a new password after proof of identity.
  ///
  /// The server revokes every refresh token for the account, so the caller
  /// must send the user back to sign in rather than pretending they are
  /// still logged in somewhere.
  Future<void> resetPassword({
    String? phone,
    String? email,
    String? code,
    String? otpToken,
    required String newPassword,
  });

  Future<void> logout();

  /// Re-reads `/auth/me` for a fresh presigned profile-image URL.
  ///
  /// The URL is a short-lived signature, not a permanent address, so an avatar
  /// left on screen long enough will start failing and fall back to initials.
  /// Re-fetching mints a new one. Returns null when not signed in.
  Future<UserSession?> refreshProfileImage();
}

// ---------- MOCK, swap for ApiAuthRepository when the backend exists ----------

class MockAuthRepository implements AuthRepository {
  MockAuthRepository(this._tokenStore);

  final TokenStore _tokenStore;

  /// Demo accounts, shown on the login screen while in mock mode.
  static const _accounts = <String, ({String password, UserSession session})>{
    '0971234567': (
      password: 'kumvwa123',
      session: UserSession(
        token: 'mock-jwt-business',
        userId: 'biz_001',
        displayName: 'Chilenje Community SACCO',
        phone: '0971234567',
        role: 'business',
      ),
    ),
    '0971112233': (
      password: 'kumvwa123',
      session: UserSession(
        token: 'mock-jwt-client',
        userId: 'clt_001',
        displayName: 'Mwansa Bwalya',
        phone: '0971112233',
        role: 'client',
        // Matches MockClientsRepository.getMe: the invite only minted the
        // account, so the KYC wizard greets a freshly logged-in borrower.
        profileComplete: false,
        profilePercent: 40,
      ),
    ),
  };

  /// Canonicalises whatever the phone field hands us into the national
  /// `0XXXXXXXXX` form used by [_mockPhone].
  ///
  /// `AppPhoneField`'s controller holds ONLY the digits the user typed —
  /// the `+260` dial code lives in the field's flag prefix and never
  /// reaches us. So "971234567" must gain its trunk 0 here; without that
  /// a perfectly valid entry fails as "invalid phone number or password".
  static String _normalize(String phone) {
    var p = phone.replaceAll(RegExp(r'[\s()\-]'), '');
    if (p.startsWith('+260')) {
      p = p.substring(4); // E.164 form
    } else if (p.startsWith('260')) {
      p = p.substring(3);
    }
    // Zambian mobile numbers are 9 digits national, 10 with the trunk 0.
    // Only mobile prefixes (97/96/95) gain the trunk 0, the +260 prefix is
    // preselected in the phone field, so users naturally type "971234567".
    if (p.length == 9 && RegExp(r'^[97]').hasMatch(p)) p = '0$p';
    return p;
  }

  @override
  Future<UserSession?> restoreSession() => _tokenStore.readSession();

  @override
  Future<UserSession> login({
    required String phone,
    required String password,
  }) async {
    await Future<void>.delayed(
      const Duration(milliseconds: 900),
    ); // fake latency

    final account = _accounts[_normalize(phone)];
    if (account == null || password != account.password) {
      throw const AuthException('Invalid phone number or password');
    }

    await _tokenStore.saveSession(account.session);
    return account.session;
  }

  @override
  Future<LenderSignInResult> loginLender({
    required String email,
    required String password,
  }) async {
    throw const AuthException(
      'Lender sign-in requires the live Kumvwa service.',
    );
  }

  @override
  Future<UserSession> verifyLenderOtp({
    required String preToken,
    required String code,
  }) async {
    throw const AuthException(
      'Lender sign-in requires the live Kumvwa service.',
    );
  }

  @override
  Future<UserSession> redeemLenderAccessCode(String code) async {
    throw const AuthException(
      'Lender sign-in requires the live Kumvwa service.',
    );
  }

  // Recovery is deliberately not simulated. A mock that "resets" a password
  // it cannot persist would teach a borrower a flow that does not exist.
  @override
  Future<String?> requestPasswordReset({String? phone, String? email}) async {
    throw const AuthException(
      'Password reset requires the live Kumvwa service.',
    );
  }

  @override
  Future<String> verifyPasswordResetCode({
    required String phone,
    required String code,
  }) async {
    throw const AuthException(
      'Password reset requires the live Kumvwa service.',
    );
  }

  @override
  Future<void> resetPassword({
    String? phone,
    String? email,
    String? code,
    String? otpToken,
    required String newPassword,
  }) async {
    throw const AuthException(
      'Password reset requires the live Kumvwa service.',
    );
  }

  @override
  Future<void> logout() => _tokenStore.clear();

  @override
  Future<UserSession?> refreshProfileImage() async => null;
}

// ---------- API-backed implementation ----------

/// Real backend auth via `/auth/login`, `/auth/refresh`, `/auth/me` and
/// `/auth/logout`. Tokens live in [ApiClient]; [TokenStore] persists them.
/// Maps the `/auth/me` projection onto the session the app runs on.
///
/// Shared by sign-in, cold-start restore and profile-image refresh so the three
/// can never drift on which fields they carry.
UserSession sessionFromUser(
  Map<String, dynamic> user, {
  required String token,
  String? refreshToken,
}) {
  return UserSession(
    token: token,
    userId: user['userId'] as String? ?? '',
    displayName: user['displayName'] as String? ?? '',
    phone: user['phone'] as String? ?? '',
    role: toAppRole(user['role'] as String? ?? 'client'),
    refreshToken: refreshToken,
    // Fail closed: a session payload without the flag is treated as an
    // unfinished profile, so the borrower is sent to the stepper instead of
    // into the app as a registered client.
    profileComplete: user['profileComplete'] as bool? ?? false,
    profilePercent: user['profilePercent'] as int? ?? 0,
    profileFileId: user['profileFileId'] as String?,
    profileImageUrl: user['profileImageUrl'] as String?,
  );
}

class ApiAuthRepository implements AuthRepository {
  ApiAuthRepository({required this.client, required this.tokenStore});

  final ApiClient client;
  final TokenStore tokenStore;

  @override
  Future<UserSession?> restoreSession() async {
    final access = await client.restoreTokens();
    if (access == null) return null;

    // Revalidate against the server: upgrades a stale refresh token and
    // keeps displayName/role fresh. The 401 path already cleared the
    // session via the interceptor, so a failure simply means logged out.
    try {
      final res = await client.getA('/auth/me');
      final user = res.data as Map<String, dynamic>;
      final session = sessionFromUser(
        user,
        token: client.accessToken ?? access,
        refreshToken: client.refreshToken,
      );
      await tokenStore.saveSession(session);
      return session;
    } catch (e) {
      if (e is DioException &&
          e.response?.statusCode == 401 &&
          client.lastRefreshWasAuthRejected) {
        return null;
      }
      // Offline / server down, keep the cached session rather than
      // force-logging-out someone who can't reach us.
      return tokenStore.readSession();
    }
  }

  @override
  Future<UserSession> login({
    required String phone,
    required String password,
  }) async {
    try {
      final res = await client.postPublic(
        '/auth/login',
        data: {'phone': toE164(phone.trim()), 'password': password},
      );
      return await client.adoptSession(res.data as Map<String, dynamic>);
    } on DioException catch (e) {
      if (e.response?.statusCode == 401) {
        throw const AuthException('Invalid phone number or password');
      }
      throw ApiException.fromDio(e);
    }
  }

  @override
  Future<LenderSignInResult> loginLender({
    required String email,
    required String password,
  }) async {
    try {
      final device = await tokenStore.readLenderDeviceToken();
      final res = await client.postPublic(
        '/auth/mobile/lender/login',
        data: {'email': email.trim(), 'password': password},
        headers: device == null ? null : {'X-Device-Token': device},
      );
      final data = res.data as Map<String, dynamic>;
      if (data['stage'] == '2fa' && data['preToken'] is String) {
        return LenderSignInResult.otp(
          data['preToken'] as String,
          devCode: data['devCode'] as String?,
        );
      }
      return LenderSignInResult.session(
        await client.adoptTokensAndFetchUser(data),
      );
    } on DioException catch (e) {
      if (e.response?.statusCode == 401)
        throw const AuthException('Invalid email or password');
      throw ApiException.fromDio(e);
    }
  }

  @override
  Future<UserSession> verifyLenderOtp({
    required String preToken,
    required String code,
  }) async {
    try {
      final res = await client.postPublic(
        '/auth/mobile/lender/verify-2fa',
        data: {'preToken': preToken, 'code': code, 'rememberDevice': true},
      );
      final data = res.data as Map<String, dynamic>;
      final device = data['deviceToken'] as String?;
      if (device != null && device.isNotEmpty)
        await tokenStore.saveLenderDeviceToken(device);
      return client.adoptTokensAndFetchUser(data);
    } on DioException catch (e) {
      if (e.response?.statusCode == 401)
        throw const AuthException('Incorrect or expired sign-in code');
      throw ApiException.fromDio(e);
    }
  }

  @override
  Future<UserSession> redeemLenderAccessCode(String code) async {
    try {
      final res = await client.postPublic(
        '/auth/mobile/lender/access-code/redeem',
        data: {'code': code.trim()},
      );
      return client.adoptTokensAndFetchUser(res.data as Map<String, dynamic>);
    } on DioException catch (e) {
      if (e.response?.statusCode == 401)
        throw const AuthException(
          'This access code is invalid, expired, or already used.',
        );
      throw ApiException.fromDio(e);
    }
  }

  @override
  Future<String?> requestPasswordReset({String? phone, String? email}) async {
    try {
      final res = await client.postPublic(
        '/auth/password/forgot',
        data: {
          if (phone != null) 'phone': toE164(phone.trim()),
          if (email != null) 'email': email.trim().toLowerCase(),
        },
      );
      final data = res.data;
      return data is Map<String, dynamic> ? data['devCode'] as String? : null;
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  @override
  Future<String> verifyPasswordResetCode({
    required String phone,
    required String code,
  }) async {
    try {
      final res = await client.postPublic(
        '/auth/otp/verify',
        data: {
          'phone': toE164(phone.trim()),
          'purpose': 'password_reset',
          'code': code.trim(),
        },
      );
      final data = res.data as Map<String, dynamic>;
      final token = data['otpToken'] as String?;
      if (token == null || token.isEmpty) {
        throw const AuthException(
          'That code could not be verified. Request a new one.',
        );
      }
      return token;
    } on DioException catch (e) {
      // The API answers 400 for an expired or wrong code, with a message that
      // is already written for a borrower to read.
      throw ApiException.fromDio(e);
    }
  }

  @override
  Future<void> resetPassword({
    String? phone,
    String? email,
    String? code,
    String? otpToken,
    required String newPassword,
  }) async {
    try {
      await client.postPublic(
        '/auth/password/reset',
        data: {
          if (phone != null) 'phone': toE164(phone.trim()),
          if (email != null) 'email': email.trim().toLowerCase(),
          if (code != null) 'code': code.trim(),
          if (otpToken != null) 'otpToken': otpToken,
          'newPassword': newPassword,
        },
      );
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  @override
  Future<void> logout() async {
    try {
      final refresh = client.refreshToken;
      if (refresh != null) {
        await client.postA('/auth/logout', data: {'refreshToken': refresh});
      }
    } catch (_) {
      // Server unreachable — local sign-out is still the honest outcome.
    }
    client.clearTokens();
    await tokenStore.clear();
  }

  @override
  Future<UserSession?> refreshProfileImage() async {
    final token = client.accessToken;
    if (token == null || token.isEmpty) return null;
    try {
      final res = await client.getA('/auth/me');
      final session = sessionFromUser(
        res.data as Map<String, dynamic>,
        token: client.accessToken ?? token,
        refreshToken: client.refreshToken,
      );
      // The URL is deliberately not persisted, so this only lives in memory.
      return session;
    } catch (_) {
      return null;
    }
  }
}

// ---------- DI ----------

final tokenStoreProvider = Provider<TokenStore>((ref) => TokenStore());

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => Env.useMocks
      ? MockAuthRepository(ref.watch(tokenStoreProvider))
      : ApiAuthRepository(
          client: ref.watch(apiClientProvider),
          tokenStore: ref.watch(tokenStoreProvider),
        ),
);
