import 'package:dio/dio.dart';
import 'package:kumvwa_finance/core/widgets/image_decode.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/network/api_exception.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/core/widgets/app_badge.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/app_loader.dart';
import 'package:kumvwa_finance/core/widgets/app_refresh.dart';
import 'package:kumvwa_finance/core/widgets/app_row.dart';
import 'package:kumvwa_finance/core/widgets/app_state.dart';
import 'package:kumvwa_finance/core/widgets/dome_header.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/core/widgets/stats_strip.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';
import 'package:kumvwa_finance/features/lender/presentation/widgets/lender_page_header.dart';

String _money(String minor) => Fmt.money((int.tryParse(minor) ?? 0) / 100);

class LenderHomeScreen extends ConsumerStatefulWidget {
  const LenderHomeScreen({super.key});

  @override
  ConsumerState<LenderHomeScreen> createState() => _LenderHomeScreenState();
}

class _LenderHomeScreenState extends ConsumerState<LenderHomeScreen> {
  Map<String, dynamic>? _summary;

  /// The lender's own float, from `/wallet`, the SAME figure a payout is
  /// checked against. Reading `/payments/balance` here showed a total that
  /// could disagree with a refusal on approval. Best-effort: a hiccup must not
  /// blank the dashboard, and the API only ever returns this lender's numbers.
  Map<String, dynamic>? _balance;
  String? _error;
  bool _underReview = false;
  String? _tenantStatus;
  String? _verificationNote;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final client = ref.read(apiClientProvider);
      final tenant = await client.getA('/tenants/me');
      final tenantData = tenant.data as Map<String, dynamic>;
      final status = tenantData['status'] as String? ?? 'pending_verification';
      if (status != 'active') {
        setState(() {
          _tenantStatus = status;
          _verificationNote = tenantData['verificationNote'] as String?;
          _underReview = true;
          _loading = false;
        });
        return;
      }
      final res = await client.getA('/reports/summary');
      Map<String, dynamic>? balance;
      try {
        final b = await client.getA('/wallet');
        balance = b.data as Map<String, dynamic>;
      } catch (_) {
        // Balance is a nice-to-have here; the portfolio summary is the page.
      }
      setState(() {
        _tenantStatus = status;
        _underReview = false;
        _summary = res.data as Map<String, dynamic>;
        _balance = balance;
        _loading = false;
      });
    } on DioException catch (e) {
      final apiErr = ApiException.fromDio(e);
      final is403 = e.response?.statusCode == 403;
      final msg = apiErr.message.toLowerCase();
      setState(() {
        _underReview =
            is403 &&
            (msg.contains('role') ||
                msg.contains('verif') ||
                msg.contains('review') ||
                msg.contains('pending'));
        _error = _underReview ? null : apiErr.message;
        _loading = false;
      });
    } catch (e) {
      setState(() {
        _error = 'Something went wrong. Please try again.';
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(authControllerProvider).session;
    final name = session?.displayName ?? 'Organisation';

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AppRefresh(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          children: [
            LenderPageHeader(
              eyebrow: 'Lender overview',
              title: name,
              subtitle: 'Manage your loans, clients and portfolio.',
              trailing: _loading || _underReview || _error != null
                  ? null
                  : DomeActionButton(
                      icon: Icons.notifications_none_rounded,
                      tooltip: 'Alerts',
                      onTap: () => context.push('/lender/alerts'),
                    ),
            ),
            ..._content(),
          ],
        ),
      ),
    );
  }

  /// The body below the dome. Every branch pads itself and returns plain
  /// children, because the whole page — header included — is one scroll view.
  List<Widget> _content() {
    if (_loading) {
      return const [
        Padding(
          padding: EdgeInsets.only(top: 80),
          child: Center(child: AppLoader(message: 'Loading your dashboard…')),
        ),
      ];
    }

    if (_underReview) {
      return [
        Padding(
          padding: const EdgeInsets.fromLTRB(
            AppInsets.form,
            28,
            AppInsets.form,
            40,
          ),
          child: _UnderReviewBody(
            status: _tenantStatus ?? 'pending_verification',
            note: _verificationNote,
          ),
        ),
      ];
    }

    if (_error != null) {
      return [
        AppStateView(
          icon: Icons.cloud_off_rounded,
          tone: TileTone.red,
          title: 'Could not load dashboard',
          message: _error,
          actionLabel: 'Try again',
          onAction: _load,
        ),
      ];
    }

    return [_Body(summary: _summary!, balance: _balance)];
  }
}

// ── Balance ───────────────────────────────────────────────────────────────────

class _BalanceCard extends StatelessWidget {
  const _BalanceCard({required this.balance});

  final Map<String, dynamic> balance;

