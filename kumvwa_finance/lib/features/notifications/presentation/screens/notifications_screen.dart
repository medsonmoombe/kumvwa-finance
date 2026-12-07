import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/client_dome_header.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/core/widgets/skeleton.dart';
import 'package:kumvwa_finance/features/notifications/data/notifications_repository.dart';
import 'package:kumvwa_finance/features/notifications/domain/app_notification.dart';

/// Notification center — embedded as the client/lender "Alerts" tab and pushed
/// as a standalone page.
///
/// Both modes render the same column: dome header, then the feed. Previously
/// `embedded` returned the bare list, which meant the dome below was
/// unreachable and the tab looked unlike every other tab in the app.
class NotificationsScreen extends ConsumerWidget {
  const NotificationsScreen({
    super.key,
    required this.role,
    this.embedded = false,
  });

  final String role;
  final bool embedded;

  /// Title/subtitle pair per role, so the lender tab does not say "your
  /// activity feed" in a borrower voice.
  ({String title, String subtitle}) get _heading => role == 'lender'
      ? (title: 'Alerts', subtitle: 'Activity across your borrowers')
      : (
          title: 'Notifications',
          subtitle: 'Loan updates, payment reminders and account activity',
        );

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // The dome is the first item of the page's own list, so it scrolls away
    // with the feed instead of sitting pinned above it. Slivers keep the feed
    // lazy: an alert history only grows, and every tile carries text that a
    // eager column would lay out for the whole account.
    final page = CustomScrollView(
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SliverToBoxAdapter(child: _header(ref)),
        ..._feed(context, ref, ref.watch(notificationsProvider(role))),
      ],
    );

    if (embedded) return page;

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: RefreshIndicator(
        color: AppColors.blue500,
        onRefresh: () async => ref.invalidate(notificationsProvider(role)),
        child: page,
      ),
    );
  }

  /// Everything below the dome, already padded, the header above it is
  /// full-bleed, so the gutter belongs here rather than on the list.
  List<Widget> _feed(
    BuildContext context,
    WidgetRef ref,
    AsyncValue<List<AppNotification>> async,
  ) {
    final bottom = embedded ? 90.0 : 24.0;

    return async.when(
      loading: () => [
        SliverToBoxAdapter(
          child: Padding(
            padding: EdgeInsets.fromLTRB(16, 8, 16, bottom),
            child: const Column(
              children: [
                SkeletonCard(),
                SizedBox(height: 9),
                SkeletonCard(),
                SizedBox(height: 9),
                SkeletonCard(),
                SizedBox(height: 9),
                SkeletonCard(),
              ],
            ),
          ),
        ),
      ],
      error: (err, _) {
        // When embedded as a tab, any failure (including 403 role errors)
        // shows the empty state, a tab should never show a hard error screen.
        if (embedded) {
          return [
            SliverToBoxAdapter(
              child: Padding(
                padding: EdgeInsets.fromLTRB(16, 8, 16, bottom),
                child: _EmptyNotifications(role: role),
              ),
            ),
          ];
        }
        return [
          SliverToBoxAdapter(
            child: _NotifErrorBody(
              onRetry: () => ref.invalidate(notificationsProvider(role)),
              isLender: role == 'lender',
            ),
          ),
        ];
      },
      data: (items) {
        if (items.isEmpty) {
          return [
            SliverToBoxAdapter(
              child: Padding(
                padding: EdgeInsets.fromLTRB(16, 8, 16, bottom),
                child: _EmptyNotifications(role: role),
              ),
            ),
          ];
        }
        final today = _isToday(items.first.time);
        return [
          SliverPadding(
            padding: EdgeInsets.fromLTRB(16, 8, 16, bottom),
            sliver: SliverList.builder(
              itemCount: items.length + 1,
              itemBuilder: (context, index) {
                if (index == 0) {
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(
                      today ? 'Today' : 'Earlier',
                      style: AppText.eyebrowInk.copyWith(fontSize: 11),
                    ),
                  );
                }
                final i = index - 1;
                final notification = items[i];
                final crossesDay =
                    i > 0 &&
                    _isToday(notification.time) != _isToday(items[i - 1].time);
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (crossesDay)
                      Padding(
                        padding: const EdgeInsets.only(top: 8, bottom: 8),
                        child: Text(
                          'Earlier',
                          style: AppText.fine.copyWith(
                            color: AppColors.muted,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    _NotificationTile(
                      notification: notification,
                      onTap: () =>
                          _openNotification(context, ref, notification),
                      isLender: role == 'lender',
                    ),
                  ],
                );
              },
            ),
          ),
        ];
      },
    );
  }

  Widget _header(WidgetRef ref) {
    final h = _heading;
    return ClientDomeHeader(
      title: h.title,
      subtitle: h.subtitle,
      trailing: GestureDetector(
        onTap: () async {
          await ref
              .read(notificationsRepositoryProvider)
              .markAllRead(role: role);
          ref.invalidate(notificationsProvider(role));
        },
        child: Text(
          'Mark all read',
          style: AppText.linkLabel.copyWith(
            color: Colors.white.withValues(alpha: 0.85),
          ),
        ),
      ),
    );
  }

  bool _isToday(DateTime t) {
    final now = DateTime.now();
    return t.year == now.year && t.month == now.month && t.day == now.day;
  }

  Future<void> _openNotification(
    BuildContext context,
    WidgetRef ref,
    AppNotification notification,
  ) async {
    if (!notification.read) {
      await ref.read(notificationsRepositoryProvider).markRead(notification.id);
      ref.invalidate(notificationsProvider(role));
    }

    final requestId = notification.data['requestId'] as String?;
    if (requestId != null && requestId.isNotEmpty) {
      if (context.mounted) {
        unawaited(context.push('/c/request-status/$requestId'));
      }
      return;
    }

    final loanId = notification.data['loanId'] as String?;
    if (loanId != null && loanId.isNotEmpty) {
      if (context.mounted) unawaited(context.push('/c/loan/$loanId'));
      return;
    }

    if (context.mounted) {
      unawaited(
        context.push('/c/notification/${notification.id}', extra: notification),
      );
    }
  }
}

