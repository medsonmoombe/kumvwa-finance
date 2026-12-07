import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/network/push_service.dart';
import 'package:kumvwa_finance/core/router/app_router.dart';
import 'package:kumvwa_finance/core/splash/kumvwa_splash.dart';
import 'package:kumvwa_finance/core/theme/app_theme.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';

/// Root widget of the app — the cold-start splash, then theme + router.
/// Kept separate from main.dart so tests/flavors can mount the app
/// without bootstrapping main().
class KumvwaApp extends ConsumerStatefulWidget {
  const KumvwaApp({super.key});

  @override
  ConsumerState<KumvwaApp> createState() => _KumvwaAppState();
}

class _KumvwaAppState extends ConsumerState<KumvwaApp> {
  /// The particle sequence has played to the end.
  bool _sequenceDone = false;

  /// We have left the splash for the router.
  bool _handedOff = false;

  /// Hand over once the sequence has played AND session restore has settled.
  /// Holding the finished logo beats flashing the landing page and replacing
  /// it a moment later when the stored session resolves.
  void _handOffIfReady() {
    if (_handedOff || !_sequenceDone) return;
    if (ref.read(authControllerProvider).status == AuthStatus.restoring) return;
    setState(() => _handedOff = true);
  }

  @override
  Widget build(BuildContext context) {
    // A zero brand hold means "no brand moment": widget tests and
    // reduced-motion builds override the provider so they never sit through
    // the animation. Everyone else gets the splash on every launch.
    final brandHold = ref.watch(splashHoldDurationProvider);
    final showSplash = brandHold > Duration.zero && !_handedOff;

    // Restore can outlast the animation on a slow network; when it lands we
    // can finally hand over.
    ref.listen(authControllerProvider, (_, next) {
      if (next.status != AuthStatus.restoring) _handOffIfReady();
      if (next.status == AuthStatus.authenticated) {
        // A device token is only meaningful once there is a user to bind it to,
        // and this is the first moment the notification prompt makes sense.
        unawaited(PushService.init(ref.read(apiClientProvider)));
      }
    });

    if (showSplash) {
      return MaterialApp(
        title: 'Kumvwa Finance',
        debugShowCheckedModeBanner: false,
        theme: AppTheme.light(),
        home: KumvwaSplash(
          // Matches the carousel below it: a white launch frame handing over to
          // a dark stage reads as a flash, not a transition.
          style: const KumvwaSplashStyle(
            background: Color(0xFF0A1C3A),
            halo: Color(0xFF132B52),
            ink: Colors.white,
            muted: Color(0xFF9DB2D2),
            versionColor: Color(0x66FFFFFF),
            // The asset is the full transparent lockup, so the drawn
            // wordmark is switched off rather than printed twice.
            markAsset: 'assets/images/kumvwa_logo.png',
            markSize: 300,
            showWordmark: false,
          ),
          onFinish: () {
            _sequenceDone = true;
            _handOffIfReady();
          },
        ),
      );
    }

    return MaterialApp.router(
      title: 'Kumvwa Finance',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(),
      routerConfig: ref.watch(appRouterProvider),
    );
  }
}
