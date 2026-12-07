import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/network/api_exception.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/app_loader.dart';
import 'package:kumvwa_finance/core/widgets/app_refresh.dart';
import 'package:kumvwa_finance/core/widgets/app_row.dart';
import 'package:kumvwa_finance/core/widgets/app_state.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/features/lender/presentation/widgets/lender_page_header.dart';

class LenderClientDetailScreen extends ConsumerStatefulWidget {
  const LenderClientDetailScreen({super.key, required this.clientId});
  final String clientId;

  @override
  ConsumerState<LenderClientDetailScreen> createState() =>
      _LenderClientDetailScreenState();
}

class _LenderClientDetailScreenState
    extends ConsumerState<LenderClientDetailScreen> {
  Map<String, dynamic>? _client;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final result = await ref
          .read(apiClientProvider)
          .getA('/clients/${widget.clientId}');
      if (mounted) {
        setState(() => _client = Map<String, dynamic>.from(result.data as Map));
      }
    } on DioException catch (e) {
      if (mounted) setState(() => _error = ApiException.fromDio(e).message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final client = _client;
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AppRefresh(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          children: [
            LenderPageHeader(
              eyebrow: 'Client profile',
              title: client?['name'] as String? ?? 'Client details',
              subtitle: 'Review this client’s profile and loan activity',
              onBack: () => context.pop(),
            ),
            if (client == null)
              _placeholder()
            else
              Padding(
                padding: const EdgeInsets.fromLTRB(
                  AppInsets.page,
                  18,
                  AppInsets.page,
                  32,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _PerformanceCard(raw: client['performance']),
                    const SizedBox(height: 18),
                    const SectionHeader(title: 'Profile'),
                    AppCard(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 4,
                      ),
                      child: Column(children: _profileRows(client)),
                    ),
                    const SizedBox(height: 18),
                    const SectionHeader(title: 'Loans'),
                    _LoansCard(loans: client['loans']),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _placeholder() {
    if (_error != null) {
      return AppStateView(
        icon: Icons.cloud_off_rounded,
        tone: TileTone.red,
        title: 'Could not load this client',
        message: _error,
        actionLabel: 'Try again',
        onAction: _load,
      );
    }
    return const Padding(
      padding: EdgeInsets.only(top: 80),
      child: Center(child: AppLoader(message: 'Loading client…')),
    );
  }

  static List<Widget> _profileRows(Map<String, dynamic> client) {
    final rows = <(String, String)>[
      ('Email', client['email'] as String? ?? 'Not provided'),
      ('NRC', client['nrc'] as String? ?? 'Not provided'),
      ('Date of birth', client['dob']?.toString() ?? 'Not provided'),
      ('Address', client['address'] as String? ?? 'Not provided'),
      ('Employment', client['employmentStatus'] as String? ?? 'Not provided'),
      ('Income band', client['incomeBand'] as String? ?? 'Not provided'),
      ('Income source', client['incomeSource'] as String? ?? 'Not provided'),
      ('Next of kin', client['kinName'] as String? ?? 'Not provided'),
      ('Kin phone', client['kinPhone'] as String? ?? 'Not provided'),
      ('Second next of kin', client['kin2Name'] as String? ?? 'Not provided'),
      ('Second kin phone', client['kin2Phone'] as String? ?? 'Not provided'),
    ];
    return [
      for (var i = 0; i < rows.length; i++)
        KeyValueRow(
          label: rows[i].$1,
          value: rows[i].$2,
          dense: true,
          showDivider: i < rows.length - 1,
        ),
    ];
  }
}

class _LoansCard extends StatelessWidget {
  const _LoansCard({required this.loans});

  final Object? loans;

  @override
  Widget build(BuildContext context) {
    final items = (loans as List? ?? const [])
        .map((raw) => Map<String, dynamic>.from(raw as Map))
        .toList();

    if (items.isEmpty) {
      return const AppCard(
        child: AppStateView(
          icon: Icons.receipt_long_outlined,
          title: 'No loans yet',
          message: 'This client has not taken a loan with you.',
          compact: true,
        ),
      );
    }

    return AppCard(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
      child: Column(
        children: [
          for (var i = 0; i < items.length; i++)
            AppRow(
              title: items[i]['loanRef'] as String? ?? 'Loan',
              subtitle:
                  '${items[i]['status'] ?? ''} · Outstanding '
                  '${Fmt.money((items[i]['outstanding'] as num?) ?? 0)}',
              showDivider: i < items.length - 1,
              trailing: const Icon(
                Icons.chevron_right_rounded,
                size: 18,
                color: AppColors.muted,
              ),
              onTap: () => context.push('/lender/loans/${items[i]['id']}'),
            ),
        ],
      ),
    );
  }
}

/// "Would you lend to them again?" — the borrower's on-time payment
/// percentage for THIS lender's book only.
///
/// Before any installment has fallen due there is no judgement to make, so the
/// card says so rather than showing a misleading 0%.
class _PerformanceCard extends StatelessWidget {
  const _PerformanceCard({required this.raw});
  final Object? raw;

  @override
  Widget build(BuildContext context) {
    final p = raw is Map ? Map<String, dynamic>.from(raw as Map) : null;
    if (p == null) return const SizedBox.shrink();

    final hasHistory = p['hasHistory'] == true;
    final rate = ((p['onTimeRate'] as num?) ?? 0).toDouble();
    final onTime = (p['onTime'] as num?)?.toInt() ?? 0;
    final late = (p['late'] as num?)?.toInt() ?? 0;
    final overdueNow = (p['overdueNow'] as num?)?.toInt() ?? 0;

    final tone = !hasHistory
        ? AppColors.muted
        : rate >= 80
        ? AppColors.green700
        : rate >= 50
        ? AppColors.amber
        : AppColors.red;

    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Repayment behaviour', style: AppText.cardTitle),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      hasHistory ? '${_trim(rate)}%' : 'N/A',
                      style: AppText.statValue.copyWith(
                        color: tone,
                        fontSize: 30,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      hasHistory ? 'paid on time' : 'No instalments due yet',
                      style: AppText.fine,
                    ),
                  ],
                ),
              ),
              // Only rendered once something has actually been judged.
              if (hasHistory)
                Column(
                  children: [
                    _Count(
                      label: 'On time',
                      value: onTime,
                      color: AppColors.green700,
                    ),
                    const SizedBox(height: 6),
                    _Count(label: 'Late', value: late, color: AppColors.amber),
                    const SizedBox(height: 6),
                    _Count(
                      label: 'Overdue',
                      value: overdueNow,
                      color: AppColors.red,
                    ),
                  ],
                ),
            ],
          ),
          if (hasHistory) ...[
            const SizedBox(height: 12),
            // Proportion bar — reads the same numbers as the counts above.
            ClipRRect(
              borderRadius: BorderRadius.circular(AppRadii.pill),
              child: LinearProgressIndicator(
                value: rate / 100,
                minHeight: 6,
                backgroundColor: AppColors.neutral,
                valueColor: AlwaysStoppedAnimation<Color>(tone),
              ),
            ),
            const SizedBox(height: 8),
            const Text(
              'Lenders use this to decide whether to recommend this borrower.',
              style: AppText.fine,
            ),
          ],
        ],
      ),
    );
  }

  static String _trim(double v) =>
      v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(1);
}

class _Count extends StatelessWidget {
  const _Count({required this.label, required this.value, required this.color});
  final String label;
  final int value;
  final Color color;

  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Container(
        width: 7,
        height: 7,
        decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      ),
      const SizedBox(width: 6),
      Text('$value $label', style: AppText.fine),
    ],
  );
}
