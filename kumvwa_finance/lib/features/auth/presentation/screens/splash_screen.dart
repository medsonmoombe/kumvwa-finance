import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/widgets/app_button.dart';

const _navy = Color(0xFF0A1C3A);
const _navyDeep = Color(0xFF06122A);

/// One story card: full-width artwork plus the words that explain it.
class _Slide {
  const _Slide({required this.image, required this.title, required this.body});
  final String image;
  final String title;
  final String body;
}

const List<_Slide> _slides = [
  _Slide(
    image: 'assets/images/slide-1-borrow-with-confidence.png',
    title: 'Borrow with confidence.',
    body:
        'Apply in minutes, see every fee before you accept, and repay from the '
        'number registered on your account.',
  ),
  _Slide(
    image: 'assets/images/slide-2-apply-in-minutes.png',
    title: 'A decision, not a queue.',
    body:
        'Tell your lender what you need and track the application in the app, '
        'no paperwork, no waiting room.',
  ),
  _Slide(
    image: 'assets/images/slide-3-no-hidden-fees.png',
    title: 'No hidden fees.',
    body:
        'Every processing fee is shown before you sign. What you see is what '
        'you repay, nothing is added quietly later.',
  ),
  _Slide(
    image: 'assets/images/slide-4-repay-mobile-money.png',
    title: 'Repay from your phone.',
    body:
        'The mobile money number you registered pays and receives. No bank '
        'queue, and money never goes to a number that is not yours.',
  ),
  _Slide(
    image: 'assets/images/slide-5-get-started.png',
    title: 'Get started today.',
    body:
        'Borrow from trusted Zambian lenders, or run your whole book with an '
        'audit trail behind every kwacha.',
  ),
];

