/// ============================================================================
///  KUMVWA FINANCE · App splash — the Growth K, on white
/// ----------------------------------------------------------------------------
///  The brand mark (gold "Growth K": rising bars + trend arrow) is the hero,
///  rendered from the real asset so the launch screen is pixel-identical to the
///  brand — the bare gold mark on transparency, no plate or tile behind it, on
///  a white field. It eases up from a soft scale, a light sheen crosses it
///  once, the KUMVWA FINANCE lockup rises in under it and a thin gold loader
///  keeps the frame alive until [onFinish] hands over to the router.
///
///  TIMELINE (seconds)
///    0.00 - 0.55   mark fades and settles in (0.88 -> 1.0 scale)
///    0.55 - 1.15   one expanding gold ring behind the mark
///    0.85 - 1.55   single light sheen across the gold mark
///    0.95 - 1.80   KUMVWA letter by letter, then FINANCE, then the tagline
///    1.55 - 2.40   shimmering loader -> onFinish() fires at 2.40s
///
///  PERFORMANCE — this runs on the launch frame, so every cost is bounded:
///    * one AnimationController drives the whole sequence; the subtree is
///      built once per frame with only Transform/Opacity (no layout passes)
///    * the mark is a decoded, precached asset inside a RepaintBoundary
///    * the backdrop (white + halo) is painted once, never per frame
///    * the only per-frame painting is a handful of soft gold specks
///  No particle field, no per-frame gradients for the mark, no blur passes.
///
///  TUNING — every knob lives in [KumvwaSplashStyle].
///  ACCESSIBILITY — OS "remove animations" snaps straight to the finished
///  logo (80 ms). Tests / reduced-motion builds skip the widget entirely by
///  zeroing `splashHoldDurationProvider` (see `app.dart`).
///
///  No external packages: one file, one widget.
/// ============================================================================
library;

import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

// ---------------------------------------------------------------------------
// Motion timings (seconds into the sequence).
// ---------------------------------------------------------------------------
const double _kMarkInStart = 0.00;
const double _kMarkInEnd = 0.55;
const double _kRingStart = 0.55;
const double _kRingEnd = 1.15;
const double _kSheenStart = 0.85;
const double _kSheenEnd = 1.55;
const double _kTitleStart = 0.95;
const double _kTitleStagger = 0.045;
const double _kTitleDur = 0.32;
const double _kSubStart = 1.30;
const double _kSubEnd = 1.66;
const double _kTagStart = 1.46;
const double _kTagEnd = 1.86;
const double _kLoaderStart = 1.55;
const double _kLoaderEnd = 1.85;

/// Design tokens & tuning knobs.
class KumvwaSplashStyle {
  const KumvwaSplashStyle({
    this.background = const Color(0xFFFFFFFF),
    this.halo = const Color(0xFFFFF6E0),
    this.ink = const Color(0xFF0C1A38),
    this.gold = const Color(0xFFEFAF2E),
    this.goldDeep = const Color(0xFFC98A0B),
    this.goldLight = const Color(0xFFFFE7A3),
    this.muted = const Color(0xFF6B7280),
    this.versionColor = const Color(0x660C1A38),
    this.title = 'KUMVWA',
    this.subtitle = 'FINANCE',
    this.tagline = 'Licensed lenders · Bank-grade security',
    this.versionLabel = '',
    this.markAsset = 'assets/images/kumvwa_logo.png',
    this.markSize = 300,
    this.showWordmark = true,
    this.sparkCount = 22,
    this.seed = 20261203,
    this.totalSeconds = 2.4,
  });

  /// Surfaces: white splash with a warm halo behind the mark.
  final Color background;
  final Color halo;

  /// Brand palette.
  final Color ink;
  final Color gold;
  final Color goldDeep;
  final Color goldLight;
  final Color muted;

  /// Typography.
  final Color versionColor;
  final String title;
  final String subtitle;
  final String tagline;

  /// Empty by default: a version string on the splash goes stale, so it is opt-in.
  final String versionLabel;

  /// Geometry & motion.
  /// The transparent gold mark (no background plate). Decoded once and
  /// precached before the first frame.
  final String markAsset;
  final double markSize; // rendered mark size, in px

