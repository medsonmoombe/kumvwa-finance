import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:kumvwa_finance/core/network/api_exception.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/utils/format.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/app_loader.dart';
import 'package:kumvwa_finance/core/widgets/app_refresh.dart';
import 'package:kumvwa_finance/core/widgets/app_state.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/features/lender/presentation/widgets/lender_page_header.dart';
import 'package:kumvwa_finance/features/wallet/data/wallet_repository.dart';

/// Kwacha as the API accepts it: digits, at most two decimals. Returns null for
/// anything else rather than coercing — an amount is not a guess.
double? _parseKwacha(String raw) {
  final v = raw.trim();
  if (!RegExp(r'^\d+(\.\d{1,2})?$').hasMatch(v)) return null;
  final n = double.tryParse(v);
  return (n != null && n > 0) ? n : null;
}

String _money(String minor) =>
    Fmt.money((int.tryParse(minor) ?? 0) / 100, decimals: 2);

String _entryLabel(String type) => switch (type) {
  'topup' => 'Wallet top-up',
  'wallet_withdrawal' => 'Withdrawal',
  'loan_disbursement' => 'Loan payout',
  'rail_fee' => 'Third-party fee',
  'refund' => 'Refund',
  _ => 'Adjustment',
};

class LenderWalletScreen extends ConsumerStatefulWidget {
  const LenderWalletScreen({super.key});

  @override
  ConsumerState<LenderWalletScreen> createState() => _LenderWalletScreenState();
}

class _LenderWalletScreenState extends ConsumerState<LenderWalletScreen> {
  final _topUp = TextEditingController();
  final _withdraw = TextEditingController();