/// The first screen a signed-out visitor sees.
///
/// Brand at the top, one story per swipe, actions pinned to the bottom.
///
/// The photograph takes whatever height is LEFT after the words and buttons,
/// rather than a fixed fraction of the screen. On a tall phone that is a
/// generous hero; on a small one it becomes a 16:9 band. A fixed fraction put
/// the headline across the speaker's face on a 568pt-tall screen.
class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});

  static const Key logoKey = Key('splash-lockup');

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> {
  final PageController _controller = PageController();
  Timer? _autoAdvance;
  int _page = 0;
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;

    // Decode the slides up front so the first swipe never shows a blank frame.
    for (final s in _slides) {
      precacheImage(AssetImage(s.image), context);
    }

    // Auto-advance is decoration. Anyone who asked the OS to remove animations
    // keeps the carousel still and swipes it themselves.
    if (!MediaQuery.disableAnimationsOf(context)) {
      _autoAdvance = Timer.periodic(const Duration(seconds: 6), (_) {
        if (!mounted || !_controller.hasClients) return;
        _controller.animateToPage(
          (_page + 1) % _slides.length,
          duration: const Duration(milliseconds: 560),
          curve: Curves.easeOutCubic,
        );
      });
    }
  }

  @override
  void dispose() {
    _autoAdvance?.cancel();
    _controller.dispose();
    super.dispose();
  }

  void _go(int page) {
    // A deliberate tap must not be undone by the timer a second later.
    _autoAdvance?.cancel();
    _controller.animateToPage(
      page,
      duration: const Duration(milliseconds: 420),
      curve: Curves.easeOutCubic,
    );
  }

  @override
  Widget build(BuildContext context) {
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: const SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.light,
        statusBarBrightness: Brightness.dark,
        systemNavigationBarColor: _navyDeep,
        systemNavigationBarIconBrightness: Brightness.light,
      ),
      child: Scaffold(
        backgroundColor: _navy,
        body: Container(
          decoration: const BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [_navy, _navyDeep],
            ),
          ),
          child: SafeArea(
            child: Column(
              children: [
                const _BrandLockup(),
                Expanded(
                  child: PageView.builder(
                    controller: _controller,
                    itemCount: _slides.length,
                    onPageChanged: (i) => setState(() => _page = i),
                    itemBuilder: (context, i) => _SlideArt(slide: _slides[i]),
                  ),
                ),
                const SizedBox(height: 14),
                _Dots(count: _slides.length, index: _page, onTap: _go),
                const SizedBox(height: 14),
                // Copy is pinned, not part of the scroll: dots, headline and
                // body read as one block above the buttons while only the
                // photograph moves.
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 28),
                  child: AnimatedSwitcher(
                    duration: const Duration(milliseconds: 260),
                    child: _Copy(key: ValueKey(_page), slide: _slides[_page]),
                  ),
                ),
                const SizedBox(height: 18),
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 0, 24, 14),
                  child: Column(
                    children: [
                      AppButton(
                        label: 'Get Started',
                        onPressed: () => context.go('/register/client'),
                        icon: Icons.arrow_forward_rounded,
                        // Gold on navy: the blue CTA is ~3:1 here.
                        tone: AppButtonTone.gold,
                      ),
                      const SizedBox(height: 10),
                      AppButton(
                        label: 'Sign in',
                        onPressed: () => context.go('/login'),
                        tone: AppButtonTone.outline,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Artwork plus the scrim that melts it into the field below.
class _SlideArt extends StatelessWidget {
  const _SlideArt({required this.slide});
  final _Slide slide;

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(22),
          child: Image.asset(
            slide.image,
            fit: BoxFit.cover,
            // Faces sit in the upper half of every shot, so crop from the top.
            alignment: Alignment.topCenter,
            filterQuality: FilterQuality.medium,
            errorBuilder: (_, _, _) =>
                const ColoredBox(color: Color(0xFF13294F)),
          ),
        ),
        // The bottom of the photo settles into the field the dots sit on, so
        // the card never ends on a hard bright edge.
        Positioned(
          left: 0,
          right: 0,
          bottom: 0,
          height: 96,
          child: IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: const BorderRadius.vertical(
                  bottom: Radius.circular(22),
                ),
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [
                    _navy.withValues(alpha: 0),
                    _navy.withValues(alpha: 0.85),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// The slide's words. Cross-fades when the slide changes so the block does not
/// jump in height mid-swipe.
class _Copy extends StatelessWidget {
  const _Copy({super.key, required this.slide});
  final _Slide slide;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          slide.title,
          textAlign: TextAlign.center,
          style: AppText.splashTitle.copyWith(
            color: Colors.white,
            fontSize: 24,
            height: 1.2,
          ),
        ),
        const SizedBox(height: 10),
        Text(
          slide.body,
          textAlign: TextAlign.center,
          style: AppText.paragraph.copyWith(
            color: Colors.white.withValues(alpha: 0.76),
            height: 1.5,
            fontSize: 12.5,
          ),
        ),
      ],
    );
  }
}

class _BrandLockup extends StatelessWidget {
  const _BrandLockup();

  @override
  Widget build(BuildContext context) {
    return Padding(
      key: SplashScreen.logoKey,
      padding: const EdgeInsets.fromLTRB(24, 10, 24, 8),
      child: Image.asset(
        'assets/images/kumvwa_logo.png',
        height: 58,
        fit: BoxFit.contain,
        filterQuality: FilterQuality.high,
      ),
    );
  }
}

/// Progress dots. The active one stretches into a pill, which reads as motion
/// even when the photograph behind it is still.
class _Dots extends StatelessWidget {
  const _Dots({required this.count, required this.index, required this.onTap});
  final int count;
  final int index;
  final ValueChanged<int> onTap;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        for (var i = 0; i < count; i++)
          GestureDetector(
            onTap: () => onTap(i),
            behavior: HitTestBehavior.opaque,
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 240),
              margin: const EdgeInsets.symmetric(horizontal: 3),
              width: i == index ? 24 : 7,
              height: 7,
              decoration: BoxDecoration(
                color: i == index
                    ? AppColors.goldAccent
                    : Colors.white.withValues(alpha: 0.35),
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          ),
      ],
    );
  }
}
