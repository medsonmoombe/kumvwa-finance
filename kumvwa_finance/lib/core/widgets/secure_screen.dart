import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Marks the screen as sensitive.
///
/// While this widget is mounted the Android window carries `FLAG_SECURE`, so
/// loan balances, receipts and personal details are blocked from screenshots,
/// screen recording and the recent-apps thumbnail. Nested uses are counted, so
/// pushing a receipt over a loan detail does not clear the flag for the screen
/// underneath it.
///
/// Platform failures are swallowed on purpose: losing screenshot protection is
/// bad, but throwing from `initState` would take the money screen down with it.
class SecureScreen extends StatefulWidget {
  const SecureScreen({super.key, required this.child});

  final Widget child;

  @override
  State<SecureScreen> createState() => _SecureScreenState();
}

class _SecureScreenState extends State<SecureScreen> {
  static const _channel = MethodChannel('kumvwa/secure_screen');
  static int _depth = 0;

  @override
  void initState() {
    super.initState();
    _depth++;
    if (_depth == 1) unawaited(_setSecure(true));
  }

  @override
  void dispose() {
    _depth--;
    if (_depth == 0) unawaited(_setSecure(false));
    super.dispose();
  }

  static Future<void> _setSecure(bool value) async {
    try {
      await _channel.invokeMethod<void>('setSecure', value);
    } catch (_) {
      // Desktop/web hosts and older builds have no handler — ignore.
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
