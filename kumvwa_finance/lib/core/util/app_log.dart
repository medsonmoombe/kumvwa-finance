import 'package:flutter/foundation.dart';

/// Debug-only logging.
///
/// `debugPrint` still writes to logcat / the Xcode console in a release build,
/// so anything passed to it ships. Error strings carry server text, request
/// paths and sometimes the payload a parser choked on — none of that belongs on
/// a device in the field. Everything diagnostic goes through here and is
/// compiled out of release logging by the `kDebugMode` guard.
void debugLog(String message, [Object? error, StackTrace? stack]) {
  if (!kDebugMode) return;
  debugPrint(message);
  if (error != null) debugPrint('$error');
  if (stack != null) debugPrint('$stack');
}
