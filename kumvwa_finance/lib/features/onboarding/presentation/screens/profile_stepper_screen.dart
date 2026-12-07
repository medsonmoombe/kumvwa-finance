import 'package:dio/dio.dart';
import 'package:image_picker/image_picker.dart';
import 'package:kumvwa_finance/core/widgets/app_sheet.dart';
import 'package:kumvwa_finance/core/widgets/image_decode.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:kumvwa_finance/core/theme/app_fonts.dart';
import 'package:flutter_svg/flutter_svg.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/core/widgets/app_stepper.dart';
import 'package:kumvwa_finance/core/widgets/client_dome_header.dart';
import 'package:kumvwa_finance/core/widgets/app_text_field.dart';
import 'package:kumvwa_finance/features/clients/data/clients_repository.dart';

/// The details a lender still needs, collected as a short wizard.
///
/// [requiredFields] limits the wizard to the lender's own missing list, so a
/// borrower is only asked for what actually blocks their application to that
/// lender. Null (the default, and the post-login gate) keeps the full profile.
class ProfileStepperScreen extends ConsumerStatefulWidget {
  const ProfileStepperScreen({super.key, this.requiredFields});

  final Set<String>? requiredFields;

  @override
  ConsumerState<ProfileStepperScreen> createState() =>
      _ProfileStepperScreenState();
}

enum _Step { details, nrcPhotos, kin }

/// Where an NRC face comes from: a capture now, or a photo on the device.
enum _NrcSource { camera, files }

class _ProfileStepperScreenState extends ConsumerState<ProfileStepperScreen> {
  final _formKey = GlobalKey<FormState>();
  final _emailCtrl = TextEditingController();
  final _otherEmploymentCtrl = TextEditingController();
  final _kinNameCtrl = TextEditingController();
  final _kinPhoneCtrl = TextEditingController();
  final _kin2NameCtrl = TextEditingController();
  final _kin2PhoneCtrl = TextEditingController();

  String? _employment;
  String? _sector;
  String? _education;
  String? _income;
  String? _nrcPhotoFileId;
  String? _nrcPhotoName;
  String? _nrcBackFileId;
  String? _nrcBackName;

  /// The bytes just picked or captured. The profile only links an uploaded
  /// photo once Save runs, so this local copy is what the tile shows in the
  /// meantime instead of falling back to the placeholder artwork.
  Uint8List? _nrcPhotoBytes;
  Uint8List? _nrcBackBytes;

  /// Which side is uploading, so only that tile shows a spinner. Uploading the
  /// front must not make the back look busy too.
  String? _uploadingSide;
  late final List<_Step> _steps;
  var _step = 0;
  var _submitting = false;
  String? _error;
  var _seeded = false;

  static const employments = {
    'formal_employment': 'Formal employment',
    'self_employed': 'Self-employed',
    'farming': 'Farming',
    'informal': 'Informal work',
    'other': 'Other',
  };

  static const sectors = [
    'Government / Public sector',
    'Education',
    'Healthcare',
    'Finance / Banking',
    'Mining',
    'Agriculture',
    'Retail / Trade',
    'Construction',
    'Transport / Logistics',
    'NGO / Non-profit',
    'Other',
  ];

  static const educationLevels = {
    'none': 'No formal education',
    'primary': 'Primary school',
    'junior_secondary': 'Junior secondary (Grade 9)',
    'senior_secondary': 'Senior secondary (Grade 12)',
    'certificate': 'Certificate',
    'diploma': 'Diploma',
    'degree': 'University degree',
    'postgraduate': 'Postgraduate',
  };

  static const incomes = {
    'b0_1000': 'K0 to K1,000',
    'b1001_3000': 'K1,001 to K3,000',
    'b3001_6000': 'K3,001 to K6,000',
    'b6000_plus': 'K6,000 and above',
  };

  /// True when this run should ask for [field]. A null list means "everything",
  /// which is how the post-login gate opens the wizard.
  bool _needs(String field) =>
      widget.requiredFields == null || widget.requiredFields!.contains(field);

  bool get _needsDetails =>
      _needs('email') ||
      _needs('employment') ||
      _needs('education') ||
      _needs('income');

  @override
  void initState() {
    super.initState();
    final steps = <_Step>[];
    if (_needsDetails) steps.add(_Step.details);
    if (_needs('nrc_photo')) steps.add(_Step.nrcPhotos);
    if (_needs('next_of_kin')) steps.add(_Step.kin);
    // A lender can require only identity fields, which this wizard does not
    // own; keep one harmless step so the page is never an empty shell.
    if (steps.isEmpty) steps.add(_Step.details);
    _steps = steps;
  }