class _NotifErrorBody extends StatelessWidget {
  const _NotifErrorBody({required this.onRetry, required this.isLender});

  final VoidCallback onRetry;
  final bool isLender;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 36),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 68,
              height: 68,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: AppColors.red50,
                shape: BoxShape.circle,
                border: Border.all(color: AppColors.redLine, width: 1.5),
              ),
              child: const Icon(
                Icons.cloud_off_rounded,
                size: 30,
                color: AppColors.red,
              ),
            ),
            const SizedBox(height: 16),
            Text(
              'Could not load notifications',
              style: AppText.cardTitle,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 8),
            Text(
              'Check your connection and try again.',
              style: AppText.paragraph.copyWith(color: AppColors.muted),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 20),
            AppButton(
              label: 'Try again',
              icon: Icons.refresh_rounded,
              tone: AppButtonTone.outline,
              size: AppButtonSize.small,
              expand: false,
              onPressed: onRetry,
            ),
          ],
        ),
      ),
    );
  }
}

class _EmptyNotifications extends StatelessWidget {
  const _EmptyNotifications({required this.role});

  final String role;

  @override
  Widget build(BuildContext context) {
    final isLender = role == 'lender' || role == 'business';
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 36),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Icon disc
            Container(
              width: 68,
              height: 68,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: AppColors.blue50,
                shape: BoxShape.circle,
                border: Border.all(color: AppColors.blue500, width: 1.5),
              ),
              child: Icon(
                Icons.notifications_none_rounded,
                size: 32,
                color: AppColors.blue600,
              ),
            ),
            const SizedBox(height: 18),
            Text(
              'All caught up',
              style: AppText.cardTitle.copyWith(fontSize: 16),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 8),
            Text(
              isLender
                  ? 'Loan requests, approvals and client activity will appear here.'
                  : 'Payment reminders, loan updates and account activity will appear here.',
              style: AppText.paragraph.copyWith(color: AppColors.muted),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            // Hint chips
            Wrap(
              spacing: 8,
              runSpacing: 8,
              alignment: WrapAlignment.center,
              children: [
                _HintChip(
                  icon: isLender
                      ? Icons.pending_actions_outlined
                      : Icons.payment_rounded,
                  label: isLender ? 'Loan requests' : 'Payment due',
                ),
                _HintChip(
                  icon: isLender
                      ? Icons.verified_outlined
                      : Icons.check_circle_outline_rounded,
                  label: isLender ? 'Approvals' : 'Loan updates',
                ),
                const _HintChip(
                  icon: Icons.info_outline_rounded,
                  label: 'System alerts',
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _HintChip extends StatelessWidget {
  const _HintChip({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: AppColors.neutral,
        borderRadius: BorderRadius.circular(AppRadii.pill),
        border: Border.all(color: AppColors.line2),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: AppColors.muted),
          const SizedBox(width: 5),
          Text(label, style: AppText.caption.copyWith(fontSize: 11)),
        ],
      ),
    );
  }
}

class _NotificationTile extends StatelessWidget {
  const _NotificationTile({
    required this.notification,
    required this.onTap,
    required this.isLender,
  });

  final AppNotification notification;
  final VoidCallback onTap;
  final bool isLender;

  @override
  Widget build(BuildContext context) {
    final (
      Color iconBg,
      Color iconFg,
      IconData icon,
    ) = switch (notification.type) {
      NotificationType.paymentDue => (
        AppColors.red50,
        AppColors.red,
        Icons.alarm,
      ),
      NotificationType.paymentReceived => (
        AppColors.green50,
        AppColors.green700,
        Icons.check_circle_outline,
      ),
      NotificationType.loanOverdue => (
        AppColors.red50,
        AppColors.red,
        Icons.alarm,
      ),
      NotificationType.requestApproved => (
        AppColors.green50,
        AppColors.green700,
        Icons.check_circle_outline,
      ),
      NotificationType.requestRejected => (
        AppColors.red50,
        AppColors.red,
        Icons.cancel_outlined,
      ),
      NotificationType.verification => (
        AppColors.blue50,
        AppColors.blue600,
        Icons.verified_outlined,
      ),
      NotificationType.clientActivity => (
        AppColors.blue50,
        AppColors.blue600,
        Icons.person_add_alt_1_outlined,
      ),
      NotificationType.loanRequest => (
        AppColors.blue50,
        AppColors.blue600,
        Icons.pending_actions_outlined,
      ),
      NotificationType.system => (
        const Color(0xFFF0F2F7),
        AppColors.muted,
        Icons.info_outline,
      ),
    };

    return Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(14),
          child: Ink(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: AppColors.card,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(
                color: notification.read
                    ? AppColors.line
                    : isLender
                    ? AppColors.blue500.withOpacity(0.55)
                    : AppColors.line,
              ),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 34,
                  height: 34,
                  decoration: BoxDecoration(
                    color: iconBg,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(icon, size: 17, color: iconFg),
                ),
                const SizedBox(width: 11),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          if (!notification.read)
                            Container(
                              width: 7,
                              height: 7,
                              margin: const EdgeInsets.only(right: 6),
                              decoration: BoxDecoration(
                                color: AppColors.blue500,
                                shape: BoxShape.circle,
                              ),
                            ),
                          Expanded(
                            child: Text(
                              notification.title,
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: notification.read
                                    ? FontWeight.w600
                                    : FontWeight.w700,
                                color: AppColors.ink,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 3),
                      Text(
                        notification.body,
                        style: const TextStyle(
                          fontSize: 11.5,
                          color: AppColors.muted,
                          height: 1.45,
                        ),
                      ),
                      const SizedBox(height: 5),
                      Text(
                        _timeAgo(notification.time),
                        style: const TextStyle(
                          fontSize: 10,
                          color: AppColors.muted,
                        ),
                      ),
                    ],
                  ),
                ),
                const Padding(
                  padding: EdgeInsets.only(left: 8, top: 7),
                  child: Icon(
                    Icons.chevron_right_rounded,
                    size: 18,
                    color: AppColors.muted,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  String _timeAgo(DateTime t) {
    final d = DateTime.now().difference(t);
    if (d.inMinutes < 60) return '${d.inMinutes}m ago';
    if (d.inHours < 24) return '${d.inHours}h ago';
    return '${d.inDays}d ago · ${Fmt.date(t)}';
  }
}
