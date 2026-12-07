import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/config/env.dart';
import 'package:kumvwa_finance/core/dev/loaders_preview_screen.dart';
import 'package:kumvwa_finance/core/navigation/back.dart';
import 'package:kumvwa_finance/core/storage/last_route_store.dart';
import 'package:kumvwa_finance/core/widgets/client_shell.dart';
import 'package:kumvwa_finance/core/widgets/secure_screen.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';
import 'package:kumvwa_finance/features/auth/presentation/client_gate.dart';
import 'package:kumvwa_finance/features/auth/presentation/screens/lender_register_screen.dart';
import 'package:kumvwa_finance/features/auth/presentation/password_reset_controller.dart';
import 'package:kumvwa_finance/features/auth/presentation/screens/login_screen.dart';
import 'package:kumvwa_finance/features/auth/presentation/screens/org_registration_success_screen.dart';
import 'package:kumvwa_finance/features/auth/presentation/screens/password_reset_screen.dart';
import 'package:kumvwa_finance/features/auth/presentation/screens/role_select_screen.dart';
import 'package:kumvwa_finance/features/auth/presentation/screens/splash_screen.dart';
import 'package:kumvwa_finance/features/lender/presentation/screens/lender_clients_screen.dart';
import 'package:kumvwa_finance/features/lender/presentation/screens/lender_client_detail_screen.dart';
import 'package:kumvwa_finance/features/lender/presentation/screens/lender_application_review_screen.dart';
import 'package:kumvwa_finance/features/lender/presentation/screens/lender_home_screen.dart';
import 'package:kumvwa_finance/features/lender/presentation/screens/lender_loan_detail_screen.dart';
import 'package:kumvwa_finance/features/lender/presentation/screens/lender_profile_screen.dart';
import 'package:kumvwa_finance/features/lender/presentation/screens/lender_requests_screen.dart';
import 'package:kumvwa_finance/features/wallet/presentation/screens/lender_wallet_screen.dart';
import 'package:kumvwa_finance/features/lender/presentation/widgets/lender_shell.dart';
import 'package:kumvwa_finance/features/notifications/presentation/screens/notifications_screen.dart';
import 'package:kumvwa_finance/features/notifications/presentation/screens/notification_detail_screen.dart';
import 'package:kumvwa_finance/features/clients/presentation/screens/client_invite_screen.dart';
import 'package:kumvwa_finance/features/clients/presentation/screens/invite_code_screen.dart';
import 'package:kumvwa_finance/features/clients/presentation/screens/lender_detail_screen.dart';
import 'package:kumvwa_finance/features/clients/presentation/screens/my_lenders_screen.dart';
import 'package:kumvwa_finance/features/clients/presentation/screens/lender_invite_client_screen.dart';
import 'package:kumvwa_finance/features/loans/presentation/screens/client_home_screen.dart';
import 'package:kumvwa_finance/features/legal/data/legal_documents_repository.dart';
import 'package:kumvwa_finance/features/legal/presentation/legal_document_screen.dart';
import 'package:kumvwa_finance/features/loans/presentation/screens/client_loan_detail_screen.dart';
import 'package:kumvwa_finance/features/loans/presentation/screens/client_loan_history_screen.dart';
import 'package:kumvwa_finance/features/loans/presentation/screens/client_request_loan_screen.dart';
import 'package:kumvwa_finance/features/loans/presentation/screens/loan_request_detail_screen.dart';
import 'package:kumvwa_finance/features/loans/presentation/screens/request_status_screen.dart';
import 'package:kumvwa_finance/features/notifications/domain/app_notification.dart';
import 'package:kumvwa_finance/features/onboarding/domain/registration_gate.dart';
import 'package:kumvwa_finance/features/onboarding/presentation/screens/profile_stepper_screen.dart';
import 'package:kumvwa_finance/features/payments/presentation/payment_receipts_screen.dart';
import 'package:kumvwa_finance/features/profile/presentation/screens/client_profile_screen.dart';
import 'package:kumvwa_finance/features/profile/presentation/screens/complete_profile_screen.dart';