  @override
  void dispose() {
    _emailCtrl.dispose();
    _otherEmploymentCtrl.dispose();
    _kinNameCtrl.dispose();
    _kinPhoneCtrl.dispose();
    _kin2NameCtrl.dispose();
    _kin2PhoneCtrl.dispose();
    super.dispose();
  }

  /// Seed all fields from existing profile on first load.
  void _seedFromProfile() {
    if (_seeded) return;
    final p = ref.read(clientMeProvider).valueOrNull;
    if (p == null) return;
    _seeded = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      setState(() {
        if (p.email != null && p.email!.isNotEmpty) {
          _emailCtrl.text = p.email!;
        }
        if (p.employmentStatus != null) _employment = p.employmentStatus;
        if (p.educationLevel != null) _education = p.educationLevel;
        if (p.incomeBand != null) _income = p.incomeBand;
        if (p.incomeSource != null) {
          if (p.employmentStatus == 'formal_employment') {
            _sector = p.incomeSource;
          } else if (p.employmentStatus == 'other') {
            _otherEmploymentCtrl.text = p.incomeSource!;
          }
        }
        if (p.kinName != null) _kinNameCtrl.text = p.kinName!;
        if (p.kinPhone != null) _kinPhoneCtrl.text = p.kinPhone!;
        if (p.kin2Name != null) _kin2NameCtrl.text = p.kin2Name!;
        if (p.kin2Phone != null) _kin2PhoneCtrl.text = p.kin2Phone!;
        // A side already on file must read as done, not as a fresh upload.
        if (p.nrcPhotoFileId != null) _nrcPhotoFileId = p.nrcPhotoFileId;
        if (p.nrcBackPhotoFileId != null) _nrcBackFileId = p.nrcBackPhotoFileId;
      });
    });
  }

  /// Asks whether this side comes from the camera or a photo the borrower
  /// already has. Picking only ever opened the file browser, so a borrower on
  /// a phone had no way to capture the card in front of them.
  Future<void> _chooseNrcSource({required bool isBack}) async {
    if (_uploadingSide != null) return;
    final hasPhoto = isBack ? _nrcBackFileId != null : _nrcPhotoFileId != null;
    // image_picker implements the camera on mobile only.
    final canCapture =
        defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS;

    final source = await showAppSheet<_NrcSource>(
      context: context,
      title: isBack ? 'NRC back photo' : 'NRC front photo',
      subtitle: hasPhoto
          ? 'Replace the photo you added.'
          : 'Clear, flat photos work best. JPEG or PNG only.',
      builder: (sheetContext) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (canCapture) ...[
            _sourceOption(
              icon: Icons.photo_camera_outlined,
              label: 'Take photo',
              subtitle: 'Capture the card with your camera',
              onTap: () => Navigator.of(sheetContext).pop(_NrcSource.camera),
            ),
            const SizedBox(height: 10),
          ],
          _sourceOption(
            icon: Icons.upload_file_outlined,
            label: 'Upload',
            subtitle: 'Choose a JPEG or PNG you already have',
            onTap: () => Navigator.of(sheetContext).pop(_NrcSource.files),
          ),
        ],
      ),
    );
    if (source == null || !mounted) return;
    await _pickAndUploadNrc(isBack: isBack, source: source);
  }

  Widget _sourceOption({
    required IconData icon,
    required String label,
    required String subtitle,
    required VoidCallback onTap,
  }) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: AppColors.line),
        ),
        child: Row(
          children: [
            Icon(icon, size: 20, color: AppColors.blue600),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: const TextStyle(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w600,
                      color: AppColors.ink,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    style: const TextStyle(
                      fontSize: 11.5,
                      color: AppColors.muted,
                    ),
                  ),
                ],
              ),
            ),
            const Icon(
              Icons.chevron_right_rounded,
              size: 20,
              color: AppColors.muted,
            ),
          ],
        ),
      ),
    );
  }

  /// Picks and uploads one side of the NRC. Both sides use the API's
  /// `nrc_photo` file kind, the kind describes the document, not the face.
  Future<void> _pickAndUploadNrc({
    required bool isBack,
    required _NrcSource source,
  }) async {
    final Uint8List bytes;
    final String name;
    final String mime;
    try {
      if (source == _NrcSource.camera) {
        final shot = await ImagePicker().pickImage(
          source: ImageSource.camera,
          preferredCameraDevice: CameraDevice.rear,
          maxWidth: 2000,
          imageQuality: 88,
        );
        if (shot == null) return;
        bytes = await shot.readAsBytes();
        name = shot.name;
        mime = shot.name.toLowerCase().endsWith('.png')
            ? 'image/png'
            : 'image/jpeg';
      } else {
        final result = await FilePicker.pickFiles(
          type: FileType.custom,
          allowedExtensions: ['jpg', 'jpeg', 'png'],
        );
        if (result.isEmpty) return;
        final file = result.first;
        bytes = await file.readAsBytes();
        name = file.name;
        mime = file.extension?.toLowerCase() == 'png'
            ? 'image/png'
            : 'image/jpeg';
      }
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Could not open that photo. Please try again.');
      }
      return;
    }

    final previousBytes = isBack ? _nrcBackBytes : _nrcPhotoBytes;
    setState(() {
      _uploadingSide = isBack ? 'back' : 'front';
      // The picked file is the only copy that can be drawn until Save links it
      // to the profile, so show it now rather than the placeholder art.
      if (isBack) {
        _nrcBackBytes = bytes;
      } else {
        _nrcPhotoBytes = bytes;
      }
      _error = null;
    });
    try {
      final api = ref.read(apiClientProvider);

      final urlRes = await api.postA(
        '/files/client/upload-url',
        data: {'kind': 'nrc_photo', 'mime': mime, 'size': bytes.length},
      );
      final urlData = urlRes.data as Map<String, dynamic>;
      final fileId = urlData['fileId'] as String;
      final uploadUrl = urlData['uploadUrl'] as String;

      await Dio().put<void>(
        uploadUrl,
        data: bytes,
        options: Options(
          headers: {'Content-Type': mime, 'Content-Length': bytes.length},
        ),
      );

      await api.postA('/files/client/$fileId/confirm');

      setState(() {
        if (isBack) {
          _nrcBackFileId = fileId;
          _nrcBackName = name;
        } else {
          _nrcPhotoFileId = fileId;
          _nrcPhotoName = name;
        }
        _uploadingSide = null;
      });
      // A replacement must not keep showing the previous preview.
      ref.invalidate(_nrcPreviewProvider(isBack ? 'back' : 'front'));
    } on DioException catch (e) {
      if (mounted) {
        setState(() {
          _uploadingSide = null;
          if (isBack) {
            _nrcBackBytes = previousBytes;
          } else {
            _nrcPhotoBytes = previousBytes;
          }
          final data = e.response?.data;
          String msg = 'Could not upload photo. Please try again.';
          if (data is Map) {
            msg = data['message'] is String
                ? data['message'] as String
                : 'Please check that photo and try again.';
          }
          _error = msg;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _uploadingSide = null;
          if (isBack) {
            _nrcBackBytes = previousBytes;
          } else {
            _nrcPhotoBytes = previousBytes;
          }
          _error = 'Could not upload photo. Please try again.';
        });
      }
    }
  }

  /// Shows the borrower the face already on file. The presigned URL is minted
  /// on open (it lives 15 minutes), so the viewer never shows an expired image.
  void _viewNrc({required bool isBack}) {
    showDialog<void>(
      context: context,
      builder: (_) => _NrcPhotoDialog(
        title: isBack ? 'NRC back' : 'NRC front',
        side: isBack ? 'back' : 'front',
        bytes: isBack ? _nrcBackBytes : _nrcPhotoBytes,
      ),
    );
  }

  Future<void> _submit() async {
    setState(() {
      _submitting = true;
      _error = null;
    });

    final email = _emailCtrl.text.trim().isNotEmpty
        ? _emailCtrl.text.trim()
        : (ref.read(clientMeProvider).valueOrNull?.email ?? '');

    if (_needs('email') && email.isEmpty) {
      setState(() {
        _submitting = false;
        _error = 'Please enter your email address.';
      });
      return;
    }

    final String? incomeSource;
    if (_employment == 'formal_employment' && _sector != null) {
      incomeSource = _sector;
    } else if (_employment == 'other' &&
        _otherEmploymentCtrl.text.trim().isNotEmpty) {
      incomeSource = _otherEmploymentCtrl.text.trim();
    } else {
      incomeSource = null;
    }

    try {
      await ref
          .read(apiClientProvider)
          .putA(
            '/clients/me/profile',
            data: {
              if (_needs('email') || email.isNotEmpty) 'email': email,
              if (_needs('employment')) 'employmentStatus': ?_employment,
              if (_needs('education')) 'educationLevel': ?_education,
              if (_needs('income')) 'incomeBand': ?_income,
              if (_needs('employment'))
                if (incomeSource != null) 'incomeSource': incomeSource,
              if (_needs('next_of_kin')) ...{
                if (_kinNameCtrl.text.trim().isNotEmpty)
                  'kinName': _kinNameCtrl.text.trim(),
                if (_kinPhoneCtrl.text.trim().isNotEmpty)
                  'kinPhone': _kinPhoneCtrl.text.trim(),
                if (_kin2NameCtrl.text.trim().isNotEmpty)
                  'kin2Name': _kin2NameCtrl.text.trim(),
                if (_kin2PhoneCtrl.text.trim().isNotEmpty)
                  'kin2Phone': _kin2PhoneCtrl.text.trim(),
              },
              if (_needs('nrc_photo')) 'nrcPhotoFileId': ?_nrcPhotoFileId,
              if (_needs('nrc_photo')) 'nrcBackPhotoFileId': ?_nrcBackFileId,
            },
          );
      ref.invalidate(clientMeProvider);
      ref.invalidate(borrowerRequirementsProvider);
      if (!mounted) return;
      // Opened from the lender checklist: hand control back so the next
      // outstanding step (identity, or the lender's own fields) can run.
      if (widget.requiredFields != null) {
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      if (!mounted) return;
      String msg = 'Could not save. Please try again.';
      if (e is DioException) {
        final data = e.response?.data;
        if (data is Map) {
          final raw = data['message'];
          if (raw is List) {
            msg = raw.join('\n');
          } else if (raw != null) {
            msg = raw.toString();
          }
        }
      }
      setState(() {
        _submitting = false;
        _error = msg;
      });
    }
  }

  static String? _validateEmail(String? v, String? onFile) {
    final email = v?.trim() ?? '';
    if (email.isEmpty) {
      return (onFile == null || onFile.isEmpty) ? 'Email is required' : null;
    }
    if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email)) {
      return 'Enter a valid email';
    }
    return null;
  }

  /// Only the fields this run actually shows are validated.
  String? _missingDetails() {
    if (_needs('email')) {
      final email = _emailCtrl.text.trim().isNotEmpty
          ? _emailCtrl.text.trim()
          : (ref.read(clientMeProvider).valueOrNull?.email ?? '');
      if (email.isEmpty) return 'Enter your email address';
      if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email)) {
        return 'Enter a valid email address';
      }
    }
    if (_needs('employment') && _employment == null) {
      return 'Select your employment status';
    }
    if (_needs('employment') &&
        _employment == 'formal_employment' &&
        _sector == null) {
      return 'Select your employment sector';
    }
    if (_needs('education') && _education == null) {
      return 'Select your education level';
    }
    if (_needs('income') && _income == null) {
      return 'Select your income range';
    }
    return null;
  }

  String? _missingNrcPhotos() {
    if (_nrcPhotoFileId == null || _nrcBackFileId == null) {
      return 'Add photos of both sides of your NRC';
    }
    return null;
  }

  /// Next of kin keeps its two-contact rule, since a lender's `next_of_kin`
  /// requirement means both contacts, not one.
  String? _missingKin() {
    if (_kinNameCtrl.text.trim().isEmpty) return 'Enter your next of kin name';
    if (_kinPhoneCtrl.text.trim().isEmpty) {
      return 'Enter your next of kin phone';
    }
    if (!RegExp(r'^0[5-9]\d{8}$').hasMatch(_kinPhoneCtrl.text.trim())) {
      return 'Enter a valid Zambian mobile number for your first next of kin';
    }
    if (_kin2NameCtrl.text.trim().isEmpty) {
      return 'Enter a second next of kin name';
    }
    if (!RegExp(r'^0[5-9]\d{8}$').hasMatch(_kin2PhoneCtrl.text.trim())) {
      return 'Enter a valid Zambian mobile number for your second next of kin';
    }
    if (_kinPhoneCtrl.text.trim() == _kin2PhoneCtrl.text.trim()) {
      return 'Your two next of kin must have different phone numbers';
    }
    return null;
  }

  void _continue() {
    final current = _steps[_step];
    final isLast = _step == _steps.length - 1;

    String? problem;
    switch (current) {
      case _Step.details:
        final formOk = _formKey.currentState?.validate() ?? true;
        problem = _missingDetails();
        if (!formOk && problem == null) {
          problem = 'Please fix the highlighted fields.';
        }
      case _Step.nrcPhotos:
        problem = _missingNrcPhotos();
      case _Step.kin:
        problem = _missingKin();
    }

    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    if (isLast) {
      _submit();
      return;
    }
    setState(() {
      _error = null;
      _step += 1;
    });
  }

  @override
  Widget build(BuildContext context) {
    final profile = ref.watch(clientMeProvider).valueOrNull;
    _seedFromProfile();
    final onFile = profile?.email;
    final current = _steps[_step];

    return Scaffold(
      backgroundColor: AppColors.card,
      body: SafeArea(
        top: false, // the dome header carries the status-bar inset itself
        bottom: false,
        child: Form(
          key: _formKey,
          child: ListView(
            padding: EdgeInsets.zero,
            children: [
              // In the scroll view rather than a fixed-height app bar: the dome
              // grows with its title instead of overflowing a PreferredSize
              // when "Complete your profile details" wraps.
              ClientDomeHeader(
                title: 'Complete your profile details',
                onBack: () =>
                    context.canPop() ? context.pop() : context.go('/c/home'),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 18, 16, 24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_steps.length > 1) ...[
                      AppStepper(steps: _steps.length, current: _step),
                      const SizedBox(height: 18),
                    ],

                    // ── Details: only the fields this lender asks for ──
                    if (current == _Step.details) ...[
                      if (_needs('email')) ...[
                        AppTextField(
                          label: 'Email address',
                          controller: _emailCtrl,
                          hint: 'you@example.com',
                          keyboardType: TextInputType.emailAddress,
                          enabled: !_submitting,
                          readOnly: onFile != null && onFile.isNotEmpty,
                          validator: (v) => _validateEmail(v, onFile),
                        ),
                        if (onFile != null && onFile.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          const Text(
                            'This email came from your invite.',
                            style: TextStyle(
                              fontSize: 10.5,
                              color: AppColors.muted,
                            ),
                          ),
                        ],
                        const SizedBox(height: 18),
                      ],
                      if (_needs('employment')) ...[
                        _fieldLabel('Employment status'),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: employments.entries
                              .map(
                                (e) => _chip(
                                  e.value,
                                  _employment == e.key,
                                  () => setState(() {
                                    _employment = e.key;
                                    _sector = null;
                                    _otherEmploymentCtrl.clear();
                                  }),
                                ),
                              )
                              .toList(),
                        ),
                        if (_employment == 'formal_employment') ...[
                          const SizedBox(height: 14),
                          _fieldLabel('Employment sector'),
                          const SizedBox(height: 8),
                          _dropdown(
                            value: _sector,
                            hint: 'Select your sector',
                            items: sectors
                                .map(
                                  (s) => DropdownMenuItem(
                                    value: s,
                                    child: Text(s),
                                  ),
                                )
                                .toList(),
                            onChanged: (v) => setState(() => _sector = v),
                          ),
                        ],
                        if (_employment == 'other') ...[
                          const SizedBox(height: 14),
                          AppTextField(
                            label: 'Describe your work',
                            controller: _otherEmploymentCtrl,
                            hint: 'e.g. Tailoring, market vending',
                            enabled: !_submitting,
                          ),
                        ],
                        const SizedBox(height: 18),
                      ],
                      if (_needs('education')) ...[
                        _fieldLabel('Highest education level'),
                        const SizedBox(height: 8),
                        _dropdown(
                          value: _education,
                          hint: 'Select education level',
                          items: educationLevels.entries
                              .map(
                                (e) => DropdownMenuItem(
                                  value: e.key,
                                  child: Text(e.value),
                                ),
                              )
                              .toList(),
                          onChanged: (v) => setState(() => _education = v),
                        ),
                        const SizedBox(height: 18),
                      ],
                      if (_needs('income')) ...[
                        _fieldLabel('Monthly income'),
                        const SizedBox(height: 8),
                        _dropdown(
                          value: _income,
                          hint: 'Select income range',
                          items: incomes.entries
                              .map(
                                (e) => DropdownMenuItem(
                                  value: e.key,
                                  child: Text(e.value),
                                ),
                              )
                              .toList(),
                          onChanged: (v) => setState(() => _income = v),
                        ),
                      ],
                    ]
                    // ── NRC photos ──
                    else if (current == _Step.nrcPhotos) ...[
                      _fieldLabel('NRC photos'),
                      const SizedBox(height: 6),
                      Text(
                        _needs('nrc_photo')
                            ? 'Your lender needs clear photos of both sides of your National Registration Card. JPEG or PNG only.'
                            : 'Upload clear photos of both sides of your National Registration Card. JPEG or PNG only.',
                        style: const TextStyle(
                          fontSize: 12,
                          color: AppColors.muted,
                          height: 1.5,
                        ),
                      ),
                      const SizedBox(height: 14),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: _NrcUploadTile(
                              asset: 'assets/images/nrc_card_front.svg',
                              side: 'front',
                              caption: 'Front',
                              fileId: _nrcPhotoFileId,
                              fileName: _nrcPhotoName,
                              bytes: _nrcPhotoBytes,
                              busy: _uploadingSide == 'front',
                              onView: () => _viewNrc(isBack: false),
                              onTap: _uploadingSide != null
                                  ? null
                                  : () => _chooseNrcSource(isBack: false),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: _NrcUploadTile(
                              asset: 'assets/images/nrc_card_back.svg',
                              side: 'back',
                              caption: 'Back',
                              fileId: _nrcBackFileId,
                              fileName: _nrcBackName,
                              bytes: _nrcBackBytes,
                              busy: _uploadingSide == 'back',
                              onView: () => _viewNrc(isBack: true),
                              onTap: _uploadingSide != null
                                  ? null
                                  : () => _chooseNrcSource(isBack: true),
                            ),
                          ),
                        ],
                      ),
                      if (!_needs('nrc_photo')) ...[
                        const SizedBox(height: 10),
                        const Text(
                          'Optional. You can skip this and add the photos later from your profile.',
                          style: TextStyle(
                            fontSize: 11,
                            color: AppColors.muted,
                          ),
                        ),
                      ],
                    ]
                    // ── Next of kin ──
                    else ...[
                      _fieldLabel('Next of kin name'),
                      const SizedBox(height: 8),
                      AppTextField(
                        label: '',
                        controller: _kinNameCtrl,
                        hint: 'Full name',
                        textInputAction: TextInputAction.next,
                        enabled: !_submitting,
                      ),
                      const SizedBox(height: 14),
                      _fieldLabel('Next of kin phone'),
                      const SizedBox(height: 8),
                      AppTextField(
                        label: '',
                        controller: _kinPhoneCtrl,
                        hint: '0965550001',
                        keyboardType: TextInputType.phone,
                        inputFormatters: [
                          FilteringTextInputFormatter.digitsOnly,
                        ],
                        enabled: !_submitting,
                      ),
                      const SizedBox(height: 20),
                      _fieldLabel('Second next of kin name'),
                      const SizedBox(height: 8),
                      AppTextField(
                        label: '',
                        controller: _kin2NameCtrl,
                        hint: 'Full name',
                        textInputAction: TextInputAction.next,
                        enabled: !_submitting,
                      ),
                      const SizedBox(height: 14),
                      _fieldLabel('Second next of kin phone'),
                      const SizedBox(height: 8),
                      AppTextField(
                        label: '',
                        controller: _kin2PhoneCtrl,
                        hint: '0975550002',
                        keyboardType: TextInputType.phone,
                        inputFormatters: [
                          FilteringTextInputFormatter.digitsOnly,
                        ],
                        enabled: !_submitting,
                      ),
                      const SizedBox(height: 10),
                      const Text(
                        'Provide two different Zambian mobile numbers. They may be contacted if we cannot reach you about your loan.',
                        style: TextStyle(
                          fontSize: 11.5,
                          color: AppColors.muted,
                          height: 1.5,
                        ),
                      ),
                    ],

                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      Text(
                        _error!,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          fontSize: 12.5,
                          color: AppColors.red,
                          height: 1.4,
                        ),
                      ),
                    ],
                    const SizedBox(height: 22),
                    ElevatedButton(
                      onPressed: _submitting ? null : _continue,
                      child: _submitting
                          ? const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(
                                strokeWidth: 2.4,
                                color: Colors.white,
                              ),
                            )
                          : Text(
                              _step == _steps.length - 1
                                  ? 'Save details'
                                  : 'Continue',
                            ),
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

  Widget _fieldLabel(String text) => Text(
    text,
    style: const TextStyle(
      fontSize: 13,
      fontWeight: FontWeight.w600,
      color: AppColors.ink,
    ),
  );

  Widget _chip(String label, bool on, VoidCallback onTap) {
    return GestureDetector(
      onTap: _submitting ? null : onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
        decoration: BoxDecoration(
          color: on ? AppColors.blue600 : Colors.white,
          borderRadius: BorderRadius.circular(99),
          border: Border.all(color: on ? AppColors.blue600 : AppColors.line),
        ),
        child: Text(
          label,
          style: AppFonts.poppins(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: on ? Colors.white : AppColors.ink2,
          ),
        ),
      ),
    );
  }

  Widget _dropdown({
    required String? value,
    required String hint,
    required List<DropdownMenuItem<String>> items,
    required ValueChanged<String?> onChanged,
  }) {
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.line),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 14),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          value: value,
          hint: Text(
            hint,
            style: const TextStyle(fontSize: 13.5, color: AppColors.muted),
          ),
          isExpanded: true,
          icon: const Icon(
            Icons.keyboard_arrow_down_rounded,
            color: AppColors.muted,
          ),
          style: const TextStyle(fontSize: 13.5, color: AppColors.ink),
          items: items,
          onChanged: _submitting ? null : onChanged,
        ),
      ),
    );
  }
}

