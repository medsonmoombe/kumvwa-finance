import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:kumvwa_finance/core/storage/last_route_store.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  Future<SharedPreferences> freshPrefs() async {
    SharedPreferences.setMockInitialValues({});
    return SharedPreferences.getInstance();
  }

  test('resumes the last real screen', () async {
    final prefs = await freshPrefs();
    final store = LastRouteStore(prefs);

    expect(store.read(), isNull, reason: 'nothing saved yet');

    store.save('/c/history?tab=loans');
    // A second store over the same prefs is what a cold start actually does.
    expect(LastRouteStore(prefs).read(), '/c/history?tab=loans');
  });

  test(
    'never resumes into a gate, a dev screen or a half-finished flow',
    () async {
      final prefs = await freshPrefs();
      final store = LastRouteStore(prefs);

      store.save('/c/profile');
      for (final location in [
        '/splash',
        '/dev/loaders',
        '/register/client/borrower',
        '/forgot-password',
        '/lender/application-review',
        '/c/notification/abc',
      ]) {
        store.save(location);
        expect(
          LastRouteStore(prefs).read(),
          '/c/profile',
          reason: '$location must not overwrite the resumable screen',
        );
      }
    },
  );

  test('logout forgets the screen', () async {
    final prefs = await freshPrefs();
    final store = LastRouteStore(prefs);

    store.save('/lender/clients/42');
    await store.clear();

    expect(LastRouteStore(prefs).read(), isNull);
  });
}
