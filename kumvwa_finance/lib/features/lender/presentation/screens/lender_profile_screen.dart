import 'package:flutter/material.dart';
import 'package:kumvwa_finance/core/widgets/image_decode.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/theme/app_effects.dart';
import 'package:kumvwa_finance/core/theme/app_text.dart';
import 'package:kumvwa_finance/core/widgets/app_badge.dart';
import 'package:kumvwa_finance/core/widgets/app_card.dart';
import 'package:kumvwa_finance/core/widgets/app_refresh.dart';
import 'package:kumvwa_finance/core/widgets/danger_action_tile.dart';
import 'package:kumvwa_finance/core/widgets/icon_tile.dart';
import 'package:kumvwa_finance/core/widgets/profile_image_picker.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';
import 'package:kumvwa_finance/features/lender/presentation/widgets/lender_page_header.dart';

class LenderProfileScreen extends ConsumerStatefulWidget {
  const LenderProfileScreen({super.key});

  @override
  ConsumerState<LenderProfileScreen> createState() =>
      _LenderProfileScreenState();
}

class _LenderProfileScreenState extends ConsumerState<LenderProfileScreen> {
  String? _tenantStatus;
  String? _businessDescription;
  String? _logoUrl;

  @override
  void initState() {
    super.initState();
    _loadStatus();
  }

