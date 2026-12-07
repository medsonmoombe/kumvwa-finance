/// A pending invite from a lender this borrower is not linked to yet.
///
/// The invite code is deliberately absent: it lives in the lender's email and
/// has to be typed in to accept.
class LenderInvite {
  const LenderInvite({
    required this.id,
    required this.lenderId,
    required this.lenderName,
    required this.invitedName,
    this.expiresAt,
  });

  final String id;
  final String lenderId;
  final String lenderName;
  final String invitedName;
  final DateTime? expiresAt;

  factory LenderInvite.fromJson(Map<String, dynamic> j) => LenderInvite(
    id: j['id'] as String? ?? '',
    lenderId: j['lenderId'] as String? ?? '',
    lenderName: j['lenderName'] as String? ?? 'Lender',
    invitedName: j['invitedName'] as String? ?? '',
    expiresAt: DateTime.tryParse(j['expiresAt'] as String? ?? ''),
  );
}

class AcceptedLenderInvite {
  const AcceptedLenderInvite({
    required this.lenderId,
    required this.lenderName,
    this.alreadyLinked = false,
  });

  final String lenderId;
  final String lenderName;
  final bool alreadyLinked;

  factory AcceptedLenderInvite.fromJson(Map<String, dynamic> j) =>
      AcceptedLenderInvite(
        lenderId: j['lenderId'] as String? ?? '',
        lenderName: j['lenderName'] as String? ?? 'Lender',
        alreadyLinked: j['alreadyLinked'] as bool? ?? false,
      );
}
