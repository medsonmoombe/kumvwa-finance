import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_image_compress/flutter_image_compress.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:kumvwa_finance/core/widgets/image_decode.dart';

import 'package:kumvwa_finance/core/network/api_client.dart';
import 'package:kumvwa_finance/core/theme/app_colors.dart';
import 'package:kumvwa_finance/features/auth/presentation/auth_controller.dart';

class ProfileImagePicker extends ConsumerStatefulWidget {
  const ProfileImagePicker({
    required this.name,
    required this.uploadBasePath,
    this.imageUrl,
    this.size = 72,
    super.key,
  });

  final String name;
  final String uploadBasePath;
  final String? imageUrl;
  final double size;

  @override
  ConsumerState<ProfileImagePicker> createState() => _ProfileImagePickerState();
}

class _ProfileImagePickerState extends ConsumerState<ProfileImagePicker> {
  String? _imageUrl;
  var _busy = false;
  var _retrying = false;

  @override
  void initState() {
    super.initState();
    _imageUrl = widget.imageUrl;
  }

  /// The URL arrives asynchronously from `/auth/me`, so it is normally null on
  /// the first frame. Without this the widget would keep that stale null and
  /// sit on the initial forever, even though the borrower has a photo on file.
  @override
  void didUpdateWidget(covariant ProfileImagePicker oldWidget) {
    super.didUpdateWidget(oldWidget);
    final incoming = widget.imageUrl;
    if (incoming != null && incoming != _imageUrl) {
      setState(() => _imageUrl = incoming);
    }
  }

  /// A presigned URL stops working after its TTL, at which point the image
  /// would silently fall back to a letter. Ask for a fresh one instead.
  Future<void> _refreshExpiredUrl() async {
    if (_retrying) return; // one attempt per widget, no reload loop
    _retrying = true;
    await ref.read(authControllerProvider.notifier).refreshProfileImage();
  }

  Future<void> _pick() async {
    final file = await FilePicker.pickFile(
      type: FileType.custom,
      allowedExtensions: const ['jpg', 'jpeg', 'png'],
    );
    if (file == null || _busy) return;
    setState(() => _busy = true);
    try {
      final upload = await _prepareUpload(file);
      final api = ref.read(apiClientProvider);
      final created = await api.postA(
        '${widget.uploadBasePath}/upload-url',
        data: {
          'kind': 'profile_image',
          'mime': upload.mime,
          'size': upload.bytes.length,
        },
      );
      final data = Map<String, dynamic>.from(created.data as Map);
      final id = data['fileId'] as String;
      await Dio().put<void>(
        data['uploadUrl'] as String,
        data: upload.bytes,
        options: Options(headers: {'Content-Type': upload.mime}),
      );
      await api.postA('${widget.uploadBasePath}/$id/confirm');
      final linked = await api.postA(
        '${widget.uploadBasePath}/profile-image/$id',
      );
      if (mounted) {
        setState(() {
          _imageUrl =
              (linked.data as Map<String, dynamic>)['profileImageUrl']
                  as String?;
          _busy = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Downscales and re-encodes the picked photo before it leaves the phone.
  ///
  /// A modern camera writes 5–8 MB at ~4000 px, but this image is never drawn
  /// larger than a profile header — 1024 px at quality 82 is visually identical
  /// and roughly an order of magnitude smaller, on the borrower's data and on
  /// the server. Falls back to the original bytes if the platform codec refuses
  /// the file, so a pick can never dead-end.
  Future<({Uint8List bytes, String mime})> _prepareUpload(
    PlatformFile file,
  ) async {
    final path = file.path;
    if (path != null) {
      try {
        final compressed = await FlutterImageCompress.compressWithFile(
          path,
          minWidth: 1024,
          minHeight: 1024,
          quality: 82,
          format: CompressFormat.jpeg,
        );
        if (compressed != null && compressed.isNotEmpty) {
          return (bytes: compressed, mime: 'image/jpeg');
        }
      } catch (_) {
        // Unsupported codec, or the temp file went away, send the original.
      }
    }
    final bytes = await file.readAsBytes();
    final isPng = file.extension?.toLowerCase() == 'png';
    return (bytes: bytes, mime: isPng ? 'image/png' : 'image/jpeg');
  }

  @override
  Widget build(BuildContext context) {
    final initial = widget.name.trim().isEmpty
        ? 'U'
        : widget.name.trim()[0].toUpperCase();
    return InkWell(
      onTap: _busy ? null : _pick,
      borderRadius: BorderRadius.circular(widget.size / 2),
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Container(
            width: widget.size,
            height: widget.size,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: AppColors.blue600,
              shape: BoxShape.circle,
              border: Border.all(color: Colors.white, width: 2),
            ),
            child: _imageUrl == null
                ? Text(
                    initial,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                    ),
                  )
                : ClipOval(
                    child: Image.network(
                      _imageUrl!,
                      width: widget.size,
                      height: widget.size,
                      cacheWidth: decodeWidthFor(context, widget.size),
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) {
                        _refreshExpiredUrl();
                        return Center(
                          child: Text(
                            initial,
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 22,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        );
                      },
                    ),
                  ),
          ),
          Positioned(
            right: -2,
            bottom: -2,
            child: Container(
              width: 24,
              height: 24,
              alignment: Alignment.center,
              decoration: const BoxDecoration(
                color: AppColors.card,
                shape: BoxShape.circle,
              ),
              child: _busy
                  ? const SizedBox(
                      width: 13,
                      height: 13,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(
                      Icons.edit_rounded,
                      size: 14,
                      color: AppColors.blue600,
                    ),
            ),
          ),
        ],
      ),
    );
  }
}
