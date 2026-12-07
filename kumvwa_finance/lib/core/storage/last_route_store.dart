import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Remembers the last location the user was on so a cold start can put them
/// back there instead of dropping them on Home.
///
/// This is the second half of the back-button fix. Once the shells delegate
/// Back to the router, leaving the app is deliberate; what still looks like a
/// restart is Android recreating the activity (or reclaiming the process) after
/// the app was left, which throws away the whole navigation stack. Restoring
/// only the location — never a session or a payload — means an expired session
/// or a permissions change still wins, because the router's redirect runs on
/// top of the seeded location.
class LastRouteStore {
  LastRouteStore(this._prefs);

  /// No persistence at all: tests and any build that never loads prefs start
  /// from the splash route exactly as before.
  LastRouteStore.ephemeral() : _prefs = null;

  static const String _key = 'kumvwa.last_route';

  final SharedPreferences? _prefs;

  /// Guards against re-writing the same value on every rebuild.
  String? _lastSaved;

  /// Locations that make no sense to resume into: the gate itself, dev tools,
  /// half-finished registration/recovery flows, and screens that only render
  /// from an `extra` payload.
  static bool _isTransient(String location) =>
      location == '/splash' ||
      location == '/lender/application-review' ||
      location.startsWith('/dev') ||
      location.startsWith('/register') ||
      location.startsWith('/forgot-password') ||
      location.startsWith('/c/notification/');

  /// The remembered location, or null when there is nothing worth resuming.
  ///
  /// Synchronous on purpose: `GoRouter.initialLocation` is read on the first
  /// frame, so prefs are primed in `main()` before `runApp`.
  String? read() {
    final value = _prefs?.getString(_key);
    if (value == null || value.isEmpty || _isTransient(value)) return null;
    return value;
  }

  void save(String location) {
    if (_isTransient(location) || location == _lastSaved) return;
    _lastSaved = location;
    _prefs?.setString(_key, location);
  }

  /// Drops the memory on logout: the next launch must not walk a signed-out
  /// user back into their previous (now unauthorised) screen.
  Future<void> clear() async {
    _lastSaved = null;
    await _prefs?.remove(_key);
  }
}

/// Overridden in `main()` with the prefs-backed store.
final lastRouteStoreProvider = Provider<LastRouteStore>(
  (ref) => LastRouteStore.ephemeral(),
);
