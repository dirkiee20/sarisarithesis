import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../core/live_service.dart';
import '../theme/owner_theme.dart';

/// A product's picture from the server, or a box icon when it has none.
/// Pictures are kept in memory per product and version, so lists that
/// refresh every few seconds do not download them again.
class ProductPhoto extends StatefulWidget {
  const ProductPhoto({
    super.key,
    required this.productId,
    required this.version,
    this.size = 42,
    this.radius = 10,
    this.iconSize = 20,
    this.bytes,
  });

  /// The live product id; null for products that only exist in summaries.
  final String? productId;

  /// The product's image_updated_at; empty when it has no picture.
  final String version;
  final double size;
  final double radius;
  final double iconSize;

  /// Shown instead of fetching, e.g. a photo just picked in the form.
  final Uint8List? bytes;

  static final Map<String, Future<Uint8List?>> _cache = {};

  /// Forget a product's cached picture (after it changes).
  static void evict(String productId) => _cache.removeWhere((key, _) => key.startsWith('$productId@'));

  /// For tests: fetch pictures with [loader] instead of the server.
  static Future<Uint8List?> Function(String id) loader = (id) => const LiveService().imageBytes(id);

  @override
  State<ProductPhoto> createState() => _ProductPhotoState();
}

class _ProductPhotoState extends State<ProductPhoto> {
  Future<Uint8List?>? _future;

  @override
  void initState() {
    super.initState();
    _resolve();
  }

  @override
  void didUpdateWidget(ProductPhoto old) {
    super.didUpdateWidget(old);
    if (old.productId != widget.productId || old.version != widget.version) _resolve();
  }

  void _resolve() {
    final id = widget.productId;
    if (widget.bytes != null || id == null || id.isEmpty || widget.version.isEmpty) {
      _future = null;
      return;
    }
    final key = '$id@${widget.version}';
    _future = ProductPhoto._cache[key] ??= ProductPhoto.loader(id).catchError((Object _) {
      ProductPhoto._cache.remove(key);
      return null;
    });
  }

  Widget _box(Widget child, {bool filled = false}) => Container(
        width: widget.size,
        height: widget.size,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: filled ? Colors.white : OwnerTheme.primary.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(widget.radius),
          border: filled ? Border.all(color: OwnerTheme.border) : null,
        ),
        child: child,
      );

  Widget get _icon => _box(Icon(Icons.inventory_2_outlined, color: OwnerTheme.primary, size: widget.iconSize));

  Widget _image(Uint8List bytes) => _box(
        Image.memory(bytes, fit: BoxFit.cover, gaplessPlayback: true, errorBuilder: (_, __, ___) => _icon),
        filled: true,
      );

  @override
  Widget build(BuildContext context) {
    if (widget.bytes != null) return _image(widget.bytes!);
    final future = _future;
    if (future == null) return _icon;
    return FutureBuilder<Uint8List?>(
      future: future,
      builder: (_, snap) => snap.data == null ? _icon : _image(snap.data!),
    );
  }
}
