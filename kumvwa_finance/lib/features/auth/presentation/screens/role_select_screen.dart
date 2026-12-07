import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/illustration.dart';

/// Registration front door: one domed hero and two choices.
///
/// Deliberately built from the same parts as the splash and sign-in screens —
/// [AppGradients.dome] hero, gold eyebrow, [AppText.splashTitle] headline and
/// [AppCard] rows — so registration reads as the third screen of one product
/// rather than a page from an older version of it.
class RoleSelectScreen extends StatelessWidget {
  const RoleSelectScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.card,
      body: SafeArea(
        top: false,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _RoleHero(
                onBack: () =>
                    context.canPop() ? context.pop() : context.go('/splash'),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(
                  AppInsets.form,
                  26,
                  AppInsets.form,
                  24,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _RoleCard(
                      title: "I'm a borrower",
                      subtitle:
                          'Request loans, repay in chunks, grow your limit as you repay.',
                      asset: IllustrationAsset.roleBorrower,
                      tint: AppColors.blue50,
                      line: AppColors.blueLine,
                      onTap: () => context.go('/register/client/borrower'),
                    ),
                    const SizedBox(height: 12),
                    _RoleCard(
                      title: "I'm a lender",
                      subtitle:
                          'Register your institution, approve loans and manage repayments.',
                      asset: IllustrationAsset.roleLender,
                      tint: AppColors.green50,
                      line: AppColors.green50,
                      onTap: () => context.go('/register/lender'),
                    ),
                    const SizedBox(height: 18),
                    const Text(
                      'You can add the other role later from your profile.',
                      textAlign: TextAlign.center,
                      style: AppText.fine,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _RoleHero extends StatelessWidget {
  const _RoleHero({required this.onBack});

  final VoidCallback onBack;

  @override
  Widget build(BuildContext context) {
    final topPad = MediaQuery.paddingOf(context).top;
    return ClipRRect(
      borderRadius: const BorderRadius.only(
        bottomLeft: Radius.circular(32),
        bottomRight: Radius.circular(32),
      ),
      child: Container(
        width: double.infinity,
        decoration: const BoxDecoration(gradient: AppGradients.navy),
        padding: EdgeInsets.fromLTRB(10, topPad + 6, AppInsets.form, 28),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            IconButton(
              onPressed: onBack,
              tooltip: 'Back',
              icon: const Icon(
                Icons.arrow_back_ios_new_rounded,
                color: Colors.white,
                size: 20,
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(left: 8, right: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'GET STARTED',
                    style: AppText.eyebrow.copyWith(
                      color: AppColors.goldAccent,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Create your account.',
                    style: AppText.splashTitle.copyWith(color: Colors.white),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    "Choose how you'll use Kumvwa. You can always add a role "
                    'later.',
                    style: AppText.paragraph.copyWith(
                      color: AppColors.onGradientSub,
                      fontSize: 13.5,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _RoleCard extends StatelessWidget {
  const _RoleCard({
    required this.title,
    required this.subtitle,
    required this.asset,
    required this.tint,
    required this.line,
    required this.onTap,
  });

  final String title;
  final String subtitle;
  final IllustrationAsset asset;
  final Color tint;
  final Color line;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return AppCard(
      onTap: onTap,
      radius: AppRadii.chooser,
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              color: tint,
              borderRadius: BorderRadius.circular(AppRadii.tile),
              border: Border.all(color: line, width: 1.5),
            ),
            alignment: Alignment.center,
            child: Illustration(asset, width: 30, semanticLabel: ''),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: AppText.cardTitle),
                const SizedBox(height: 3),
                Text(subtitle, style: AppText.rowSub.copyWith(height: 1.45)),
              ],
            ),
          ),
          const SizedBox(width: 8),
          const Icon(
            Icons.arrow_forward_rounded,
            size: 18,
            color: AppColors.muted,
          ),
        ],
      ),
    );
  }
}
