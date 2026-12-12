import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;

/// A product picture ready to upload: a JPG no wider or taller than
/// [maxSide], small enough for the server's 2 MB limit.
class ProductPicture {
  const ProductPicture(this.bytes, this.mediaType);
  final Uint8List bytes;
  final String mediaType;
}

const int productPictureMaxSide = 800;

/// Shrinks a camera or gallery photo for use as the product picture.
/// Returns null when the file is not a readable image.
Future<ProductPicture?> shrinkProductPicture(Uint8List bytes) async {
  final out = await compute(_shrink, bytes);
  return out == null ? null : ProductPicture(out, 'image/jpeg');
}

Uint8List? _shrink(Uint8List bytes) {
  final decoded = img.decodeImage(bytes);
  if (decoded == null) return null;
  final oriented = img.bakeOrientation(decoded);
  final longest = oriented.width > oriented.height ? oriented.width : oriented.height;
  final resized = longest <= productPictureMaxSide
      ? oriented
      : img.copyResize(
          oriented,
          width: oriented.width >= oriented.height ? productPictureMaxSide : null,
          height: oriented.height > oriented.width ? productPictureMaxSide : null,
          interpolation: img.Interpolation.average,
        );
  return Uint8List.fromList(img.encodeJpg(resized, quality: 82));
}