/// Client-only app. The lender surface lives in the web console; the mobile
/// reference implementation is preserved on the `lender-mobile-reference`
/// branch.
///
/// Where a borrower must land, given who they are and what they still owe.
///
/// Pure so the rules can be tested without standing up the router: [status]
/// and [needsProfile] come from the session, [registration] is the server's
/// gate, null while it is still loading, which is deliberately permissive.
String? appRedirect({
  required AuthStatus status,
  required bool needsProfile,
  required String location,
  required RegistrationDecision? registration,
  required String? role,
}) {
  if (location.startsWith('/dev')) return null;

  // Platform legal documents are public content: readable before sign-in and
  // from both the client and lender surfaces, so no auth state gates them.
  // Without this, the Terms/Privacy rows on the profile screens were bounced
  // straight back to `/c/home` (or `/lender/home`) and never opened.
  if (location.startsWith('/legal')) return null;

  // Recovery lives behind the same gate as sign-in: someone who cannot get in
  // is, by definition, unauthenticated.
  const preLogin = [
    '/splash',
    '/login',
    '/register',
    '/invite',
    '/forgot-password',
  ];

  return switch (status) {
    AuthStatus.restoring => location == '/splash' ? null : '/splash',
    AuthStatus.unauthenticated =>
      preLogin.any(location.startsWith) ? null : '/splash',
    AuthStatus.authenticated => () {
      final isLender = role == 'business';

      // ── Lender routing ──────────────────────────────────────────────
      if (isLender) {
        // Allow success screen (pre-session) and lender shell.
        if (location.startsWith('/lender') ||
            location == '/register/lender/success') {
          return null;
        }
        return '/lender/home';
      }

      // ── Borrower routing ────────────────────────────────────────────
      if (location.startsWith('/c/register') &&
          (registration?.owesThenRegisters ?? false)) {
        return '/c/home';
      }

      // Profile completion is no longer a login gate. Invited borrowers join
      // with a name and phone and land on their dashboard; each lender's
      // checklist is asked for at the point they apply (see
      // `borrowerRequirementsProvider`). The wizard stays reachable at
      // /c/complete-profile and /c/register, linked from the apply screen and
      // the profile — just never forced.
      return location.startsWith('/c') || location.startsWith('/invite')
          ? null
          : '/c/home';
    }(),
  };
}

