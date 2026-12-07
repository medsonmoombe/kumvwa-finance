import 'package:kumvwa_finance/core/util/app_log.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:kumvwa_finance/core/network/api_exception.dart';
import 'package:kumvwa_finance/features/auth/data/auth_repository.dart';

/// Which door the user came through.
///
/// It changes two things: where the code is delivered (SMS vs email) and what
/// proof the reset call needs (a verified OTP token vs the emailed code).
enum ResetAudience { borrower, lender }

/// Recovery is one screen with four states, not four screens: the user never
/// loses the number or address they typed, and back is always the same idea.
enum ResetStep { identify, verify, password, done }

class PasswordResetState {
  const PasswordResetState({
    required this.audience,
    this.step = ResetStep.identify,
    this.identifier = '',
    this.code = '',
    this.otpToken,
    this.devCode,
    this.isSubmitting = false,
    this.errorMessage,
  });

  final ResetAudience audience;
  final ResetStep step;

  /// The phone (borrower) or email (lender) being recovered.
  final String identifier;

  /// The code the user typed. For a lender this *is* the proof the reset call
  /// carries; for a borrower it has already been exchanged for [otpToken].
  final String code;

  final String? otpToken;

  /// Development builds only — the API echoes the code so nobody has to wait
  /// on an SMS that the local stack never sends.
  final String? devCode;

  final bool isSubmitting;
  final String? errorMessage;

  bool get isBorrower => audience == ResetAudience.borrower;

  bool get canResend => step == ResetStep.verify && !isSubmitting;

  PasswordResetState copyWith({
    ResetStep? step,
    String? identifier,
    String? code,
    String? otpToken,
    String? devCode,
    bool? isSubmitting,
    String? errorMessage,
    bool clearError = false,
  }) {
    return PasswordResetState(
      audience: audience,
      step: step ?? this.step,
      identifier: identifier ?? this.identifier,
      code: code ?? this.code,
      otpToken: otpToken ?? this.otpToken,
      devCode: devCode ?? this.devCode,
      isSubmitting: isSubmitting ?? this.isSubmitting,
      errorMessage: clearError ? null : (errorMessage ?? this.errorMessage),
    );
  }
}

/// Keyed by audience, so a borrower's half-finished recovery can never be
/// reopened as a lender's. The screen's typed identifier is not state until a
/// code is actually requested, prefilling the field is enough.
class PasswordResetController
    extends FamilyNotifier<PasswordResetState, ResetAudience> {
  @override
  PasswordResetState build(ResetAudience audience) =>
      PasswordResetState(audience: audience);

  void clearError() {
    if (state.errorMessage != null) state = state.copyWith(clearError: true);
  }

  void backToIdentify() {
    state = state.copyWith(
      step: ResetStep.identify,
      clearError: true,
      isSubmitting: false,
    );
  }

  void backToVerify() {
    state = state.copyWith(
      step: ResetStep.verify,
      clearError: true,
      isSubmitting: false,
    );
  }

  /// Requests a code for [identifier]. The API's answer is the same whether or
  /// not the account exists — that is deliberate, and nothing here may turn a
  /// success into "we found you".
  Future<bool> sendCode(String identifier) async {
    final id = identifier.trim();
    if (id.isEmpty) {
      state = state.copyWith(errorMessage: _emptyMessage);
      return false;
    }
    state = state.copyWith(
      identifier: id,
      isSubmitting: true,
      clearError: true,
    );
    try {
      final devCode = await ref
          .read(authRepositoryProvider)
          .requestPasswordReset(
            phone: state.isBorrower ? id : null,
            email: state.isBorrower ? null : id,
          );
      state = state.copyWith(
        step: ResetStep.verify,
        isSubmitting: false,
        devCode: devCode,
      );
      return true;
    } on AuthException catch (e) {
      state = state.copyWith(isSubmitting: false, errorMessage: e.message);
    } on ApiException catch (e) {
      state = state.copyWith(isSubmitting: false, errorMessage: e.message);
    } catch (e) {
      debugLog('Password reset request failed', e);
      state = state.copyWith(
        isSubmitting: false,
        errorMessage: 'Something went wrong. Please try again.',
      );
    }
    return false;
  }

  /// Borrower: exchanges the SMS code for a reset token.
  /// Lender: keeps the emailed code, which is the proof itself.
  Future<bool> confirmCode(String code) async {
    final value = code.trim();
    if (value.length != 6) {
      state = state.copyWith(errorMessage: 'Enter the 6-digit code');
      return false;
    }
    if (!state.isBorrower) {
      state = state.copyWith(
        code: value,
        step: ResetStep.password,
        isSubmitting: false,
        clearError: true,
      );
      return true;
    }

    state = state.copyWith(isSubmitting: true, clearError: true);
    try {
      final token = await ref
          .read(authRepositoryProvider)
          .verifyPasswordResetCode(phone: state.identifier, code: value);
      state = state.copyWith(
        code: value,
        otpToken: token,
        step: ResetStep.password,
        isSubmitting: false,
      );
      return true;
    } on AuthException catch (e) {
      state = state.copyWith(isSubmitting: false, errorMessage: e.message);
    } on ApiException catch (e) {
      state = state.copyWith(isSubmitting: false, errorMessage: e.message);
    } catch (e) {
      debugLog('Password reset code verification failed', e);
      state = state.copyWith(
        isSubmitting: false,
        errorMessage: 'Something went wrong. Please try again.',
      );
    }
    return false;
  }

  Future<bool> setPassword(String password) async {
    state = state.copyWith(isSubmitting: true, clearError: true);
    try {
      final repo = ref.read(authRepositoryProvider);
      if (state.isBorrower) {
        await repo.resetPassword(
          phone: state.identifier,
          otpToken: state.otpToken,
          newPassword: password,
        );
      } else {
        await repo.resetPassword(
          email: state.identifier,
          code: state.code,
          newPassword: password,
        );
      }
      state = state.copyWith(step: ResetStep.done, isSubmitting: false);
      return true;
    } on AuthException catch (e) {
      state = state.copyWith(isSubmitting: false, errorMessage: e.message);
    } on ApiException catch (e) {
      state = state.copyWith(isSubmitting: false, errorMessage: e.message);
    } catch (e) {
      debugLog('Password reset failed', e);
      state = state.copyWith(
        isSubmitting: false,
        errorMessage: 'Something went wrong. Please try again.',
      );
    }
    return false;
  }

  String get _emptyMessage =>
      state.isBorrower ? 'Enter your phone number' : 'Enter your email address';
}

final passwordResetControllerProvider =
    NotifierProvider.family<
      PasswordResetController,
      PasswordResetState,
      ResetAudience
    >(PasswordResetController.new);
