import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:kumvwa_finance/core/navigation/back.dart';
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

class LenderLoanDetailScreen extends ConsumerStatefulWidget {
  const LenderLoanDetailScreen({super.key, required this.loanId});
  final String loanId;
  @override
  ConsumerState<LenderLoanDetailScreen> createState() =>
      _LenderLoanDetailScreenState();
}

class _LenderLoanDetailScreenState
    extends ConsumerState<LenderLoanDetailScreen> {
  Map<String, dynamic>? _loan;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final response = await ref
          .read(apiClientProvider)
          .getA('/loans/${widget.loanId}');
      if (mounted) {
        setState(() => _loan = Map<String, dynamic>.from(response.data as Map));
      }
    } on DioException catch (e) {
      if (mounted) setState(() => _error = ApiException.fromDio(e).message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loan = _loan;
    final schedule = (loan?['schedule'] as List? ?? const []);

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AppRefresh(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          children: [
            LenderPageHeader(
              eyebrow: 'Loan details',
              title: loan?['loanRef'] as String? ?? 'Loan overview',
              subtitle: 'Review the loan balance, terms and repayment activity',
              onBack: () => popOrGoHome(context),
            ),
            if (loan == null)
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
                    AppCard(
                      tone: TileTone.amber,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Outstanding', style: AppText.rowSub),
                          const SizedBox(height: 4),
                          Text(
                            Fmt.money((loan['outstanding'] as num?) ?? 0),
                            style: AppText.amountLarge.copyWith(
                              color: AppColors.goldInk,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    AppCard(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 4,
                      ),
                      child: Column(
                        children: [
                          KeyValueRow(
                            label: 'Status',
                            value: _label(loan['status'] as String? ?? ''),
                          ),
                          KeyValueRow(
                            label: 'Principal',
                            value: Fmt.money((loan['principal'] as num?) ?? 0),
                          ),
                          KeyValueRow(
                            label: 'Total due',
                            value: Fmt.money((loan['totalDue'] as num?) ?? 0),
                          ),
                          KeyValueRow(
                            label: 'Paid',
                            value: Fmt.money((loan['paidAmount'] as num?) ?? 0),
                          ),
                          KeyValueRow(
                            label: 'Term',
                            value: '${loan['termCount'] ?? 0} months',
                          ),
                          KeyValueRow(
                            label: 'Frequency',
                            value: loan['frequency'] as String? ?? '-',
                            showDivider: false,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 18),
                    const SectionHeader(title: 'Repayment schedule'),
                    if (schedule.isEmpty)
                      const AppCard(
                        child: AppStateView(
                          icon: Icons.event_available_outlined,
                          title: 'No instalments yet',
                          message:
                              'The schedule appears once the loan is disbursed.',
                          compact: true,
                        ),
                      )
                    else
                      AppCard(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 4,
                        ),
                        child: Column(
                          children: [
                            for (var i = 0; i < schedule.length; i++)
                              AppRow(
                                title:
                                    'Installment '
                                    '${(schedule[i] as Map)['seq']}',
                                subtitle:
                                    (schedule[i] as Map)['dueDate']
                                        ?.toString() ??
                                    '',
                                showDivider: i < schedule.length - 1,
                                trailing: Text(
                                  Fmt.money(
                                    ((schedule[i] as Map)['amount'] as num?) ??
                                        0,
                                  ),
                                  style: AppText.rowAmount.copyWith(
                                    color: AppColors.goldInk,
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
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
        title: 'Could not load this loan',
        message: _error,
        actionLabel: 'Try again',
        onAction: _load,
      );
    }
    return const Padding(
      padding: EdgeInsets.only(top: 80),
      child: Center(child: AppLoader(message: 'Loading loan…')),
    );
  }

  static String _label(String status) =>
      status.isEmpty ? status : status[0].toUpperCase() + status.substring(1);
}
