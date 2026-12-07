import 'package:flutter/material.dart';

/// Poppins, shipped inside the app.
///
/// The app used `google_fonts`, which downloads the family from the network the
/// first time a style is built. On a fresh install that meant a startup fetch,
/// a layout shift when the font landed, and Roboto-looking screens offline. The
/// TTFs are bundled in `assets/fonts/` and declared in pubspec, so the first
/// frame is already the branded typeface and every later launch is identical.
///
/// The API mirrors the `GoogleFonts.poppins(...)` calls it replaced so call
/// sites read the same.
class AppFonts {
  AppFonts._();

  static const family = 'Poppins';

  /// A Poppins style. [textStyle] is treated as the base and the named
  /// properties override it, exactly as `GoogleFonts.poppins` did.
  static TextStyle poppins({
    TextStyle? textStyle,
    Color? color,
    Color? backgroundColor,
    double? fontSize,
    FontWeight? fontWeight,
    FontStyle? fontStyle,
    double? letterSpacing,
    double? wordSpacing,
    TextBaseline? textBaseline,
    double? height,
    Locale? locale,
    Paint? foreground,
    Paint? background,
    List<Shadow>? shadows,
    List<FontFeature>? fontFeatures,
    List<FontVariation>? fontVariations,
    TextDecoration? decoration,
    Color? decorationColor,
    TextDecorationStyle? decorationStyle,
    double? decorationThickness,
    String? debugLabel,
  }) {
    return (textStyle ?? const TextStyle()).copyWith(
      color: color,
      backgroundColor: backgroundColor,
      fontSize: fontSize,
      fontWeight: fontWeight,
      fontStyle: fontStyle,
      letterSpacing: letterSpacing,
      wordSpacing: wordSpacing,
      textBaseline: textBaseline,
      height: height,
      locale: locale,
      foreground: foreground,
      background: background,
      shadows: shadows,
      fontFeatures: fontFeatures,
      fontVariations: fontVariations,
      decoration: decoration,
      decorationColor: decorationColor,
      decorationStyle: decorationStyle,
      decorationThickness: decorationThickness,
      debugLabel: debugLabel,
      fontFamily: family,
    );
  }

  /// The whole app text theme in Poppins.
  static TextTheme textTheme(TextTheme base) => base.apply(fontFamily: family);
}
