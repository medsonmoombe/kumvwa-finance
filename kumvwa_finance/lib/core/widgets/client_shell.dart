import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/widgets/nav_bar.dart';

/// Bottom-nav shell for the CLIENT (borrower) experience.
///
/// Four compact items. The active treatment lives in [AppNavItem], which is
/// shared with the lender shell so both surfaces stay identical.
class ClientShell extends StatelessWidget {
  const ClientShell({super.key, required this.shell});

  final StatefulNavigationShell shell;

  void _go(int index) =>
      shell.goBranch(index, initialLocation: index == shell.currentIndex);

  /// Android Back used to reach the root navigator, which holds nothing but
  /// this shell while the tab's own navigator is where the history lives, so
  /// it finished the activity and closed the app from any screen inside a tab.
  /// Hand it to the router instead: pop the deepest branch route, then fall
  /// back to the first tab, and only leave the app from the tab's root.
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
            _item(context, 1, Icons.assignment_rounded, 'History'),
            _item(context, 2, Icons.notifications_rounded, 'Alerts'),
            _item(context, 3, Icons.person_rounded, 'Profile'),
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