  /// Off when the asset already IS the lockup (the full KUMVWA FINANCE logo).
  /// Drawing the wordmark underneath it would print the name twice.
  final bool showWordmark;
  final int sparkCount; // soft gold specks around the mark (0 disables)
  final int seed; // fixed -> identical motion on every launch
  final double totalSeconds; // full sequence length; onFinish fires here
}

/// Splash widget: the Growth K settles in, the lockup rises, the app continues.
class KumvwaSplash extends StatefulWidget {
  const KumvwaSplash({
    super.key,
    this.onFinish,
    this.style = const KumvwaSplashStyle(),
  });

  /// Called once the full sequence has played
  /// (after [KumvwaSplashStyle.totalSeconds]). Exactly once.
  final VoidCallback? onFinish;

  final KumvwaSplashStyle style;

  @override
  State<KumvwaSplash> createState() => _KumvwaSplashState();
}

class _KumvwaSplashState extends State<KumvwaSplash>
    with TickerProviderStateMixin {
  late final AnimationController _master;
  late final AnimationController _shimmer;
  late final List<_Spark> _sparks;
  bool _fired = false;
  bool _a11yChecked = false;
  bool _precached = false;

  /// 80 ms snap for "remove animations": one hop to the finished logo.
  static const Duration _reducedMotion = Duration(milliseconds: 80);

  @override
  void initState() {
    super.initState();
    final style = widget.style;
    _master = AnimationController(
      vsync: this,
      duration: Duration(milliseconds: (style.totalSeconds * 1000).round()),
    );
    _shimmer = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1200),
    )..repeat();
    _sparks = _Spark.build(style.sparkCount, style.seed);
    _master.addStatusListener(_onSequenceStatus);
    _master.forward();
  }

  void _onSequenceStatus(AnimationStatus status) {
    if (status != AnimationStatus.completed || _fired) return;
    _fired = true;
    // Nothing is drawn after the hand-over, so stop the repeating shimmer
    // instead of burning frames behind the next screen.
    _shimmer.stop();
    widget.onFinish?.call();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();

    // Decode the mark before the first frame so the animation never stutters
    // on an image that is still being read from the bundle.
    if (!_precached) {
      _precached = true;
      precacheImage(AssetImage(widget.style.markAsset), context);
    }

    if (_a11yChecked) return;
    _a11yChecked = true;
    // Respect the OS "remove animations" setting: skip straight to the
    // finished logo instead of playing the intro.
    if (MediaQuery.disableAnimationsOf(context)) {
      _master
        ..stop()
        ..duration = _reducedMotion
        ..forward(from: 0);
    }
  }

  @override
  void dispose() {
    _master.dispose();
    _shimmer.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final style = widget.style;

    // Built once and reused every frame: the image element never re-lays out,
    // only its Transform/Opacity wrappers change. The asset is the bare gold
    // mark on transparency — no plate, no tile, no shadow behind it.
    final mark = Image.asset(
      style.markAsset,
      width: style.markSize,
      height: style.markSize,
      fit: BoxFit.contain,
      filterQuality: FilterQuality.high,
      gaplessPlayback: true,
      excludeFromSemantics: true,
    );

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.dark,
        statusBarBrightness: Brightness.light,
        systemNavigationBarColor: style.background,
        systemNavigationBarIconBrightness: Brightness.dark,
      ),
      // The splash is decorative artwork, not content: one label, nothing else
      // for a screen reader to wade through.
      child: Semantics(
        label: '${style.title} ${style.subtitle}',
        container: true,
        child: ExcludeSemantics(
          // Cap system text scaling so the lockup never breaks on huge fonts.
          child: MediaQuery.withClampedTextScaling(
            maxScaleFactor: 1.2,
            child: Scaffold(
              backgroundColor: style.background,
              body: LayoutBuilder(
                builder: (context, box) {
                  final size = box.biggest;
                  final center = Offset(size.width / 2, size.height * 0.42);
                  final half = style.markSize / 2;

                  return AnimatedBuilder(
                    animation: Listenable.merge([_master, _shimmer]),
                    builder: (context, _) {
                      final t = _master.value * style.totalSeconds;
                      final appear = _iv(
                        t,
                        _kMarkInStart,
                        _kMarkInEnd,
                        Curves.easeOutCubic,
                      );
                      // Feather-light float once the mark has landed.
                      final drift =
                          math.sin((t - _kMarkInEnd).clamp(0, 6) * 1.35) * 2.5;

                      return Stack(
                        children: [
                          // 1) White field + warm halo. Painted once.
                          Positioned.fill(
                            child: RepaintBoundary(
                              child: CustomPaint(
                                painter: _BackdropPainter(
                                  style: style,
                                  markCenter: center,
                                ),
                              ),
                            ),
                          ),

                          // 2) A few soft gold specks — the only per-frame paint.
                          if (style.sparkCount > 0)
                            Positioned.fill(
                              child: CustomPaint(
                                painter: _SparkPainter(
                                  t: t,
                                  sparks: _sparks,
                                  style: style,
                                  markCenter: center,
                                ),
                              ),
                            ),

                          // 3) One expanding hairline ring at the reveal.
                          Positioned.fill(
                            child: CustomPaint(
                              painter: _RingPainter(
                                t: t,
                                style: style,
                                markCenter: center,
                              ),
                            ),
                          ),

                          // 4) The mark itself, with a single sheen pass.
                          Positioned(
                            left: center.dx - half,
                            top: center.dy - half + drift,
                            width: style.markSize,
                            height: style.markSize,
                            child: RepaintBoundary(
                              child: Opacity(
                                opacity: appear,
                                child: Transform.scale(
                                  scale:
                                      0.88 +
                                      0.12 *
                                          _iv(
                                            t,
                                            _kMarkInStart,
                                            _kMarkInEnd,
                                            Curves.easeOutCubic,
                                          ),
                                  child: _Sheen(
                                    progress: _clamp01(
                                      (t - _kSheenStart) /
                                          (_kSheenEnd - _kSheenStart),
                                    ),
                                    child: mark,
                                  ),
                                ),
                              ),
                            ),
                          ),

                          // 5) Wordmark + tagline.
                          Positioned(
                            left: 24,
                            right: 24,
                            top: center.dy + half + 22,
                            child: _buildWordmark(style, t),
                          ),

                          // 6) Loader (+ optional version string).
                          Positioned(
                            left: 0,
                            right: 0,
                            bottom: style.versionLabel.isEmpty ? 76 : 88,
                            child: _buildLoader(style, t),
                          ),
                          if (style.versionLabel.isNotEmpty)
                            Positioned(
                              left: 0,
                              right: 0,
                              bottom: 58,
                              child: Opacity(
                                opacity: _iv(
                                  t,
                                  _kLoaderEnd,
                                  _kLoaderEnd + 0.3,
                                  Curves.easeOut,
                                ),
                                child: Text(
                                  style.versionLabel,
                                  textAlign: TextAlign.center,
                                  style: TextStyle(
                                    fontSize: 10,
                                    letterSpacing: 0.5,
                                    color: style.versionColor,
                                  ),
                                ),
                              ),
                            ),
                        ],
                      );
                    },
                  );
                },
              ),
            ),
          ),
        ),
      ),
    );
  }

  // -- Wordmark: KUMVWA letter by letter, then FINANCE, then the tagline. ----
  Widget _buildWordmark(KumvwaSplashStyle style, double t) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (style.showWordmark) ...[
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < style.title.length; i++) _letter(style, i, t),
            ],
          ),
          const SizedBox(height: 6),
          _rise(
            t,
            _kSubStart,
            _kSubEnd,
            12,
            Padding(
              padding: const EdgeInsets.only(left: 4),
              child: Text(
                style.subtitle,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 7,
                  color: style.goldDeep,
                ),
              ),
            ),
          ),
        ],
        const SizedBox(height: 14),
        _rise(
          t,
          _kTagStart,
          _kTagEnd,
          8,
          Text(
            style.tagline,
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w500,
              letterSpacing: 0.2,
              color: style.muted,
            ),
          ),
        ),
      ],
    );
  }

  Widget _letter(KumvwaSplashStyle style, int index, double t) {
    final start = _kTitleStart + index * _kTitleStagger;
    return _rise(
      t,
      start,
      start + _kTitleDur,
      12,
      Text(
        style.title[index],
        style: TextStyle(
          fontSize: 29,
          height: 1.06,
          fontWeight: FontWeight.w800,
          letterSpacing: 0.6,
          color: style.ink,
        ),
      ),
    );
  }

  Widget _rise(
    double t,
    double start,
    double end,
    double distance,
    Widget child,
  ) {
    final e = _iv(t, start, end, Curves.easeOutCubic);
    return Opacity(
      opacity: e,
      child: Transform.translate(
        offset: Offset(0, distance * (1 - e)),
        child: child,
      ),
    );
  }

  // -- Shimmering loader -----------------------------------------------------
  Widget _buildLoader(KumvwaSplashStyle style, double t) {
    final x = _shimmer.value; // 0..1, repeats every 1.2s
    return Opacity(
      opacity: _iv(t, _kLoaderStart, _kLoaderEnd, Curves.easeOut),
      child: Center(
        child: SizedBox(
          width: 132,
          height: 3,
          child: Stack(
            children: [
              Positioned.fill(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: style.ink.withValues(alpha: 0.08),
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              Align(
                alignment: Alignment(-1 + 2 * x, 0),
                child: Container(
                  width: 56,
                  height: 3,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(2),
                    gradient: LinearGradient(
                      colors: [
                        style.gold.withValues(alpha: 0),
                        style.gold,
                        style.goldLight.withValues(alpha: 0),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Single sheen pass over the mark: a soft white band that slides across the
// gold, masked to the mark's own alpha (BlendMode.srcATop), so the asset keeps
// its exact shape and colour.
// ---------------------------------------------------------------------------
class _Sheen extends StatelessWidget {
  const _Sheen({required this.progress, required this.child});

  final double progress; // 0..1, 0 or 1 -> no sheen at all
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (progress <= 0 || progress >= 1) return child;
    final bell = math.sin(progress * math.pi);
    return ShaderMask(
      blendMode: BlendMode.srcATop,
      shaderCallback: (rect) => LinearGradient(
        begin: Alignment.centerLeft,
        end: Alignment.centerRight,
        colors: [
          Colors.white.withValues(alpha: 0),
          Colors.white.withValues(alpha: 0.45 * bell),
          Colors.white.withValues(alpha: 0),
        ],
        stops: const [0.34, 0.50, 0.66],
        transform: _SlideTransform(-1.2 + 2.4 * progress),
      ).createShader(rect),
      child: child,
    );
  }
}

class _SlideTransform extends GradientTransform {
  const _SlideTransform(this.slide);

  final double slide;

  @override
  Matrix4 transform(Rect bounds, {TextDirection? textDirection}) =>
      Matrix4.translationValues(bounds.width * slide, 0, 0);
}

// ---------------------------------------------------------------------------
// Deterministic RNG (mulberry32) — same seed, same motion, every launch.
// ---------------------------------------------------------------------------
class _Rand32 {
  _Rand32(int seed) : _a = seed & 0xFFFFFFFF;

  int _a;

  int _imul(int a, int b) => (a * b) & 0xFFFFFFFF;

  double next() {
    _a = (_a + 0x6D2B79F5) & 0xFFFFFFFF;
    int t = _imul(_a ^ (_a >>> 15), 1 | _a);
    t = ((t + _imul(t ^ (t >>> 7), 61 | t)) & 0xFFFFFFFF) ^ t;
    return ((t ^ (t >>> 14)) & 0xFFFFFFFF) / 4294967296;
  }
}

// ---------------------------------------------------------------------------
// One drifting speck: polar position around the mark, rises and fades.
// ---------------------------------------------------------------------------
class _Spark {
  const _Spark({
    required this.angle,
    required this.radius,
    required this.rise,
    required this.size,
    required this.speed,
    required this.phase,
  });

  final double angle; // direction from the mark centre
  final double radius; // starting distance, in mark-heights
  final double rise; // travel distance, in px
  final double size; // dot radius, in px
  final double speed; // loop speed
  final double phase; // 0..1 start offset

  static List<_Spark> build(int count, int seed) {
    if (count <= 0) return const [];
    final rnd = _Rand32(seed);
    return List<_Spark>.generate(
      count,
      (_) => _Spark(
        angle: rnd.next() * math.pi * 2,
        radius: 0.75 + rnd.next() * 0.85,
        rise: 26 + rnd.next() * 34,
        size: 1.1 + rnd.next() * 1.5,
        speed: 0.22 + rnd.next() * 0.18,
        phase: rnd.next(),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Backdrop: flat white + a warm radial halo. Static, painted once.
// ---------------------------------------------------------------------------
class _BackdropPainter extends CustomPainter {
  _BackdropPainter({required this.style, required this.markCenter});

  final KumvwaSplashStyle style;
  final Offset markCenter;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(Offset.zero & size, Paint()..color = style.background);
    final r = math.max(size.width, size.height) * 0.62;
    // Three stops, not two: a linear falloff leaves a visible disc edge on a
    // white field, whereas this settles into the background invisibly.
    canvas.drawRect(
      Offset.zero & size,
      Paint()
        ..shader = RadialGradient(
          colors: [
            style.halo,
            style.halo.withValues(alpha: 0.55),
            style.background,
          ],
          stops: const [0, 0.45, 1],
        ).createShader(Rect.fromCircle(center: markCenter, radius: r)),
    );
  }

  @override
  bool shouldRepaint(covariant _BackdropPainter old) =>
      old.style != style || old.markCenter != markCenter;
}

// ---------------------------------------------------------------------------
// Gold specks drifting up around the mark. Cheap: small circles, one Paint.
// ---------------------------------------------------------------------------
class _SparkPainter extends CustomPainter {
  _SparkPainter({
    required this.t,
    required this.sparks,
    required this.style,
    required this.markCenter,
  });

  final double t;
  final List<_Spark> sparks;
  final KumvwaSplashStyle style;
  final Offset markCenter;

  @override
  void paint(Canvas canvas, Size size) {
    // Fade the whole field in and out so nothing pops at the edges.
    final envelope =
        _iv(t, 0.15, 0.7, Curves.easeOut) *
        (1 - _iv(t, 2.0, 2.4, Curves.easeIn));
    if (envelope <= 0.01) return;

    final paint = Paint(); // reused for every speck
    final spread = style.markSize * 1.15;
    for (final s in sparks) {
      final loop = (s.phase + t * s.speed) % 1.0;
      final p = Offset(
        markCenter.dx + math.cos(s.angle) * s.radius * spread,
        markCenter.dy +
            math.sin(s.angle) * s.radius * spread * 0.72 -
            loop * s.rise,
      );
      // Twinkle: strongest mid-loop, gone at both ends.
      final a = math.sin(loop * math.pi);
      if (a <= 0.02) continue;
      paint.color = style.gold.withValues(alpha: 0.30 * a * envelope);
      canvas.drawCircle(p, s.size * (0.7 + 0.3 * a), paint);
    }
  }

  @override
  bool shouldRepaint(covariant _SparkPainter old) =>
      old.t != t ||
      old.sparks != sparks ||
      old.markCenter != markCenter ||
      old.style != style;
}

// ---------------------------------------------------------------------------
// One hairline ring expanding out from the mark at the reveal.
// ---------------------------------------------------------------------------
class _RingPainter extends CustomPainter {
  _RingPainter({
    required this.t,
    required this.style,
    required this.markCenter,
  });

  final double t;
  final KumvwaSplashStyle style;
  final Offset markCenter;

  @override
  void paint(Canvas canvas, Size size) {
    final p = _clamp01((t - _kRingStart) / (_kRingEnd - _kRingStart));
    if (p <= 0 || p >= 1) return;
    final e = Curves.easeOutCubic.transform(p);
    canvas.drawCircle(
      markCenter,
      style.markSize * (0.5 + 0.75 * e),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.2
        ..color = style.gold.withValues(alpha: (1 - p) * 0.30),
    );
  }

  @override
  bool shouldRepaint(covariant _RingPainter old) =>
      old.t != t || old.markCenter != markCenter || old.style != style;
}

// ---------------------------------------------------------------------------
// Small helpers.
// ---------------------------------------------------------------------------
double _clamp01(double x) => x < 0 ? 0 : (x > 1 ? 1 : x);

double _iv(double t, double start, double end, Curve curve) => t <= start
    ? 0
    : (t >= end ? 1 : curve.transform(_clamp01((t - start) / (end - start))));