  @override
  Widget build(BuildContext context) {
    final value = _money(
      balance['availableMinor'] as String? ??
          balance['balanceMinor'] as String? ??
          '0',
    );
    final total = _money(balance['balanceMinor'] as String? ?? '0');
    final held = _money(balance['heldMinor'] as String? ?? '0');
    final canLend = balance['canLend'] as bool? ?? false;

    return AppCard(
      onTap: () => context.push('/lender/wallet'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text('Available to lend', style: AppText.cardTitle),
              const Spacer(),
              Text(
                'only you can see this',
                style: AppText.caption.copyWith(color: AppColors.muted),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            value,
            style: AppText.rowTitle.copyWith(
              fontSize: 22,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 10),
          Container(height: 1, color: AppColors.line2),
          const SizedBox(height: 8),
          _BalanceRow(label: 'Total balance', value: total, positive: true),
          _BalanceRow(label: 'Reserved for payouts', value: held),
          const SizedBox(height: 6),
          Text(
            canLend
                ? 'Loans are paid from this wallet. Tap to fund it or withdraw.'
                : 'No available balance, so loans cannot be processed right '
                      'now. Tap to fund the wallet.',
            style: AppText.caption.copyWith(
              color: AppColors.muted,
              height: 1.4,
            ),
          ),
        ],
      ),
    );
  }
}

class _BalanceRow extends StatelessWidget {
  const _BalanceRow({
    required this.label,
    required this.value,
    this.positive = false,
  });

  final String label;
  final String value;
  final bool positive;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: AppText.rowSub.copyWith(color: AppColors.muted),
            ),
          ),
          Text(
            value,
            style: AppText.rowTitle.copyWith(
              fontSize: 12,
              color: positive ? AppColors.green700 : AppColors.ink,
            ),
          ),
        ],
      ),
    );
  }
}

// ── Main body ─────────────────────────────────────────────────────────────────

class _Body extends StatelessWidget {
  const _Body({required this.summary, this.balance});

  final Map<String, dynamic> summary;
  final Map<String, dynamic>? balance;

  @override
  Widget build(BuildContext context) {
    final counts = summary['counts'] as Map<String, dynamic>? ?? {};
    final outstanding = summary['outstandingMinor'] as String? ?? '0';
    final clientsCount = summary['clientsCount'] as int? ?? 0;
    final recentLoans = (summary['recentLoans'] as List? ?? [])
        .cast<Map<String, dynamic>>();

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppInsets.page,
        18,
        AppInsets.page,
        AppInsets.aboveNav,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (balance != null) ...[
            _BalanceCard(balance: balance!),
            const SizedBox(height: 12),
          ],
          StatsStrip(
            stats: [
              StatFigure('Outstanding', _money(outstanding)),
              StatFigure(
                'Active',
                '${counts['active'] ?? 0}',
                tone: TileTone.green,
              ),
              StatFigure(
                'Overdue',
                '${counts['overdue'] ?? 0}',
                tone: TileTone.red,
              ),
              StatFigure('Clients', '$clientsCount'),
            ],
          ),
          const SizedBox(height: 14),
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Generated from interest', style: AppText.cardTitle),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: _InterestFigure(
                        label: 'Contracted',
                        value: _money(
                          summary['interestContractedMinor'] as String? ?? '0',
                        ),
                        color: AppColors.goldInk,
                        hint: 'Across the whole issued book',
                      ),
                    ),
                    Container(width: 1, height: 54, color: AppColors.line2),
                    Expanded(
                      child: _InterestFigure(
                        label: 'Collected',
                        value: _money(
                          summary['interestCollectedMinor'] as String? ?? '0',
                        ),
                        color: AppColors.green700,
                        hint: 'Interest actually banked',
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          const NoticeBanner(
            tone: TileTone.amber,
            icon: Icons.open_in_browser_rounded,
            title: 'Full dashboard in console',
            message:
                'Approve requests, manage products & view reports in the '
                'Kumvwa web console.',
          ),
          const SizedBox(height: 18),
          if (recentLoans.isNotEmpty) ...[
            const SectionHeader(title: 'Recent loans'),
            for (final loan in recentLoans)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: _LoanRow(
                  loan: loan,
                  onTap: () => context.push('/lender/loans/${loan['id']}'),
                ),
              ),
          ] else
            const AppCard(
              child: AppStateView(
                icon: Icons.receipt_long_outlined,
                title: 'No loans yet',
                message: 'Approve a request in the console to get started.',
                compact: true,
              ),
            ),
        ],
      ),
    );
  }
}

// ── Under review body ─────────────────────────────────────────────────────────

class _UnderReviewBody extends StatelessWidget {
  const _UnderReviewBody({required this.status, this.note});

  final String status;
  final String? note;

