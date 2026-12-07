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
import 'package:kumvwa_finance/core/widgets/app_badge.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/app_loader.dart';
import 'package:kumvwa_finance/core/widgets/app_refresh.dart';
import 'package:kumvwa_finance/core/widgets/app_state.dart';
import 'package:kumvwa_finance/core/widgets/dome_header.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/features/lender/presentation/widgets/lender_page_header.dart';

class LenderClientsScreen extends ConsumerStatefulWidget {
  const LenderClientsScreen({super.key});

  @override
  ConsumerState<LenderClientsScreen> createState() =>
      _LenderClientsScreenState();
}

class _LenderClientsScreenState extends ConsumerState<LenderClientsScreen> {
  List<Map<String, dynamic>> _clients = [];
  bool _loading = true;
  String? _error;
  String _query = '';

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
      final res = await client.getA('/clients');
      final items = ((res.data as Map<String, dynamic>)['items'] as List? ?? [])
          .cast<Map<String, dynamic>>();
      setState(() {
        _clients = items;
        _loading = false;
      });
    } on DioException catch (e) {
      setState(() {
        _error = ApiException.fromDio(e).message;
        _loading = false;
      });
    } catch (e) {
      setState(() {
        _error = 'Something went wrong. Please try again.';
        _loading = false;
      });
    }
  }

  List<Map<String, dynamic>> get _filtered {
    if (_query.isEmpty) return _clients;
    final q = _query.toLowerCase();
    return _clients
        .where(
          (c) =>
              (c['name'] as String? ?? '').toLowerCase().contains(q) ||
              (c['phone'] as String? ?? '').contains(q),
        )
        .toList();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AppRefresh(
        onRefresh: _load,
        // A lender's book can be hundreds of clients. Building the rows eagerly
        // (the old `ListView(children: [...])`) paid for every row and every
        // avatar before the first frame; the list now builds what is visible.
        child: CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            SliverToBoxAdapter(
              child: LenderPageHeader(
                eyebrow: 'Lender workspace',
                title: 'Clients',
                subtitle:
                    'Manage your borrower relationships · ${_clients.length} clients',
                trailing: DomeActionButton(
                  icon: Icons.person_add_alt_1_rounded,
                  tooltip: 'Add client',
                  onTap: () => context.push('/lender/clients/new'),
                ),
              ),
            ),
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(
                  AppInsets.page,
                  14,
                  AppInsets.page,
                  0,
                ),
                child: _SearchBar(onChanged: (v) => setState(() => _query = v)),
              ),
            ),
            const SliverToBoxAdapter(child: SizedBox(height: 10)),
            _contentSliver(),
          ],
        ),
      ),
    );
  }

  Widget _contentSliver() {
    if (_loading) {
      return const SliverToBoxAdapter(
        child: Padding(
          padding: EdgeInsets.only(top: 60),
          child: Center(child: AppLoader(message: 'Loading clients…')),
        ),
      );
    }

    if (_error != null) {
      return SliverToBoxAdapter(
        child: AppStateView(
          icon: Icons.cloud_off_rounded,
          tone: TileTone.red,
          title: 'Could not load clients',
          message: _error,
          actionLabel: 'Try again',
          onAction: _load,
        ),
      );
    }

    final clients = _filtered;
    if (clients.isEmpty) {
      return SliverToBoxAdapter(
        child: AppStateView(
          icon: Icons.people_outline_rounded,
          title: _query.isNotEmpty
              ? 'No clients match your search'
              : 'No clients yet',
          message: _query.isNotEmpty
              ? 'Try a different name or phone number.'
              : 'Add your first borrower to start issuing loans.',
        ),
      );
    }

    return SliverPadding(
      padding: const EdgeInsets.symmetric(horizontal: AppInsets.page),
      sliver: SliverList.builder(
        itemCount: clients.length,
        itemBuilder: (context, index) {
          final client = clients[index];
          return Padding(
            padding: EdgeInsets.only(
              bottom: index == clients.length - 1 ? AppInsets.aboveNav : 8,
            ),
            child: _ClientRow(
              client: client,
              onTap: () => context.push('/lender/clients/${client['id']}'),
            ),
          );
        },
      ),
    );
  }
}

class _SearchBar extends StatelessWidget {
  const _SearchBar({required this.onChanged});

  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: AppSizes.field,
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(AppRadii.input),
        border: Border.all(color: AppColors.line2, width: 1.5),
      ),
      child: Row(
        children: [
          const SizedBox(width: 13),
          const Icon(Icons.search_rounded, size: 17, color: AppColors.muted),
          const SizedBox(width: 9),
          Expanded(
            child: TextField(
              onChanged: onChanged,
              cursorColor: AppColors.blue500,
              cursorWidth: 1.5,
              style: AppText.rowTitle.copyWith(
                fontSize: 13,
                fontWeight: FontWeight.w500,
              ),
              decoration: InputDecoration(
                isDense: true,
                border: InputBorder.none,
                enabledBorder: InputBorder.none,
                focusedBorder: InputBorder.none,
                filled: true,
                fillColor: Colors.transparent,
                hintText: 'Search by name or phone',
                hintStyle: AppText.rowSub.copyWith(fontSize: 13),
                contentPadding: EdgeInsets.zero,
              ),
            ),
          ),
          const SizedBox(width: 13),
        ],
      ),
    );
  }
}

class _ClientRow extends StatelessWidget {
  const _ClientRow({required this.client, required this.onTap});

  final Map<String, dynamic> client;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final name = client['name'] as String? ?? 'Unknown';
    final status = (client['status'] as String? ?? '').trim();
    final outstanding = client['outstandingMinor'] as String?;

    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
      child: Row(
        children: [
          IconTile(
            tone: _statusTone(status),
            size: 38,
            child: Text(
              Fmt.initials(name),
              style: AppText.cardTitle.copyWith(
                color: tileColors(_statusTone(status)).fg,
                fontSize: 12,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name, style: AppText.rowTitle),
                const SizedBox(height: 2),
                Text(client['phone'] as String? ?? '', style: AppText.rowSub),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              if (outstanding != null)
                Text(
                  Fmt.money((int.tryParse(outstanding) ?? 0) / 100),
                  style: AppText.rowAmount.copyWith(color: AppColors.goldInk),
                ),
              if (status.isNotEmpty) ...[
                const SizedBox(height: 4),
                StatusTag(_label(status), variant: _badgeVariant(status)),
              ],
            ],
          ),
        ],
      ),
    );
  }

  static TileTone _statusTone(String status) => switch (status) {
    'overdue' => TileTone.red,
    'active' => TileTone.green,
    'cleared' => TileTone.blue,
    _ => TileTone.neutral,
  };

  static BadgeVariant _badgeVariant(String status) => switch (status) {
    'overdue' => BadgeVariant.red,
    'active' => BadgeVariant.green,
    _ => BadgeVariant.blue,
  };

  static String _label(String status) =>
      status.isEmpty ? status : status[0].toUpperCase() + status.substring(1);
}
