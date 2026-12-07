import 'package:flutter/material.dart';

import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';

/// One centred message for a screen or list that has nothing to show — an empty
/// list, a failed load, or a blocked state.
///
/// Every lender page used to hand-roll this with its own icon size, its own
/// spacing and its own button, which is how one error came out gold and the
/// next one came out blue. The tone carries the meaning: [TileTone.red] for a
/// failure, [TileTone.neutral] for "nothing here yet".
class AppStateView extends StatelessWidget {
  const AppStateView({
    super.key,
    required this.icon,
    required this.title,
    this.message,
    this.tone = TileTone.neutral,
    this.actionLabel,
    this.onAction,
    this.compact = false,
  });

  final IconData icon;
  final String title;
  final String? message;
  final TileTone tone;

  /// Retry / call-to-action. Omitted when there is nothing the user can do.
  final String? actionLabel;
  final VoidCallback? onAction;

  /// Tighter spacing for a message that sits inside a card.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.symmetric(
        horizontal: compact ? 18 : 28,
        vertical: compact ? 22 : 40,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconTile(tone: tone, icon: icon, size: compact ? 48 : 60),
          SizedBox(height: compact ? 12 : 16),
          Text(title, textAlign: TextAlign.center, style: AppText.cardTitle),
          if (message != null) ...[
            const SizedBox(height: 6),
            Text(
              message!,
              textAlign: TextAlign.center,
              style: AppText.paragraph,
            ),
          ],
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(height: 18),
            AppButton(
              label: actionLabel!,
              onPressed: onAction,
              tone: AppButtonTone.outline,
              size: AppButtonSize.small,
              expand: false,
            ),
          ],
        ],
      ),
    );
  }
}
