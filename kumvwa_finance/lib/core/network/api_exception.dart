import 'package:dio/dio.dart';

/// A failed request, with the server's message when one exists.
/// `message` is safe to show directly to the user.
class ApiException implements Exception {
  const ApiException(this.message, {this.statusCode, this.code});

  final String message;
  final int? statusCode;

  /// The API's machine-readable error code, when it sent one — e.g.
  /// `CLIENT_LIMIT`, `BILLING_SUSPENDED`, `VALIDATION_ERROR`.
  ///
  /// This is kept alongside the message rather than parsed out of it, because a
  /// screen has to branch on *what* went wrong (offer to buy capacity, route to
  /// support) while showing the human message. Matching on message text would
  /// break the moment the copy is edited.
  final String? code;

  /// The client limit was reached: the lender's free clients are used up and no
  /// monthly pass is live.
  ///
  /// Branch on the `code`, not the status. 402 only means "this lender is full"
  /// *because* the API always pairs that status with this code, and screens
  /// build specific, factual copy off this flag (a borrower is told to ask the
  /// lender for a place, not to go buy one). Keying off the bare status would
  /// let an unrelated future 402 inherit that claim.
  bool get isClientLimit => code == 'CLIENT_LIMIT';

  /// The tenant's subscription is hard-blocked. Buying the pass will not help.
  bool get isBillingSuspended => code == 'BILLING_SUSPENDED';

  bool get isUnauthorized => statusCode == 401;

  /// Nest's default error body: `{ statusCode, message, error }` where
  /// `message` is a `string[]` for validation failures or a single string
  /// for HttpExceptions (401/403/404/409/429…).
  factory ApiException.fromDio(DioException error) {
    final response = error.response;
    final data = response?.data;

    if (data is Map<String, dynamic>) {
      final raw = data['message'];
      final status = data['statusCode'];
      final code = data['code'];
      final codeText = code is String && code.isNotEmpty ? code : null;

      if (raw is List && raw.isNotEmpty) {
        // A list is a ValidationPipe diagnostic, not copy. The API also sends
        // `fields` for inline hints; the headline stays generic.
        return ApiException(
          'Please check the information you entered and try again.',
          statusCode: _status(status) ?? response?.statusCode,
          code: codeText,
        );
      }
      if (raw is String && raw.isNotEmpty) {
        return ApiException(
          raw,
          statusCode: _status(status) ?? response?.statusCode,
          code: codeText,
        );
      }
      // A body with a `code` but no message is still actionable, the branch
      // matters more than the wording.
      if (codeText != null) {
        return ApiException(
          _messageForStatus(_status(status) ?? response?.statusCode),
          statusCode: _status(status) ?? response?.statusCode,
          code: codeText,
        );
      }
    }

    final fallback = switch (error.type) {
      DioExceptionType.connectionTimeout ||
      DioExceptionType.sendTimeout ||
      DioExceptionType.receiveTimeout =>
        'This is taking longer than expected. Check your connection and try again.',
      DioExceptionType.connectionError =>
        'You appear to be offline. Check your connection and try again.',
      _ => 'Something went wrong. Please try again.',
    };
    return ApiException(fallback, statusCode: response?.statusCode);
  }

  static int? _status(dynamic value) => value is num ? value.toInt() : null;

  /// Generic, safe copy per status. The server's own message wins when it has
  /// one; this only fills the gaps so a status code is never shown.
  static String _messageForStatus(int? status) {
    return switch (status) {
      401 => 'Your session has expired. Please sign in again.',
      403 => 'You do not have permission to do that.',
      404 => 'We could not find that. It may have been removed.',
      409 =>
        'That action conflicts with the current state. Refresh and try again.',
      429 => 'Too many attempts. Please wait a moment and try again.',
      final s? when s >= 500 =>
        'Something went wrong on our side. Please try again in a moment.',
      _ => 'Something went wrong. Please try again.',
    };
  }

  @override
  String toString() => message;
}

/// Copy for an error state: always safe to show, never a status code or a
/// Dart exception string. Technical detail belongs in the logs, not the UI.
String describeApiError(Object error) {
  if (error is ApiException) return error.message;
  return 'Something went wrong. Please try again.';
}
