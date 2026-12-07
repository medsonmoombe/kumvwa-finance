import 'package:flutter/widgets.dart';

/// Decode width, in physical pixels, for an image shown at [logicalWidth].
///
/// Flutter decodes a network image at its source resolution unless told
/// otherwise: a 1024px lender logo costs roughly 4 MB of bitmap to fill a 36px
/// circle, and a list of a hundred of them costs a hundred times that. Passing
/// this as `cacheWidth` keeps decoded memory proportional to what is on screen.
///
/// The image cache is keyed by (url, decode size), so one size per call site
/// keeps a single entry shared by every row that shows the same avatar.
int decodeWidthFor(BuildContext context, double logicalWidth) {
  final ratio = MediaQuery.devicePixelRatioOf(context);
  return (logicalWidth * ratio).round();
}