final appRouterProvider = Provider<GoRouter>((ref) {
  // Bump this notifier whenever auth state changes so go_router
  // re-evaluates redirects.
  final refresh = ValueNotifier(0);
  ref.listen(authControllerProvider, (_, _) => refresh.value++);
  ref.onDispose(refresh.dispose);

  // Resume where the user left off when the app is opened cold. The location
  // only seeds the stack — `redirect` below still decides whether this user may
  // be there, so an expired session or a role change wins.
  final lastRoute = ref.read(lastRouteStoreProvider);

  final router = GoRouter(
    initialLocation: lastRoute.read() ?? '/splash',
    refreshListenable: refresh,
    redirect: (context, state) {
      // The manifest accepts one custom-scheme shape, `kumvwa://invite/<token>`,
      // so the token arrives as the URI host path. Map it onto the route the
      // app actually serves. Nothing else off the wire is routable this way.
      final incoming = state.uri;
      if (incoming.scheme == 'kumvwa' && incoming.host == 'invite') {
        final token = incoming.pathSegments.firstWhere(
          (segment) => segment.isNotEmpty,
          orElse: () => '',
        );
        if (token.isNotEmpty) return '/invite/${Uri.encodeComponent(token)}';
      }

      final auth = ref.read(authControllerProvider);

      // Only the registration redirect needs the gate, and only a signed-in
      // borrower has a bearer token to call it with. Reading the gate on every
      // redirect (including while the splash was still restoring the session)
      // fired `/clients/me` before `restoreTokens()` and surfaced "Missing
      // bearer token" on the home screen.
      final needsGate =
          auth.status == AuthStatus.authenticated &&
          auth.session?.role != 'business' &&
          state.matchedLocation.startsWith('/c/register');
      return appRedirect(
        status: auth.status,
        needsProfile: auth.session?.needsProfile ?? false,
        location: state.matchedLocation,
        registration: needsGate
            ? ref.read(clientGateProvider).valueOrNull?.registration
            : null,
        role: auth.session?.role,
      );
    },
    routes: [
      GoRoute(
        path: '/splash',
        name: 'splash',
        builder: (_, _) => const SplashScreen(),
      ),
      GoRoute(
        path: '/login',
        name: 'login',
        builder: (_, _) => const LoginScreen(),
      ),
      GoRoute(
        path: '/forgot-password',
        name: 'forgot-password',
        builder: (_, state) => PasswordResetScreen(
          initialAudience: state.uri.queryParameters['audience'] == 'lender'
              ? ResetAudience.lender
              : ResetAudience.borrower,
          initialIdentifier: state.uri.queryParameters['identifier'] ?? '',
        ),
      ),
      GoRoute(
        path: '/register/client',
        name: 'register-client',
        builder: (_, _) => const RoleSelectScreen(),
      ),
      GoRoute(
        path: '/register/client/borrower',
        name: 'register-borrower',
        builder: (_, _) => const InviteCodeScreen(),
      ),
      GoRoute(
        path: '/register/lender',
        name: 'register-lender',
        builder: (_, _) => const LenderRegisterScreen(),
      ),
      GoRoute(
        path: '/register/lender/success',
        name: 'register-lender-success',
        builder: (_, state) => OrgRegistrationSuccessScreen(
          businessName: state.extra as String? ?? 'Your Organisation',
        ),
      ),
      GoRoute(
        path: '/lender/application-review',
        name: 'lender-application-review',
        builder: (_, _) => const LenderApplicationReviewScreen(),
      ),

      // ── Lender shell ────────────────────────────────────────────────
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) => LenderShell(shell: shell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/lender/home',
                name: 'lender-home',
                builder: (_, _) => const LenderHomeScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/lender/clients',
                name: 'lender-clients',
                builder: (_, _) => const LenderClientsScreen(),
                routes: [
                  // Static segment first: `/lender/clients/new` must not fall
                  // through to `:id` and open a client-detail screen for a
                  // client literally named "new".
                  GoRoute(
                    path: 'new',
                    name: 'lender-client-new',
                    builder: (_, _) => const LenderInviteClientScreen(),
                  ),
                  GoRoute(
                    path: ':id',
                    name: 'lender-client-detail',
                    builder: (_, state) => SecureScreen(
                      child: LenderClientDetailScreen(
                        clientId: state.pathParameters['id']!,
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/lender/requests',
                name: 'lender-requests',
                builder: (_, _) => const LenderRequestsScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/lender/wallet',
                name: 'lender-wallet',
                builder: (_, _) => const LenderWalletScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/lender/alerts',
                name: 'lender-alerts',
                builder: (_, _) =>
                    const NotificationsScreen(role: 'lender', embedded: true),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/lender/profile',
                name: 'lender-profile',
                builder: (_, _) => const LenderProfileScreen(),
              ),
            ],
          ),
        ],
      ),

      GoRoute(
        path: '/invite/:token',
        name: 'client-invite',
        builder: (_, state) =>
            ClientInviteScreen(code: state.pathParameters['token']!),
      ),
      GoRoute(
        path: '/lender/loans/:id',
        name: 'lender-loan-detail',
        builder: (_, state) => RootBackScope(
          child: SecureScreen(
            child: LenderLoanDetailScreen(loanId: state.pathParameters['id']!),
          ),
        ),
      ),
      // Dev-only: never registered in release, so the loaders preview
      // cannot ship.
      if (Env.isDev)
        GoRoute(
          path: '/dev/loaders',
          name: 'dev-loaders',
          builder: (_, _) => const LoadersPreviewScreen(),
        ),

      // ---------- client loan detail (full-screen push) ----------
      // Root-level screens are wrapped in [RootBackScope]: restored on their
      // own after a cold start there is no tab underneath to pop back to.
      GoRoute(
        path: '/c/loan/:id',
        name: 'client-loan-detail',
        builder: (_, state) => RootBackScope(
          child: SecureScreen(
            child: ClientLoanDetailScreen(loanId: state.pathParameters['id']!),
          ),
        ),
      ),

      // ---------- client loan request form ----------
      GoRoute(
        path: '/c/request',
        name: 'client-request-loan',
        builder: (_, state) => RootBackScope(
          child: SecureScreen(child: const ClientRequestLoanScreen()),
        ),
      ),

      // The borrower's own lender list + invites. Reached from Profile, and
      // pushed rather than a tab so it gets a real back button.
      GoRoute(
        path: '/c/lenders',
        name: 'client-lenders',
        builder: (_, _) =>
            const RootBackScope(child: SecureScreen(child: MyLendersScreen())),
      ),

      // One lender's own workspace: requirements and loans are filtered to it.
      GoRoute(
        path: '/c/lenders/:id',
        name: 'client-lender-detail',
        builder: (_, state) => RootBackScope(
          child: SecureScreen(
            child: LenderDetailScreen(lenderId: state.pathParameters['id']!),
          ),
        ),
      ),

      // ---------- client loan request detail (read-only for borrower) ----------
      GoRoute(
        path: '/c/request/:id',
        name: 'client-request-detail',
        builder: (_, state) => RootBackScope(
          child: SecureScreen(
            child: LoanRequestDetailScreen(
              requestId: state.pathParameters['id']!,
            ),
          ),
        ),
      ),

      // ---------- client loan request status (full-screen push) ----------
      GoRoute(
        path: '/c/request-status/:id',
        name: 'client-request-status',
        builder: (_, state) => RootBackScope(
          child: SecureScreen(
            child: RequestStatusScreen(requestId: state.pathParameters['id']!),
          ),
        ),
      ),

      GoRoute(
        path: '/c/notification/:id',
        name: 'client-notification-detail',
        builder: (_, state) => NotificationDetailScreen(
          notification: state.extra as AppNotification?,
        ),
      ),

      // ---------- post-login KYC wizard (borrower) ----------
      // Root-level so there is no bottom-nav shell while the profile is
      // incomplete; it redirects the borrower home once they reach 100%.
      GoRoute(
        path: '/c/complete-profile',
        name: 'client-complete-profile',
        builder: (_, state) => CompleteProfileScreen(
          returnAfterSave:
              state.extra is Map &&
              (state.extra as Map)['returnAfterSave'] == true,
        ),
      ),

      // ---------- registration stepper (borrower) ----------
      // Normally rendered in place of the home body, so it needs no route. It
      // is reachable as one for the borrower who may clear a loan first but
      // still owes the stepper its required fields.
      GoRoute(
        path: '/c/register',
        name: 'client-register',
        // The lender checklist passes the field keys it still needs, so the
        // wizard can show only those instead of the whole profile.
        builder: (_, state) => ProfileStepperScreen(
          requiredFields: state.extra is Set<String>
              ? state.extra as Set<String>
              : null,
        ),
      ),

      // ---------- payment receipts ----------
      // A pushed route rather than a tab: a borrower looks at receipts to answer
      // "did that payment go through?", and that is a one-off lookup, not a
      // place they live. Sits outside the shell so it gets a real back button
      // and no bottom-nav chrome.
      GoRoute(
        path: '/c/payments',
        name: 'client-payments',
        builder: (_, state) => RootBackScope(
          child: SecureScreen(
            child: PaymentReceiptsScreen(
              loanId: state.uri.queryParameters['loanId'],
              loanRef: state.uri.queryParameters['loanRef'],
            ),
          ),
        ),
      ),

      // Platform legal documents. Public content, but routed here so it gets a
      // real back button and no bottom-nav chrome. Shared by client and lender
      // because the documents themselves are platform-wide.
      GoRoute(
        path: '/legal/:kind',
        name: 'legal-document',
        builder: (_, state) => RootBackScope(
          child: LegalDocumentScreen(
            kind: LegalDocumentKind.parse(
              state.pathParameters['kind'] ?? 'terms',
            ),
          ),
        ),
      ),

      // ---------- client shell (borrower bottom-nav tabs) ----------
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) => ClientShell(shell: shell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/c/home',
                name: 'client-home',
                builder: (_, _) => const ClientHomeScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/c/history',
                name: 'client-history',
                builder: (_, _) => const ClientLoanHistoryScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/c/alerts',
                name: 'client-alerts',
                builder: (_, _) =>
                    const NotificationsScreen(role: 'client', embedded: true),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/c/profile',
                name: 'client-profile',
                builder: (_, _) => const ClientProfileScreen(),
              ),
            ],
          ),
        ],
      ),
    ],
  );

  // Record every location change so the next cold start can resume it. The
  // store ignores the transient routes (splash, registration, dev), so this
  // cannot strand anyone half-way through a flow.
  void remember() {
    lastRoute.save(router.routerDelegate.currentConfiguration.uri.toString());
  }

  router.routerDelegate.addListener(remember);
  // Only the listener is torn down: `router.dispose()` here disposes the
  // router's information provider while `MaterialApp.router` may still be
  // mounted on it, which trips "used after being disposed" during teardown.
  ref.onDispose(() => router.routerDelegate.removeListener(remember));

  return router;
});
