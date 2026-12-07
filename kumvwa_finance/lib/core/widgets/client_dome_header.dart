import 'package:flutter/material.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/widgets/dome_header.dart';

/// The domed header for the borrower's screens, History, Alerts, Profile and
/// Payment receipts.
///
/// It used to carry its own navy gradient, gold radial glow and 36dp corner
/// radius, so the client app read as a different product from the splash,
/// sign-in and registration screens. It is now the same [DomeHeader] they open
/// with, and it sits inside each screen's scroll view (the status-bar inset is
/// part of its own padding) so it scrolls away with the page.
class ClientDomeHeader extends StatelessWidget {
  const ClientDomeHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.trailing,
    this.onBack,
    this.bottom,
    this.eyebrow = 'KUMVWA FINANCE',
  });

  final String title;
  final String? subtitle;

  /// Small gold label above the title. The brand line by default, so every
  /// dome carries it; a screen with a better short label may override it.
  final String eyebrow;

  /// Right-hand widget in the title row (e.g. a "Mark all read" link).
  final Widget? trailing;

  /// If provided, a circular back button is shown above the title.
  final VoidCallback? onBack;

  /// Extra widget rendered below the title block (e.g. a segmented control or
  /// an avatar picker).
  final Widget? bottom;

  @override
  Widget build(BuildContext context) {
    return DomeHeader(
      small: true,
      padding: EdgeInsets.fromLTRB(
        AppInsets.page,
        MediaQuery.paddingOf(context).top + 14,
        AppInsets.page,
        bottom != null ? 20 : 22,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (onBack != null) ...[
            DomeBackButton(onTap: onBack!, tooltip: 'Back'),
            const SizedBox(height: 10),
          ],
          if (eyebrow.trim().isNotEmpty) ...[
            Text(
              eyebrow.toUpperCase(),
              style: AppText.eyebrow.copyWith(color: AppColors.goldAccent),
            ),
            const SizedBox(height: 5),
          ],
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: AppText.domeTitle,
                    ),
                    if (subtitle != null && subtitle!.isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text(
                        subtitle!,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: AppText.sheetSub.copyWith(
                          color: AppColors.onGradientSub,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              if (trailing != null) ...[const SizedBox(width: 8), trailing!],
            ],
          ),
          if (bottom != null) ...[const SizedBox(height: 14), bottom!],
        ],
      ),
    );
  }
}
