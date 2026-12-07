import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/network/api_exception.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/app_loader.dart';
import 'package:kumvwa_finance/core/widgets/app_refresh.dart';
import 'package:kumvwa_finance/core/widgets/app_sheet.dart';
import 'package:kumvwa_finance/core/widgets/app_state.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/features/lender/presentation/widgets/lender_page_header.dart';

class LenderRequestsScreen extends ConsumerStatefulWidget {
  const LenderRequestsScreen({super.key});

  @override
  ConsumerState<LenderRequestsScreen> createState() =>
      _LenderRequestsScreenState();
}

class _LenderRequestsScreenState extends ConsumerState<LenderRequestsScreen> {
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;
  String? _error;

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
      final response = await ref
          .read(apiClientProvider)
          .getA('/loan-requests/inbox?status=pending');
      final data = response.data as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _items = (data['items'] as List? ?? [])
            .map((e) => Map<String, dynamic>.from(e as Map))
            .toList();
        _loading = false;
      });
    } on DioException catch (e) {
      if (mounted) {
        setState(() {
          _error = ApiException.fromDio(e).message;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = 'Could not load loan requests';
          _loading = false;
        });
      }
    }
  }

  Future<void> _open(Map<String, dynamic> request) async {
    try {
      final response = await ref
          .read(apiClientProvider)
          .getA('/loan-requests/${request['id']}');
      if (!mounted) return;
      await showAppSheet<void>(
        context: context,
        builder: (_) => _RequestDetail(
          request: Map<String, dynamic>.from(response.data as Map),
        ),
      );
    } on DioException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiException.fromDio(e).message)),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AppRefresh(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          children: [
            LenderPageHeader(
              eyebrow: 'Lender workspace',
              title: 'Loan requests',
              subtitle:
                  'Review new loan applications · ${_items.length} awaiting review',
            ),
            ..._content(),
          ],
        ),
      ),
    );
  }

  List<Widget> _content() {
    if (_loading) {
      return const [
        SizedBox(height: 60),
        Center(child: AppLoader(message: 'Loading requests…')),
      ];
    }

    if (_error != null) {
      return [
        AppStateView(
          icon: Icons.cloud_off_rounded,
          tone: TileTone.red,
          title: 'Could not load requests',
          message: _error,
          actionLabel: 'Try again',
          onAction: _load,
        ),
      ];
    }

    if (_items.isEmpty) {
      return const [
        AppStateView(
          icon: Icons.assignment_turned_in_outlined,
          title: 'All caught up',
          message: 'No loan requests are waiting for review.',
        ),
      ];
    }

    return [
      for (var i = 0; i < _items.length; i++)
        Padding(
          padding: EdgeInsets.fromLTRB(
            AppInsets.page,
            i == 0 ? 16 : 0,
            AppInsets.page,
            i == _items.length - 1 ? AppInsets.aboveNav : 9,
          ),
          child: _RequestRow(request: _items[i], onTap: () => _open(_items[i])),
        ),
    ];
  }
}

class _RequestRow extends StatelessWidget {
  const _RequestRow({required this.request, required this.onTap});

  final Map<String, dynamic> request;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final amount = (request['amount'] as num?) ?? 0;
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          IconTile(
            tone: TileTone.amber,
            size: 42,
            squircle: true,
            icon: Icons.person_outline_rounded,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  request['clientName'] as String? ?? 'Borrower',
                  style: AppText.rowTitle,
                ),
                const SizedBox(height: 2),
                Text(request['phone'] as String? ?? '', style: AppText.rowSub),
                const SizedBox(height: 5),
                Text(
                  '${request['termCount'] ?? 0} months'
                  ' · ${request['purpose'] ?? 'Loan request'}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppText.fine,
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                Fmt.money(amount),
                style: AppText.rowAmount.copyWith(color: AppColors.goldInk),
              ),
              const SizedBox(height: 6),
              const Icon(
                Icons.chevron_right_rounded,
                size: 19,
                color: AppColors.muted,
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _RequestDetail extends StatelessWidget {
  const _RequestDetail({required this.request});

  final Map<String, dynamic> request;

  @override
  Widget build(BuildContext context) {
    final profile = Map<String, dynamic>.from(
      request['clientProfile'] as Map? ?? const {},
    );
    return AppSheet(
      title: 'Request details',
      subtitle: 'What this borrower is asking for',
      scrollable: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppCard(
            tone: TileTone.amber,
            child: Row(
              children: [
                Expanded(
                  child: Text('Amount requested', style: AppText.rowSub),
                ),
                Text(
                  Fmt.money((request['amount'] as num?) ?? 0),
                  style: AppText.amountLarge.copyWith(
                    color: AppColors.goldInk,
                    fontSize: 19,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          AppCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
            child: Column(
              children: [
                KeyValueRow(
                  label: 'Borrower',
                  value: request['clientName'] as String? ?? '-',
                ),
                KeyValueRow(
                  label: 'Phone',
                  value: request['phone'] as String? ?? '-',
                ),
                KeyValueRow(
                  label: 'Repayment term',
                  value: '${request['termCount'] ?? 0} months',
                ),
                KeyValueRow(
                  label: 'Purpose',
                  value: request['purpose'] as String? ?? '-',
                  showDivider: false,
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          const SectionHeader(title: 'Borrower profile'),
          AppCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
            child: Column(
              children: [
                KeyValueRow(
                  label: 'Employment',
                  value:
                      profile['employmentStatus'] as String? ?? 'Not provided',
                ),
                KeyValueRow(
                  label: 'Income band',
                  value: profile['incomeBand'] as String? ?? 'Not provided',
                ),
                KeyValueRow(
                  label: 'Education',
                  value: profile['educationLevel'] as String? ?? 'Not provided',
                ),
                KeyValueRow(
                  label: 'Next of kin',
                  value: profile['nextOfKinName'] as String? ?? 'Not provided',
                ),
                KeyValueRow(
                  label: 'Kin phone',
                  value: profile['nextOfKinPhone'] as String? ?? 'Not provided',
                  showDivider: false,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
