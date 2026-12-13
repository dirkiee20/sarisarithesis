import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/api_client.dart';
import '../../core/money_format.dart';
import '../../services/utang_service.dart';
import '../../theme/app_theme.dart';
import '../../widgets/custom_image_widget.dart';

/// One product taken on utang: its photo (or a box icon), name,
/// quantity × price and line total.
class UtangLineTile extends StatelessWidget {
  const UtangLineTile({super.key, required this.line});
  final UtangLine line;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Row(children: [
          UtangLinePhoto(line: line),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(line.name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w600)),
              Text(
                '${line.quantity} × ${formatPeso(line.unitPrice)}${line.priceEstimated ? ' (today\'s price)' : ''}',
                style: GoogleFonts.inter(fontSize: 11.5, color: AppTheme.textSecondaryLight),
              ),
            ]),
          ),
          const SizedBox(width: 8),
          Text(formatPeso(line.subtotal), style: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w600)),
        ]),
      );
}

/// The product's photo: the one on this phone first, then the owner's
/// picture on the server, else a box icon.
class UtangLinePhoto extends StatefulWidget {
  const UtangLinePhoto({super.key, required this.line, this.size = 36});
  final UtangLine line;
  final double size;

  /// Server pictures kept in memory per product and version, so the history
  /// does not download them again each time it refreshes.
  static final Map<String, Future<Uint8List?>> _cache = {};

  /// For tests: fetch server pictures with [loader] instead of the server.
  static Future<Uint8List?> Function(String productId) loader = _download;

  static Future<Uint8List?> _download(String productId) async {
    try {
      final r = await apiClient.get<List<int>>(
        '/live/products/$productId/image',
        options: Options(responseType: ResponseType.bytes),
      );
      final data = r.data;
      return data == null ? null : Uint8List.fromList(data);
    } on DioException catch (e) {
      if (e.response?.statusCode == 404) return null;
      rethrow;
    }
  }

  @override
  State<UtangLinePhoto> createState() => _UtangLinePhotoState();
}

class _UtangLinePhotoState extends State<UtangLinePhoto> {
  Future<Uint8List?>? _future;

  @override
  void initState() {
    super.initState();
    _resolve();
  }

  @override
  void didUpdateWidget(UtangLinePhoto old) {
    super.didUpdateWidget(old);
    if (old.line.serverProductId != widget.line.serverProductId || old.line.imageVersion != widget.line.imageVersion) {
      _resolve();
    }
  }

  bool get _usesLocal {
    final path = widget.line.imagePath;
    if (path == null || path.trim().isEmpty) return false;
    // A browser can't open a file kept on a phone.
    return !(kIsWeb && path.imageType == ImageType.file);
  }

  void _resolve() {
    final l = widget.line;
    if (_usesLocal || !l.hasServerPhoto) {
      _future = null;
      return;
    }
    final key = '${l.serverProductId}@${l.imageVersion}';
    _future = UtangLinePhoto._cache[key] ??= UtangLinePhoto.loader(l.serverProductId!).catchError((Object _) {
      UtangLinePhoto._cache.remove(key);
      return null;
    });
  }

  Widget _box(Widget child, {bool filled = false}) => Container(
        width: widget.size,
        height: widget.size,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: filled ? Colors.white : AppTheme.primaryLight.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(8),
          border: filled ? Border.all(color: AppTheme.dividerLight) : null,
        ),
        child: child,
      );

  Widget get _icon =>
      _box(Icon(Icons.inventory_2_outlined, size: widget.size * 0.5, color: AppTheme.primaryLight));

  @override
  Widget build(BuildContext context) {
    if (_usesLocal) {
      return _box(
        CustomImageWidget(
          imageUrl: widget.line.imagePath,
          width: widget.size,
          height: widget.size,
          fit: BoxFit.cover,
          errorWidget: _icon,
        ),
        filled: true,
      );
    }
    final future = _future;
    if (future == null) return _icon;
    return FutureBuilder<Uint8List?>(
      future: future,
      builder: (_, snap) => snap.data == null
          ? _icon
          : _box(
              Image.memory(snap.data!, fit: BoxFit.cover, gaplessPlayback: true, errorBuilder: (_, __, ___) => _icon),
              filled: true,
            ),
    );
  }
}
