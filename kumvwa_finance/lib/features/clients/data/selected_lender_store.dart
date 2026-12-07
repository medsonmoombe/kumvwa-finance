import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';

/// Remembers which lender the borrower is currently working with.
///
/// The value is keyed by the signed-in client id, so signing into another
/// account on the same phone can never inherit the previous borrower's lender.
class SelectedLenderStore {
  SelectedLenderStore(this._prefs);

  /// No persistence: widget tests and builds that never load prefs still work,
  /// they simply start with no lender selected.
  SelectedLenderStore.ephemeral() : _prefs = null;

  static const _prefix = 'kumvwa.selected_lender.';

  final SharedPreferences? _prefs;

  String _key(String userId) => '$_prefix$userId';

  String? read(String userId) {
    if (userId.isEmpty) return null;
    final value = _prefs?.getString(_key(userId));
    return value == null || value.isEmpty ? null : value;
  }

  Future<void> write(String userId, String lenderId) async {
    if (userId.isEmpty) return;
    await _prefs?.setString(_key(userId), lenderId);
  }

  Future<void> clear(String userId) async {
    if (userId.isEmpty) return;
    await _prefs?.remove(_key(userId));
  }
}

/// Overridden in `main()` with the prefs-backed store.
final selectedLenderStoreProvider = Provider<SelectedLenderStore>(
  (ref) => SelectedLenderStore.ephemeral(),
);

/// The lender selected in My lenders. Every lender-scoped screen reads this:
/// History, requirements and the application form. Home keeps its all-lender
/// totals, and Alerts stay account-wide.
class SelectedLenderController extends Notifier<String?> {
  String? _userId;

  @override
  String? build() {
    final userId = ref.watch(
      authControllerProvider.select((state) => state.session?.userId),
    );
    _userId = userId;
    if (userId == null || userId.isEmpty) return null;
    return ref.read(selectedLenderStoreProvider).read(userId);
  }

  Future<void> select(String lenderId) async {
    final userId = _userId;
    if (userId == null || userId.isEmpty || lenderId.isEmpty) return;
    state = lenderId;
    await ref.read(selectedLenderStoreProvider).write(userId, lenderId);
  }

  Future<void> clear() async {
    final userId = _userId;
    state = null;
    if (userId == null || userId.isEmpty) return;
    await ref.read(selectedLenderStoreProvider).clear(userId);
  }
}

final selectedLenderProvider =
    NotifierProvider<SelectedLenderController, String?>(
      SelectedLenderController.new,
    );
