import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/widgets/nav_bar.dart';

/// Bottom-nav shell for the LENDER experience.
///
/// Five items, same chrome and same active treatment as [ClientShell] — the
/// bar height, indicator shape, icon size and label size all come from
/// [AppNavBar] / [AppNavItem] so the two surfaces cannot drift apart.
class LenderShell extends StatelessWidget {
  const LenderShell({super.key, required this.shell});

  final StatefulNavigationShell shell;

  void _go(int index) =>
      shell.goBranch(index, initialLocation: index == shell.currentIndex);

  /// Same contract as [ClientShell]: Back pops the active tab's own history,
  /// then returns to the first tab, and only leaves the app from that tab's
  /// root. Without this the root navigator (which only holds the shell) had
  /// nothing to pop, so Android finished the activity from any tab.
  void _handleBack(BuildContext context) {
    final router = GoRouter.of(context);
    if (router.canPop()) {
      router.pop();
      return;
    }
    if (shell.currentIndex != 0) {
      _go(0);
      return;
    }
    if (defaultTargetPlatform == TargetPlatform.android) {
      SystemNavigator.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        _handleBack(context);
      },
      child: Scaffold(
        body: shell,
        bottomNavigationBar: AppNavBar(
          children: [
            _item(context, 0, Icons.home_rounded, 'Home'),
            _item(context, 1, Icons.people_rounded, 'Clients'),
            _item(context, 2, Icons.assignment_rounded, 'Requests'),
            _item(context, 3, Icons.account_balance_wallet_rounded, 'Wallet'),
            _item(context, 4, Icons.notifications_rounded, 'Alerts'),
            _item(context, 5, Icons.business_rounded, 'Profile'),
          ],
        ),
      ),
    );
  }

  Widget _item(BuildContext context, int index, IconData icon, String label) =>
      AppNavItem(
        icon: icon,
        label: label,
        active: shell.currentIndex == index,
        onTap: () => _go(index),
      );
}