  @override
  Widget build(BuildContext context) {
    final rejected = status == 'rejected';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Center(
          child: IconTile(
            tone: rejected ? TileTone.red : TileTone.amber,
            size: 72,
            icon: rejected
                ? Icons.error_outline_rounded
                : Icons.hourglass_top_rounded,
          ),
        ),
        const SizedBox(height: 18),
        Text(
          status == 'rejected'
              ? 'Verification needs attention'
              : status == 'suspended'
              ? 'Account suspended'
              : 'Under review',
          style: AppText.cardTitle,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 8),
        Text(
          rejected
              ? 'Your application review is complete. Make the requested '
                    'changes and resubmit for another review.'
              : 'Your organisation is being verified by the Kumvwa team. '
                    'This usually takes1 to 2 business days.',
          style: AppText.paragraph,
          textAlign: TextAlign.center,
        ),
        if (rejected) ...[
          const SizedBox(height: 16),
          NoticeBanner(
            tone: TileTone.red,
            title: 'Reviewer comments',
            message: note?.trim().isNotEmpty == true
                ? note!
                : 'Please review and correct your application.',
          ),
          const SizedBox(height: 14),
          AppButton(
            label: 'Review and resubmit',
            icon: Icons.edit_note_rounded,
            onPressed: () => context.go('/lender/application-review'),
          ),
        ],
        const SizedBox(height: 24),
        const _ReviewStep(
          icon: Icons.mark_email_read_outlined,
          label: "You'll receive a notification once approved",
        ),
        const SizedBox(height: 10),
        const _ReviewStep(
          icon: Icons.verified_outlined,
          label: 'Business details and contact identity are checked',
        ),
        const SizedBox(height: 10),
        const _ReviewStep(
          icon: Icons.dashboard_outlined,
          label: 'Full console access unlocks on approval',
        ),
        const SizedBox(height: 26),
        const NoticeBanner(
          tone: TileTone.amber,
          icon: Icons.support_agent_rounded,
          message: 'Questions? Email support@kumvwa.com',
        ),
      ],
    );
  }
}

// ── Shared widgets ────────────────────────────────────────────────────────────

class _LoanRow extends StatelessWidget {
  const _LoanRow({required this.loan, required this.onTap});

  final Map<String, dynamic> loan;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final status = loan['status'] as String? ?? '';
    final clientName = loan['clientName'] as String? ?? '?';
    final profileImageUrl = loan['profileImageUrl'] as String?;

    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
      child: AppRow(
        showDivider: false,
        title: clientName,
        subtitle: _money(loan['principalMinor'] as String? ?? '0'),
        leading: SizedBox(
          width: 34,
          height: 34,
          child: ClipOval(
            child: profileImageUrl != null
                ? Image.network(
                    profileImageUrl,
                    width: 34,
                    height: 34,
                    cacheWidth: decodeWidthFor(context, 34),
                    fit: BoxFit.cover,
                    errorBuilder: (_, _, _) => _InitialAvatar(name: clientName),
                  )
                : _InitialAvatar(name: clientName),
          ),
        ),
        trailing: status.isEmpty
            ? null
            : StatusTag(
                status[0].toUpperCase() + status.substring(1),
                variant: _variant(status),
              ),
      ),
    );
  }

  static BadgeVariant _variant(String status) => switch (status) {
    'overdue' => BadgeVariant.red,
    'cleared' => BadgeVariant.blue,
    _ => BadgeVariant.green,
  };
}

class _InitialAvatar extends StatelessWidget {
  const _InitialAvatar({required this.name});
  final String name;

  @override
  Widget build(BuildContext context) => Container(
    alignment: Alignment.center,
    color: AppColors.gold50,
    child: Text(
      name.isNotEmpty ? name[0].toUpperCase() : '?',
      style: AppText.cardTitle.copyWith(color: AppColors.goldInk),
    ),
  );
}

class _InterestFigure extends StatelessWidget {
  const _InterestFigure({
    required this.label,
    required this.value,
    required this.color,
    required this.hint,
  });

  final String label;
  final String value;
  final Color color;
  final String hint;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label.toUpperCase(), style: AppText.eyebrowTiny),
          const SizedBox(height: 4),
          Text(
            value,
            style: AppText.statValue.copyWith(color: color),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          const SizedBox(height: 3),
          Text(
            hint,
            style: AppText.fine,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }
}

class _ReviewStep extends StatelessWidget {
  const _ReviewStep({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    return AppCard(
      padding: const EdgeInsets.all(12),
      child: Row(
        children: [
          IconTile(tone: TileTone.blue, size: 34, icon: icon),
          const SizedBox(width: 12),
          Expanded(child: Text(label, style: AppText.paragraph)),
        ],
      ),
    );
  }
}