/// The captured face as a short-lived preview. Mirrors [_NrcPhotoDialog]:
/// the URL is minted per view, never cached across sessions.
final _nrcPreviewProvider = FutureProvider.autoDispose.family<String, String>(
  (ref, side) => ref.watch(clientsRepositoryProvider).nrcPhotoUrl(side: side),
);

/// One side of the NRC — the picked photo while it uploads, the stored photo
/// once it is on file, and otherwise its side-specific SVG glyph.
class _NrcUploadTile extends ConsumerWidget {
  const _NrcUploadTile({
    required this.asset,
    required this.side,
    required this.caption,
    required this.fileId,
    required this.fileName,
    this.bytes,
    required this.busy,
    required this.onTap,
    required this.onView,
  });

  /// Side-specific card glyph (front shows the photo, back the stripe).
  final String asset;

  /// `front` or `back`, used to mint this face's preview URL.
  final String side;
  final String caption;
  final String? fileId;
  final String? fileName;

  /// The file the borrower just picked, drawn while it uploads and until the
  /// profile save links it server-side.
  final Uint8List? bytes;
  final bool busy;
  final VoidCallback? onTap;

  /// Opens the stored photo — only rendered once a face is on file.
  final VoidCallback onView;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final done = fileId != null;
    final local = bytes != null
        ? null
        : (done ? ref.watch(_nrcPreviewProvider(side)) : null);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        GestureDetector(
          onTap: busy ? null : onTap,
          child: AspectRatio(
            // A card, drawn at card proportions rather than a small glyph in a
            // box: the borrower can tell the front from the back at a glance.
            aspectRatio: 1.58,
            child: Container(
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: done ? AppColors.green500 : AppColors.line2,
                  width: done ? 1.6 : 1,
                ),
              ),
              child: Stack(
                fit: StackFit.expand,
                children: [
                  if (bytes != null)
                    Image.memory(
                      bytes!,
                      fit: BoxFit.cover,
                      cacheWidth: decodeWidthFor(context, 320),
                      errorBuilder: (_, _, _) =>
                          SvgPicture.asset(asset, fit: BoxFit.cover),
                    )
                  else if (local != null)
                    local.when(
                      data: (url) => Image.network(
                        url,
                        fit: BoxFit.cover,
                        cacheWidth: decodeWidthFor(context, 320),
                        errorBuilder: (_, _, _) =>
                            SvgPicture.asset(asset, fit: BoxFit.cover),
                      ),
                      loading: () => const Center(
                        child: SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2.4),
                        ),
                      ),
                      error: (_, _) =>
                          SvgPicture.asset(asset, fit: BoxFit.cover),
                    )
                  else
                    SvgPicture.asset(asset, fit: BoxFit.cover),
                  if (busy)
                    Container(
                      color: Colors.white.withValues(alpha: 0.82),
                      alignment: Alignment.center,
                      child: const SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(strokeWidth: 2.4),
                      ),
                    ),
                  if (done && !busy)
                    Positioned(
                      top: 6,
                      right: 6,
                      child: Container(
                        padding: const EdgeInsets.all(2),
                        decoration: const BoxDecoration(
                          color: AppColors.green500,
                          shape: BoxShape.circle,
                        ),
                        child: const Icon(
                          Icons.check_rounded,
                          size: 12,
                          color: Colors.white,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: 7),
        Row(
          children: [
            Text(
              caption,
              style: const TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w700,
                color: AppColors.ink,
              ),
            ),
            const Spacer(),
            if (done)
              // Its own tap target so opening the photo never re-picks a file.
              GestureDetector(
                onTap: busy ? null : onView,
                child: const Padding(
                  padding: EdgeInsets.symmetric(vertical: 4, horizontal: 2),
                  child: Text(
                    'View',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: AppColors.blue600,
                      decoration: TextDecoration.underline,
                      decorationColor: AppColors.blue600,
                    ),
                  ),
                ),
              ),
          ],
        ),
        Text(
          done ? (fileName ?? 'Added, tap to replace') : 'Tap to add',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontSize: 10.5,
            fontWeight: done ? FontWeight.w600 : FontWeight.w400,
            color: done ? AppColors.green700 : AppColors.muted,
          ),
        ),
      ],
    );
  }
}

