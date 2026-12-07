import 'package:flutter/material.dart';
import 'package:kumvwa_finance/core/theme/app_fonts.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';

/// Single source of truth for typography.
///
/// Font: **Poppins** throughout — the geometric sans of the landing reference.
/// Headings are heavy (700–800) and navy, reading copy is grey at 500 with
/// generous leading, and links/eyebrows/emphasis use the vivid CTA blue.
///
/// Scale (matches fintech/banking standard, restyled to the reference):
///   Hero number   36 / 800
///   Screen title  22 / 800
///   Section head  16 / 700
///   Card title    16 / 700
///   Body          14–15 / 500
///   Meta/sub      12.5–13.5 / 500
///   Button        15 / 700
///   Badge/tag     11–12 / 700–800
///
/// Use regular weights for supporting copy and field values, then raise weight
/// for labels, links and headings to create clear hierarchy.
class AppText {
  AppText._();

  static const List<FontFeature> tabular = [FontFeature.tabularFigures()];

  // ─── hero numbers ────────────────────────────────────────────────────────

  /// Large balance / hero number — 36 / 800, tight tracking, tabular.
  static final heroNumber = _poppins(
    36,
    FontWeight.w800,
    AppColors.navy,
    ls: -1.0,
    lh: 1.1,
    figures: true,
  );

  /// Receipt / success amount — 28 / 800, tabular.
  static final receiptAmount = _poppins(
    28,
    FontWeight.w800,
    AppColors.navy,
    ls: -0.6,
    lh: 1.1,
    figures: true,
  );

  /// Amount inside a tinted panel — 24 / 800, tabular.
  static final amountLarge = _poppins(
    24,
    FontWeight.w800,
    AppColors.navy,
    ls: -0.4,
    figures: true,
  );

  // ─── screen titles ───────────────────────────────────────────────────────

  /// Splash headline — 26 / 800, navy.
  static final splashTitle = _poppins(
    26,
    FontWeight.w800,
    AppColors.navy,
    ls: -0.6,
    lh: 1.25,
  );

  /// Screen / AppBar title — 22 / 800, navy.
  static final pageTitle = _poppins(
    22,
    FontWeight.w800,
    AppColors.navy,
    ls: -0.5,
    lh: 1.2,
  );

  /// Dome header title, full — 22 / 800, white.
  static final domeTitle = _poppins(
    22,
    FontWeight.w800,
    Colors.white,
    ls: -0.4,
    lh: 1.2,
  );

  /// Dome header title, compact — 17 / 700, white.
  static final domeTitleSm = _poppins(
    17,
    FontWeight.w700,
    Colors.white,
    ls: -0.2,
    lh: 1.2,
  );

  /// Name on profile dome — 16 / 700, white.
  static final nameOnDome = _poppins(16, FontWeight.w700, Colors.white);

  // ─── section & card headers ──────────────────────────────────────────────

  /// Card / section header — 16 / 700, navy.
  static final cardTitle = _poppins(16, FontWeight.w700, AppColors.navy);
  static final sectionTitle = cardTitle;

  /// Chooser card title — 16 / 700.
  static final chooserTitle = _poppins(16, FontWeight.w700, AppColors.navy);

  /// Bottom-sheet title — 16 / 700.
  static final sheetTitle = _poppins(16, FontWeight.w700, AppColors.navy);

  // ─── figures ─────────────────────────────────────────────────────────────

  /// Stats strip bold figure — 15 / 800, tabular.
  static final statValue = _poppins(
    15,
    FontWeight.w800,
    AppColors.navy,
    figures: true,
  );

  /// Score ring readout — 25 / 800, tabular.
  static final scoreValue = _poppins(
    25,
    FontWeight.w800,
    AppColors.navy,
    ls: -0.4,
    figures: true,
  );

  /// Row trailing amount — 13 / 800, tabular, accent blue.
  static final rowAmount = _poppins(
    13,
    FontWeight.w800,
    AppColors.blueAccent,
    figures: true,
  );

  // ─── reading voice ───────────────────────────────────────────────────────

  /// Primary body — 15 / 500, grey, lh 1.6.
  static const body = TextStyle(
    fontSize: 15,
    fontWeight: FontWeight.w500,
    color: AppColors.bodyText,
    height: 1.6,
  );

  /// Emphasised body — 15 / 700, navy.
  static const bodyStrong = TextStyle(
    fontSize: 15,
    fontWeight: FontWeight.w700,
    color: AppColors.navy,
    height: 1.5,
  );

  /// Text the user types — 15 / 500.
  static const fieldInput = TextStyle(
    fontSize: 15,
    fontWeight: FontWeight.w400,
    color: AppColors.navy,
  );

  /// Secondary / meta — 13.5 / 500, grey, lh 1.5.
  static const subText = TextStyle(
    fontSize: 13.5,
    fontWeight: FontWeight.w500,
    color: AppColors.bodyText,
    height: 1.5,
  );

  /// Field label — 13 / 700, navy.
  static const fieldLabel = TextStyle(
    fontSize: 13,
    fontWeight: FontWeight.w600,
    color: AppColors.navy,
  );

