import 'package:flutter/material.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/widgets/dome_header.dart';

/// The branded top of every lender page.
///
/// One header for both jobs: a tab's hero (no [onBack]) and a pushed page's
/// title bar ([onBack] present, and the compressed dome that goes with it).
/// It is the same [DomeHeader] the sign-in, registration and invite screens
/// open with, so the lender workspace stops looking like a second product.
class LenderPageHeader extends StatelessWidget {
  const LenderPageHeader({
    super.key,
    required this.title,
    this.eyebrow,
    this.subtitle,
    this.onBack,
    this.trailing,
  });

  final String title;

  /// Gold letterspaced label above the title — the mockup's eyebrow.
  final String? eyebrow;

  final String? subtitle;
  final VoidCallback? onBack;

  /// Right-hand action in the back-button row (an "add client" disc, an
  /// alerts disc). Not shown on a header with no back button unless the caller
  /// wants a lone action on the dome.
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final hasRow = onBack != null || trailing != null;
    // The header is the first item of the page's scroll view, so it owns the
    // status-bar inset itself — there is no SafeArea above it to provide one.
    final statusBar = MediaQuery.paddingOf(context).top;

    return DomeHeader(
      small: hasRow,
      padding: EdgeInsets.fromLTRB(
        AppInsets.page,
        statusBar + (hasRow ? 10 : 16),
        AppInsets.page,
        hasRow ? 20 : 24,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (hasRow) ...[
            Row(
              children: [
                if (onBack != null)
                  DomeBackButton(onTap: onBack!, tooltip: 'Back')
                else
                  const SizedBox(width: 34),
                const Spacer(),
                if (trailing != null) trailing!,
              ],
            ),
            const SizedBox(height: 10),
          ],
          // Every dome carries a small gold line. Lender screens title theirs
          // with the workspace; anything without one falls back to the brand.
          Text(
            (eyebrow ?? 'KUMVWA FINANCE').toUpperCase(),
            style: AppText.eyebrow.copyWith(color: AppColors.goldAccent),
          ),
          const SizedBox(height: 5),
          Text(
            title,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: AppText.domeTitle,
          ),
          if (subtitle != null && subtitle!.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              subtitle!,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: AppText.sheetSub.copyWith(color: AppColors.onGradientSub),
            ),
          ],
        ],
      ),
    );
  }
}