/// Full-screen view of an NRC face the borrower already uploaded. The URL is
/// fetched on open — presigned links expire in 15 minutes, so caching one in
/// the stepper would show a broken image on the next visit.
class _NrcPhotoDialog extends ConsumerStatefulWidget {
  const _NrcPhotoDialog({
    required this.title,
    required this.side,
    this.bytes,
  });

  final String title;
  final String side;

  /// A photo picked in this session, which the server does not know about
  /// until the profile is saved.
  final Uint8List? bytes;

  @override
  ConsumerState<_NrcPhotoDialog> createState() => _NrcPhotoDialogState();
}

class _NrcPhotoDialogState extends ConsumerState<_NrcPhotoDialog> {
  Future<String>? _url;

  @override
  void initState() {
    super.initState();
    if (widget.bytes == null) _load();
  }

  void _load() {
    setState(() {
      _url = ref.read(clientsRepositoryProvider).nrcPhotoUrl(side: widget.side);
    });
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 8, 14, 14),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    widget.title,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: AppColors.ink,
                    ),
                  ),
                ),
                IconButton(
                  icon: const Icon(Icons.close, size: 20),
                  onPressed: () => Navigator.of(context).pop(),
                ),
              ],
            ),
            if (widget.bytes != null)
              ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: Image.memory(
                  widget.bytes!,
                  height: 320,
                  cacheWidth: decodeWidthFor(context, 480),
                  fit: BoxFit.contain,
                ),
              )
            else
              FutureBuilder<String>(
                future: _url,
                builder: (context, snapshot) {
                if (snapshot.connectionState != ConnectionState.done) {
                  return const Padding(
                    padding: EdgeInsets.symmetric(vertical: 40),
                    child: Center(
                      child: SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(strokeWidth: 2.4),
                      ),
                    ),
                  );
                }

                final url = snapshot.data;
                if (snapshot.hasError || url == null || url.isEmpty) {
                  return _failure();
                }

                return ClipRRect(
                  borderRadius: BorderRadius.circular(10),
                  child: Image.network(
                    url,
                    height: 320,
                    // KYC documents are photos of paper: keep enough resolution
                    // to read the number, not the 12 MP the camera captured.
                    cacheWidth: decodeWidthFor(context, 480),
                    fit: BoxFit.contain,
                    loadingBuilder: (context, child, progress) =>
                        progress == null
                        ? child
                        : const SizedBox(
                            height: 320,
                            child: Center(
                              child: SizedBox(
                                width: 22,
                                height: 22,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2.4,
                                ),
                              ),
                            ),
                          ),
                    errorBuilder: (_, _, _) => _failure(),
                  ),
                );
              },
            ),
            const SizedBox(height: 8),
            const Text(
              'Only you and your lender can open this photo.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 10.5, color: AppColors.muted),
            ),
          ],
        ),
      ),
    );
  }

  Widget _failure() => Padding(
    padding: const EdgeInsets.symmetric(vertical: 28),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Text(
          'Could not open the photo.',
          style: TextStyle(fontSize: 12.5, color: AppColors.muted),
        ),
        TextButton(onPressed: _load, child: const Text('Try again')),
      ],
    ),
  );
}