  WalletSummary? _wallet;
  List<WalletEntry>? _entries;
  String? _error;
  String? _notice;
  bool _loading = true;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _topUp.dispose();
    _withdraw.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final repo = ref.read(walletRepositoryProvider);
      final results = await Future.wait<Object>([
        repo.summary(),
        repo.entries(),
      ]);
      if (!mounted) return;
      setState(() {
        _wallet = results[0] as WalletSummary;
        _entries = results[1] as List<WalletEntry>;
        _loading = false;
      });
    } on DioException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = ApiException.fromDio(e).message;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Something went wrong. Please try again.';
        _loading = false;
      });
    }
  }

  Future<void> _run(
    Future<Map<String, dynamic>> Function(double amount) action,
    TextEditingController field,
  ) async {
    final amount = _parseKwacha(field.text);
    if (amount == null) {
      setState(
        () => _notice = 'Enter an amount in kwacha, e.g. 500 or 500.00.',
      );
      return;
    }
    setState(() {
      _busy = true;
      _notice = null;
    });
    try {
      final res = await action(amount);
      field.clear();
      final reference = res['reference'] as String? ?? '';
      final settled = res['status'] == 'succeeded';
      setState(() {
        _notice = settled
            ? 'Settled ($reference).'
            : 'Started ($reference). Approve the prompt on your phone, the balance '
                  'updates once the payment settles.';
      });
      await _load();
    } on DioException catch (e) {
      setState(() => _notice = ApiException.fromDio(e).message);
    } catch (_) {
      setState(
        () => _notice = 'That could not be completed. Please try again.',
      );
    } finally {
      if (mounted) setState(() => _busy = false);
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
            const LenderPageHeader(
              eyebrow: 'Wallet',
              title: 'Your lending float',
              subtitle:
                  'Loans are paid out of this balance, never from platform money.',
            ),
            ..._body(),
          ],
        ),
      ),
    );
  }

  List<Widget> _body() {
    if (_loading) {
      return const [
        Padding(
          padding: EdgeInsets.only(top: 60),
          child: Center(child: AppLoader(message: 'Loading your wallet…')),
        ),
      ];
    }
    if (_error != null) {
      return [
        AppStateView(
          icon: Icons.cloud_off_rounded,
          tone: TileTone.red,
          title: 'Could not load wallet',
          message: _error,
          actionLabel: 'Try again',
          onAction: _load,
        ),
      ];
    }
    final wallet = _wallet!;
    return [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _BalanceCard(wallet: wallet),
            const SizedBox(height: 12),
            _MovementCard(
              title: 'Fund wallet',
              subtitle:
                  'A prompt is sent to the number registered on your account. '
                  'Money can only come from that number.',
              hint:
                  'Min K${wallet.topUpMin} · max K${wallet.topUpMax} · '
                  'daily K${wallet.topUpDaily}',
              controller: _topUp,
              actionLabel: 'Top up',
              busy: _busy,
              onPressed: () => _run(
                (amount) => ref.read(walletRepositoryProvider).topUp(amount),
                _topUp,
              ),
            ),
            const SizedBox(height: 12),
            _MovementCard(
              title: 'Withdraw',
              subtitle:
                  'Paid only to your registered number'
                  '${wallet.settlementPhone != null ? ' (${wallet.settlementPhone})' : ''}. '
                  'The destination cannot be changed here.',
              hint:
                  'Min K${wallet.withdrawMin} · max K${wallet.withdrawMax} · '
                  'daily K${wallet.withdrawDaily}',
              controller: _withdraw,
              actionLabel: 'Withdraw',
              busy: _busy,
              destructive: true,
              enabled: wallet.availableNgwee > 0,
              disabledNote:
                  'There is no available balance to withdraw right now. Fund the '
                  'wallet, or wait for a payout in flight to settle.',
              onPressed: () => _run(
                (amount) => ref.read(walletRepositoryProvider).withdraw(amount),
                _withdraw,
              ),
            ),
            if (_notice != null) ...[
              const SizedBox(height: 10),
              Text(
                _notice!,
                style: AppText.caption.copyWith(
                  color: AppColors.goldInk,
                  height: 1.45,
                ),
              ),
            ],
            const SizedBox(height: 18),
            Text('Statement', style: AppText.cardTitle),
            const SizedBox(height: 8),
            if (_entries == null || _entries!.isEmpty)
              AppCard(
                child: Text(
                  'No movements yet. Fund the wallet to get started.',
                  style: AppText.caption.copyWith(color: AppColors.muted),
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
                    for (final e in _entries!)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 7),
                        child: Row(
                          children: [
                            Icon(
                              e.isCredit
                                  ? Icons.south_west_rounded
                                  : Icons.north_east_rounded,
                              size: 14,
                              color: e.isCredit
                                  ? AppColors.green700
                                  : AppColors.muted,
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    _entryLabel(e.type),
                                    style: AppText.rowSub,
                                  ),
                                  Text(
                                    Fmt.date(e.createdAt),
                                    style: AppText.caption.copyWith(
                                      color: AppColors.muted,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            Text(
                              '${e.isCredit ? '+' : '−'}${_money(e.amountMinor)}',
                              style: AppText.rowTitle.copyWith(
                                fontSize: 12,
                                color: e.isCredit
                                    ? AppColors.green700
                                    : AppColors.ink,
                              ),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            const SizedBox(height: 14),
            Text(
              'Every movement is written to the audit trail. Processing and '
              'mobile-money fees are shown before you confirm, Kumvwa earns '
              'none of the third-party processing fee.',
              style: AppText.caption.copyWith(
                color: AppColors.muted,
                height: 1.45,
              ),
            ),
          ],
        ),
      ),
    ];
  }
}

class _BalanceCard extends StatelessWidget {
  const _BalanceCard({required this.wallet});

  final WalletSummary wallet;

  @override
  Widget build(BuildContext context) {
    return AppCard(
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
            _money(wallet.availableMinor),
            style: AppText.rowTitle.copyWith(
              fontSize: 24,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 10),
          Container(height: 1, color: AppColors.line2),
          const SizedBox(height: 8),
          _row('Total balance', _money(wallet.balanceMinor)),
          _row('Reserved for payouts', _money(wallet.heldMinor)),
          const SizedBox(height: 6),
          Text(
            wallet.canLend
                ? 'Payouts are checked against this figure, so a loan cannot '
                      'be released twice from the same money.'
                : 'No available balance: loans cannot be processed until you '
                      'fund the wallet.',
            style: AppText.caption.copyWith(
              color: AppColors.muted,
              height: 1.4,
            ),
          ),
        ],
      ),
    );
  }

  Widget _row(String label, String value) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 3),
    child: Row(
      children: [
        Expanded(
          child: Text(
            label,
            style: AppText.rowSub.copyWith(color: AppColors.muted),
          ),
        ),
        Text(value, style: AppText.rowTitle.copyWith(fontSize: 12)),
      ],
    ),
  );
}

class _MovementCard extends StatelessWidget {
  const _MovementCard({
    required this.title,
    required this.subtitle,
    required this.hint,
    required this.controller,
    required this.actionLabel,
    required this.onPressed,
    required this.busy,
    this.destructive = false,
    this.enabled = true,
    this.disabledNote,
  });

  final String title;
  final String subtitle;
  final String hint;
  final TextEditingController controller;
  final String actionLabel;
  final VoidCallback onPressed;
  final bool busy;
  final bool destructive;
  final bool enabled;
  final String? disabledNote;

  @override
  Widget build(BuildContext context) {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: AppText.cardTitle),
          const SizedBox(height: 6),
          Text(
            subtitle,
            style: AppText.caption.copyWith(
              color: AppColors.muted,
              height: 1.4,
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: controller,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [
              FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
            ],
            decoration: const InputDecoration(
              labelText: 'Amount (K)',
              isDense: true,
            ),
          ),
          const SizedBox(height: 8),
          Text(hint, style: AppText.caption.copyWith(color: AppColors.muted)),
          if (!enabled && disabledNote != null) ...[
            const SizedBox(height: 6),
            Text(
              disabledNote!,
              style: AppText.caption.copyWith(
                color: AppColors.goldInk,
                height: 1.4,
              ),
            ),
          ],
          const SizedBox(height: 10),
          AppButton(
            label: actionLabel,
            onPressed: (busy || !enabled) ? null : onPressed,
            busy: busy,
            tone: destructive ? AppButtonTone.outline : AppButtonTone.primary,
          ),
        ],
      ),
    );
  }
}