  /// List row primary line — 14 / 700, navy.
  static const rowTitle = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w700,
    color: AppColors.navy,
  );

  /// List row secondary line — 12.5 / 500, grey.
  static const rowSub = TextStyle(
    fontSize: 12.5,
    fontWeight: FontWeight.w500,
    color: AppColors.bodyText,
    height: 1.45,
  );

  /// Sheet subtitle — 13.5 / 500, grey.
  static const sheetSub = TextStyle(
    fontSize: 13.5,
    fontWeight: FontWeight.w500,
    color: AppColors.bodyText,
    height: 1.5,
  );

  /// Paragraph / explanatory copy — 14 / 500, grey, lh 1.6.
  static const paragraph = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w400,
    color: AppColors.bodyText,
    height: 1.6,
  );

  // ─── buttons ─────────────────────────────────────────────────────────────

  /// Primary button — 15 / 700, bold like the reference CTA.
  static const buttonLabel = TextStyle(
    fontSize: 15,
    fontWeight: FontWeight.w600,
    color: Colors.white,
    letterSpacing: 0.1,
  );

  /// Ghost / secondary button — 13.5 / 700.
  static const buttonGhost = TextStyle(
    fontSize: 13.5,
    fontWeight: FontWeight.w700,
    color: AppColors.ink2,
  );

  // ─── chrome & micro ──────────────────────────────────────────────────────

  /// Small field label — 12 / 700.
  static const fieldLabelSm = TextStyle(
    fontSize: 12,
    fontWeight: FontWeight.w700,
    color: AppColors.bodyText,
  );

  /// Inline validation — 11.5 / 600, red.
  static const fieldError = TextStyle(
    fontSize: 11.5,
    fontWeight: FontWeight.w600,
    color: AppColors.redInk,
  );

  /// Pill label — 12 / 600.
  static const pillLabel = TextStyle(
    fontSize: 12,
    fontWeight: FontWeight.w600,
    color: AppColors.bodyText,
  );

  /// Fine print — 11.5 / 500, grey, lh 1.5.
  static const fine = TextStyle(
    fontSize: 11.5,
    fontWeight: FontWeight.w500,
    color: AppColors.bodyText,
    height: 1.5,
  );

  /// Caption / badge — 12.5 / 600, grey.
  static const caption = TextStyle(
    fontSize: 12.5,
    fontWeight: FontWeight.w600,
    color: AppColors.bodyText,
  );

  /// Status chip — 11.5 / 700, navy.
  static const chipLabel = TextStyle(
    fontSize: 11.5,
    fontWeight: FontWeight.w700,
    color: AppColors.navy,
  );

  /// Nav label inactive — 10.5 / 600.
  static const navLabel = TextStyle(
    fontSize: 10.5,
    fontWeight: FontWeight.w600,
    color: Color(0xFF8E99AB),
  );

  /// Nav label active — 10.5 / 800, accent blue.
  static const navLabelOn = TextStyle(
    fontSize: 10.5,
    fontWeight: FontWeight.w800,
    color: AppColors.blueAccent,
  );

  /// Eyebrow on gradient — 10.5 / 800, wide tracking.
  static const eyebrow = TextStyle(
    fontSize: 10.5,
    fontWeight: FontWeight.w800,
    letterSpacing: 1.5,
    color: AppColors.onGradientEyebrow,
  );

  /// Eyebrow on a light surface — 10.5 / 800, accent blue.
  static const eyebrowInk = TextStyle(
    fontSize: 10.5,
    fontWeight: FontWeight.w800,
    letterSpacing: 1.1,
    color: AppColors.blueAccent,
  );

  /// Tight eyebrow in sheet — 10 / 800.
  static const eyebrowTight = TextStyle(
    fontSize: 10,
    fontWeight: FontWeight.w800,
    letterSpacing: 1.2,
    color: AppColors.muted,
  );

  /// Tiny eyebrow in panel — 9.5 / 800.
  static const eyebrowTiny = TextStyle(
    fontSize: 9.5,
    fontWeight: FontWeight.w800,
    letterSpacing: 1.1,
    color: AppColors.muted,
  );

  /// Stats strip column label — 9.5 / 800.
  static const statLabel = TextStyle(
    fontSize: 9.5,
    fontWeight: FontWeight.w800,
    letterSpacing: 1.1,
    color: AppColors.muted,
  );

  /// Notification timestamp — 10.5 / 500, muted.
  static const timeStamp = TextStyle(
    fontSize: 10.5,
    fontWeight: FontWeight.w500,
    color: AppColors.muted,
  );

  /// Upload row status — 11.5 / 800, accent blue.
  static const uploadStatus = TextStyle(
    fontSize: 11.5,
    fontWeight: FontWeight.w800,
    color: AppColors.blueAccent,
  );

  /// Section header right-hand link — 12 / 800, accent blue.
  static final linkLabel = AppFonts.poppins(
    fontSize: 12,
    fontWeight: FontWeight.w800,
    color: AppColors.blueAccent,
  );

  // ─── builder ─────────────────────────────────────────────────────────────

  static TextStyle _poppins(
    double size,
    FontWeight weight,
    Color color, {
    double ls = 0,
    double? lh,
    bool figures = false,
  }) => AppFonts.poppins(
    fontSize: size,
    fontWeight: weight,
    color: color,
    letterSpacing: ls,
    height: lh,
    fontFeatures: figures ? AppText.tabular : null,
  );
}
