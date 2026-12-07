import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';

/// Back for the screens that sit *outside* the tab shells: loan and request
/// details, payment receipts, the platform legal documents.
///
/// During a session these were pushed from a tab, so Back pops them. After a
/// cold start the remembered screen is restored as the only entry in the stack,
/// which leaves Back with nothing to pop — Android finished the activity, and
/// the next launch replayed the splash. That is what "Back takes me to the
/// splash screen" was. The home tab is the screen it would have popped back to
/// anyway, so go there instead of leaving the app.
void popOrGoHome(BuildContext context) {
  final router = GoRouter.of(context);
  if (router.canPop()) {
    router.pop();
    return;
  }
  final role = ProviderScope.containerOf(
    context,
    listen: false,
  ).read(authControllerProvider).session?.role;
  router.go(role == 'business' ? '/lender/home' : '/c/home');
}

/// Gives a root-level screen the platform Back behaviour the shells already
/// give their tabs.
///
/// Without this a system Back from a restored detail screen reached the
/// activity and finished it: the shells only own Back for the screens inside
/// them, and there is no shell above these.
class RootBackScope extends StatelessWidget {
  const RootBackScope({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final canPop = GoRouter.of(context).canPop();
    return PopScope(
      canPop: canPop,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        popOrGoHome(context);
      },
      child: child,
    );
  }
}
