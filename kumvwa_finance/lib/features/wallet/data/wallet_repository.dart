import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';

/// The lender's wallet, exactly as the API reports it. All money is integer
/// minor units (ngwee) carried as strings, never a double.
class WalletSummary {
  const WalletSummary({
    required this.currency,
    required this.balanceMinor,
    required this.heldMinor,
    required this.availableMinor,
    required this.canLend,
    required this.settlementPhone,
    required this.topUpMin,
    required this.topUpMax,
    required this.topUpDaily,
    required this.withdrawMin,
    required this.withdrawMax,
    required this.withdrawDaily,
  });

  final String currency;
  final String balanceMinor;
  final String heldMinor;
  final String availableMinor;
  final bool canLend;
  final String? settlementPhone;
  final String topUpMin;
  final String topUpMax;
  final String topUpDaily;
  final String withdrawMin;
  final String withdrawMax;
  final String withdrawDaily;

  int get availableNgwee => int.tryParse(availableMinor) ?? 0;
  int get balanceNgwee => int.tryParse(balanceMinor) ?? 0;
  int get heldNgwee => int.tryParse(heldMinor) ?? 0;

  static String _s(Map<String, dynamic> l, String k) => l[k] as String? ?? '0';

  factory WalletSummary.fromJson(Map<String, dynamic> json) {
    final limits = json['limits'] as Map<String, dynamic>? ?? const {};
    return WalletSummary(
      currency: json['currency'] as String? ?? 'ZMW',
      balanceMinor: _s(json, 'balanceMinor'),
      heldMinor: _s(json, 'heldMinor'),
      availableMinor: _s(json, 'availableMinor'),
      canLend: json['canLend'] as bool? ?? false,
      settlementPhone: json['settlementPhone'] as String?,
      topUpMin: _s(limits, 'topUpMin'),
      topUpMax: _s(limits, 'topUpMax'),
      topUpDaily: _s(limits, 'topUpDaily'),
      withdrawMin: _s(limits, 'withdrawMin'),
      withdrawMax: _s(limits, 'withdrawMax'),
      withdrawDaily: _s(limits, 'withdrawDaily'),
    );
  }
}

class WalletEntry {
  const WalletEntry({
    required this.id,
    required this.type,
    required this.direction,
    required this.amountMinor,
    required this.balanceAfterMinor,
    required this.reference,
    required this.createdAt,
  });

  final String id;
  final String type;
  final String direction;
  final String amountMinor;
  final String balanceAfterMinor;
  final String? reference;
  final DateTime createdAt;

  bool get isCredit => direction == 'credit';

  factory WalletEntry.fromJson(Map<String, dynamic> json) => WalletEntry(
    id: json['id'] as String? ?? '',
    type: json['type'] as String? ?? '',
    direction: json['direction'] as String? ?? 'debit',
    amountMinor: json['amountMinor'] as String? ?? '0',
    balanceAfterMinor: json['balanceAfterMinor'] as String? ?? '0',
    reference: json['reference'] as String?,
    createdAt:
        DateTime.tryParse(json['createdAt'] as String? ?? '') ?? DateTime.now(),
  );
}

final walletRepositoryProvider = Provider<WalletRepository>(
  (ref) => WalletRepository(ref.read(apiClientProvider)),
);

/// Reads and movements for the signed-in lender's wallet.
///
/// The tenant is never sent: every route derives it from the bearer token, so
/// this repository cannot ask for, or spend, another lender's money.
class WalletRepository {
  WalletRepository(this._api);

  final ApiClient _api;
  static const _uuid = Uuid();

  Future<WalletSummary> summary() async {
    final res = await _api.getA('/wallet');
    return WalletSummary.fromJson(res.data as Map<String, dynamic>);
  }

  Future<List<WalletEntry>> entries({int limit = 50}) async {
    final res = await _api.getA('/wallet/entries', query: {'limit': limit});
    final items = (res.data as Map<String, dynamic>)['items'] as List? ?? [];
    return items
        .cast<Map<String, dynamic>>()
        .map(WalletEntry.fromJson)
        .toList(growable: false);
  }

  /// Starts a collection. The prompt goes to the caller's registered number;
  /// the balance only moves once the payment actually settles.
  Future<Map<String, dynamic>> topUp(double amount) async {
    final res = await _api.postA(
      '/wallet/topups',
      data: {'amount': amount},
      // A retried tap must not charge twice.
      headers: {'Idempotency-Key': _uuid.v4()},
    );
    return res.data as Map<String, dynamic>;
  }

  /// Sends a payout to the owner's registered number. The destination is not a
  /// parameter, the server resolves it from the account.
  Future<Map<String, dynamic>> withdraw(double amount) async {
    final res = await _api.postA(
      '/wallet/withdrawals',
      data: {'amount': amount},
      headers: {'Idempotency-Key': _uuid.v4()},
    );
    return res.data as Map<String, dynamic>;
  }
}
