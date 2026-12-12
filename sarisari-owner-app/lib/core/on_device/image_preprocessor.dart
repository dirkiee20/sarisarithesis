import 'dart:typed_data';

import 'package:image/image.dart' as img;

/// A photo resized into a square model input with the aspect ratio kept and
/// gray (114) padding, matching Ultralytics' "letterbox" preprocessing.
class LetterboxedImage {
  /// Row-major RGB bytes, `size * size * 3`.
  final Uint8List rgb;
  final int size;
  final int originalWidth;
  final int originalHeight;
  final double scale;
  final int padLeft;
  final int padTop;

  const LetterboxedImage({
    required this.rgb,
    required this.size,
    required this.originalWidth,
    required this.originalHeight,
    required this.scale,
    required this.padLeft,
    required this.padTop,
  });

  /// Float input scaled to 0..1. NHWC (`[1, size, size, 3]`) by default;
  /// NCHW (`[1, 3, size, size]`) when [channelsFirst], which is what current
  /// Ultralytics TFLite exports expect.
  Float32List toFloat32({bool channelsFirst = false}) {
    final source = channelsFirst ? toPlanar() : rgb;
    final out = Float32List(source.length);
    for (var i = 0; i < source.length; i++) {
      out[i] = source[i] / 255.0;
    }
    return out;
  }

  /// The same bytes reordered as three planes: all R, then all G, then all B.
  Uint8List toPlanar() {
    final pixels = size * size;
    final out = Uint8List(rgb.length);
    for (var p = 0; p < pixels; p++) {
      out[p] = rgb[p * 3];
      out[pixels + p] = rgb[p * 3 + 1];
      out[2 * pixels + p] = rgb[p * 3 + 2];
    }
    return out;
  }
}

class LetterboxRequest {
  final Uint8List imageBytes;
  final int size;

  const LetterboxRequest(this.imageBytes, this.size);
}

const int letterboxPadValue = 114;

/// Decodes [LetterboxRequest.imageBytes] (JPEG/PNG/WebP), applies the camera's
/// EXIF rotation and letterboxes it. Top-level so it can run in `compute`.
LetterboxedImage letterboxImage(LetterboxRequest request) {
  final decoded = img.decodeImage(request.imageBytes);
  if (decoded == null) {
    throw const FormatException('The photo could not be read. Please take it again.');
  }
  return letterbox(img.bakeOrientation(decoded), request.size);
}

LetterboxedImage letterbox(img.Image source, int size) {
  final rgbImage = source.numChannels == 3 && source.format == img.Format.uint8
      ? source
      : source.convert(numChannels: 3, format: img.Format.uint8);

  final width = rgbImage.width;
  final height = rgbImage.height;
  final scale = (size / width) < (size / height) ? size / width : size / height;
  final newWidth = (width * scale).round().clamp(1, size);
  final newHeight = (height * scale).round().clamp(1, size);

  // Same rounding as Ultralytics' LetterBox (centered padding).
  final padLeft = (((size - newWidth) / 2) - 0.1).round();
  final padTop = (((size - newHeight) / 2) - 0.1).round();

  final out = Uint8List(size * size * 3)..fillRange(0, size * size * 3, letterboxPadValue);
  _resizeBilinearInto(
    rgbImage.getBytes(order: img.ChannelOrder.rgb),
    width,
    height,
    out,
    size,
    newWidth,
    newHeight,
    padLeft,
    padTop,
  );

  return LetterboxedImage(
    rgb: out,
    size: size,
    originalWidth: width,
    originalHeight: height,
    scale: scale,
    padLeft: padLeft,
    padTop: padTop,
  );
}

/// Bilinear resize with pixel-center alignment, the same sampling as
/// OpenCV's INTER_LINEAR that Ultralytics uses when training. Writes the
/// resized RGB pixels into [out] (a `size * size * 3` buffer) at the padding
/// offset.
void _resizeBilinearInto(
  Uint8List src,
  int srcWidth,
  int srcHeight,
  Uint8List out,
  int size,
  int dstWidth,
  int dstHeight,
  int padLeft,
  int padTop,
) {
  final scaleX = srcWidth / dstWidth;
  final scaleY = srcHeight / dstHeight;

  // Precompute horizontal sample positions and weights once per column.
  final x0s = Int32List(dstWidth);
  final x1s = Int32List(dstWidth);
  final wxs = Float64List(dstWidth);
  for (var dx = 0; dx < dstWidth; dx++) {
    var fx = (dx + 0.5) * scaleX - 0.5;
    if (fx < 0) fx = 0;
    var x0 = fx.floor();
    if (x0 > srcWidth - 1) x0 = srcWidth - 1;
    x0s[dx] = x0;
    x1s[dx] = x0 + 1 < srcWidth ? x0 + 1 : srcWidth - 1;
    wxs[dx] = fx - x0;
  }

  for (var dy = 0; dy < dstHeight; dy++) {
    var fy = (dy + 0.5) * scaleY - 0.5;
    if (fy < 0) fy = 0;
    var y0 = fy.floor();
    if (y0 > srcHeight - 1) y0 = srcHeight - 1;
    final y1 = y0 + 1 < srcHeight ? y0 + 1 : srcHeight - 1;
    final wy = fy - y0;
    final row0 = y0 * srcWidth * 3;
    final row1 = y1 * srcWidth * 3;
    var dst = ((dy + padTop) * size + padLeft) * 3;

    for (var dx = 0; dx < dstWidth; dx++) {
      final a = x0s[dx] * 3;
      final b = x1s[dx] * 3;
      final wx = wxs[dx];
      for (var c = 0; c < 3; c++) {
        final top = src[row0 + a + c] + (src[row0 + b + c] - src[row0 + a + c]) * wx;
        final bottom = src[row1 + a + c] + (src[row1 + b + c] - src[row1 + a + c]) * wx;
        out[dst++] = (top + (bottom - top) * wy).round().clamp(0, 255);
      }
    }
  }
}