  Future<void> _loadStatus() async {
    try {
      final api = ref.read(apiClientProvider);
      final response = await api.getA('/tenants/me');
      final branding = await api.getA('/tenants/me/branding');
      if (mounted) {
        final tenant = response.data as Map<String, dynamic>;
        setState(() {
          _tenantStatus = tenant['status'] as String?;
          _businessDescription = tenant['businessDescription'] as String?;
          _logoUrl =
              (branding.data as Map<String, dynamic>)['logoUrl'] as String?;
        });
      }
    } catch (_) {
      // The session remains usable offline; status is simply omitted until the next refresh.
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(authControllerProvider).session;
    final name = session?.displayName ?? 'Organisation';
    final phone = session?.phone ?? '';

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AppRefresh(
        onRefresh: _loadStatus,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          children: [
            LenderPageHeader(
              eyebrow: 'Lender workspace',
              title: 'Profile',
              subtitle: 'Manage your organisation details and account settings',
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(
                AppInsets.page,
                18,
                AppInsets.page,
                AppInsets.aboveNav,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  AppCard(
                    padding: const EdgeInsets.all(16),
                    borderColor: AppColors.goldAccent.withValues(alpha: 0.45),
                    child: Row(
                      children: [
                        Container(
                          width: 52,
                          height: 52,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            gradient: AppGradients.brand,
                            borderRadius: BorderRadius.circular(
                              AppRadii.chooser,
                            ),
                          ),
                          child: _logoUrl == null
                              ? Text(
                                  name.isNotEmpty ? name[0].toUpperCase() : 'O',
                                  style: AppText.sheetTitle.copyWith(
                                    color: Colors.white,
                                  ),
                                )
                              : ClipRRect(
                                  borderRadius: BorderRadius.circular(
                                    AppRadii.chooser,
                                  ),
                                  child: Image.network(
                                    _logoUrl!,
                                    width: 52,
                                    height: 52,
                                    cacheWidth: decodeWidthFor(context, 52),
                                    fit: BoxFit.cover,
                                  ),
                                ),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(name, style: AppText.cardTitle),
                              const SizedBox(height: 3),
                              Text(phone, style: AppText.rowSub),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        _VerificationBadge(status: _tenantStatus),
                      ],
                    ),
                  ),
                  const SizedBox(height: 18),
                  const SectionHeader(title: 'Account'),
                  _InfoCard(
                    rows: [
                      _InfoRow(
                        icon: Icons.phone_rounded,
                        label: 'Phone',
                        value: phone,
                      ),
                      _InfoRow(
                        icon: Icons.business_rounded,
                        label: 'Role',
                        value: 'Lender',
                        showDivider:
                            _businessDescription?.trim().isNotEmpty == true,
                      ),
                      if (_businessDescription?.trim().isNotEmpty == true)
                        _InfoRow(
                          icon: Icons.description_outlined,
                          label: 'Business description',
                          value: _businessDescription!,
                          showDivider: false,
                          multiline: true,
                        ),
                    ],
                  ),
                  const SizedBox(height: 18),
                  const SectionHeader(title: 'Personal profile'),
                  AppCard(
                    padding: const EdgeInsets.all(14),
                    child: Row(
                      children: [
                        ProfileImagePicker(
                          name: name,
                          imageUrl: session?.profileImageUrl,
                          uploadBasePath: '/files',
                          size: 54,
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            'Tap your photo to update your personal profile '
                            'image.',
                            style: AppText.paragraph,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 18),
                  const NoticeBanner(
                    tone: TileTone.amber,
                    icon: Icons.open_in_browser_rounded,
                    title: 'Manage in console',
                    message:
                        'Branding, staff access, loan products and full '
                        'settings live in the Kumvwa web console.',
                  ),
                  const SizedBox(height: 18),
                  const SectionHeader(title: 'Legal'),
                  _InfoCard(
                    rows: [
                      _InfoRow(
                        icon: Icons.description_outlined,
                        label: 'Terms of Service',
                        onTap: () => context.push('/legal/terms'),
                      ),
                      _InfoRow(
                        icon: Icons.privacy_tip_outlined,
                        label: 'Privacy Policy',
                        onTap: () => context.push('/legal/privacy'),
                        showDivider: false,
                      ),
                    ],
                  ),
                  const SizedBox(height: 24),
                  // Same component the borrower profile uses, so signing out
                  // looks and behaves identically on both sides. The previous
                  // ghost button had no confirmation step at all. Navigation is
                  // left to the router, which redirects on the auth change.
                  DangerActionTile(
                    label: 'Sign out',
                    description:
                        'Staff and lending tools are managed in Kumvwa Console.',
                    onConfirm: () async {
                      await ref.read(authControllerProvider.notifier).logout();
                    },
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

class _VerificationBadge extends StatelessWidget {
  const _VerificationBadge({this.status});
  final String? status;

  @override
  Widget build(BuildContext context) {
    final active = status == 'active';
    final rejected = status == 'rejected' || status == 'suspended';
    final (String label, BadgeVariant variant) = active
        ? ('Active', BadgeVariant.green)
        : rejected
        ? (status == 'suspended' ? 'Suspended' : 'Rejected', BadgeVariant.red)
        : ('Pending', BadgeVariant.amber);

    return AppBadge(label, variant: variant);
  }
}

class _InfoCard extends StatelessWidget {
  const _InfoCard({required this.rows});

  final List<Widget> rows;

  @override
  Widget build(BuildContext context) {
    return AppCard(
      padding: EdgeInsets.zero,
      child: Column(children: rows),
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({
    required this.icon,
    required this.label,
    this.value,
    this.onTap,
    this.showDivider = true,
    this.multiline = false,
  });

  final IconData icon;
  final String label;

  /// Trailing text. Omit it on a navigable row — [onTap] rows show a chevron
  /// instead, the way every other push affordance in the app reads.
  final String? value;

  /// Makes the whole row tappable (e.g. pushing a legal document).
  final VoidCallback? onTap;
  final bool showDivider;
  final bool multiline;

  @override
  Widget build(BuildContext context) {
    final content = multiline
        ? Padding(
            padding: const EdgeInsets.fromLTRB(14, 11, 14, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(icon, size: 16, color: AppColors.muted),
                    const SizedBox(width: 10),
                    Flexible(
                      child: Text(
                        label,
                        style: AppText.rowSub,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 7),
                Padding(
                  padding: const EdgeInsets.only(left: 26),
                  child: Text(
                    value ?? '',
                    style: AppText.paragraph.copyWith(color: AppColors.ink),
                  ),
                ),
              ],
            ),
          )
        : Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Row(
              children: [
                Icon(icon, size: 16, color: AppColors.muted),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    label,
                    style: AppText.rowSub,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (value != null) ...[
                  const SizedBox(width: 10),
                  Flexible(
                    child: Text(
                      value!,
                      textAlign: TextAlign.right,
                      style: AppText.rowTitle,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ] else if (onTap != null)
                  const Icon(
                    Icons.chevron_right_rounded,
                    size: 18,
                    color: AppColors.muted,
                  ),
              ],
            ),
          );

    return Column(
      children: [
        if (onTap != null)
          Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: onTap,
              borderRadius: showDivider
                  ? BorderRadius.zero
                  : const BorderRadius.vertical(
                      bottom: Radius.circular(AppRadii.card),
                    ),
              child: content,
            ),
          )
        else
          content,
        if (showDivider)
          const Divider(height: 1, indent: 14, color: AppColors.line2),
      ],
    );
  }
}
