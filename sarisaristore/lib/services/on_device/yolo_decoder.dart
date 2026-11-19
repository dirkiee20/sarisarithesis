import 'dart:math' as math;
import 'dart:typed_data';

/// One detected object, with its box normalized to 0..1 of the model input.
class Detection {
  final int classIndex;
  final double score;
  final double x1;
  final double y1;
  final double x2;
  final double y2;

  const Detection({
    required this.classIndex,
    required this.score,
    required this.x1,
    required this.y1,
    required this.x2,
    required this.y2,
  });

  double get area => math.max(0, x2 - x1) * math.max(0, y2 - y1);

  double iou(Detection other) {
    final ix1 = math.max(x1, other.x1);
    final iy1 = math.max(y1, other.y1);
    final ix2 = math.min(x2, other.x2);
    final iy2 = math.min(y2, other.y2);
    final inter = math.max(0.0, ix2 - ix1) * math.max(0.0, iy2 - iy1);
    final union = area + other.area - inter;
    return union <= 0 ? 0 : inter / union;
  }

  @override
  String toString() =>
      'Detection(class $classIndex, ${score.toStringAsFixed(2)}, '
      '[${x1.toStringAsFixed(3)}, ${y1.toStringAsFixed(3)}, ${x2.toStringAsFixed(3)}, ${y2.toStringAsFixed(3)}])';
}

/// Output layouts produced by Ultralytics YOLO TFLite exports.
enum YoloOutputLayout {
  /// `[1, 4 + classes, anchors]`: cx, cy, w, h then one score per class.
  /// YOLOv8 / YOLO11. Needs non-maximum suppression.
  channelsFirst,

  /// `[1, anchors, 4 + classes]`: the same values, transposed.
  channelsLast,

  /// `[1, detections, 6]`: x1, y1, x2, y2, score, class.
  /// End-to-end (NMS-free) models such as YOLO26 and YOLOv10.
  endToEnd,
}

class YoloDecoderOptions {
  /// Detections below this score are ignored.
  final double scoreThreshold;

  /// Boxes of the same product overlapping more than this are one object.
  final double iouThreshold;

  /// Boxes of *different* products overlapping more than this are treated
  /// as one object seen as two look-alike products; the lower score is
  /// dropped so a single can is not counted twice.
  final double crossClassIouThreshold;

  final int maxDetections;

  const YoloDecoderOptions({
    this.scoreThreshold = 0.35,
    this.iouThreshold = 0.45,
    this.crossClassIouThreshold = 0.8,
    this.maxDetections = 300,
  });
}

YoloOutputLayout detectLayout(List<int> shape, int numClasses) {
  if (shape.length != 3 || shape[0] != 1) {
    throw FormatException('Unsupported detector output shape $shape; expected [1, a, b].');
  }
  if (shape[1] == numClasses + 4) return YoloOutputLayout.channelsFirst;
  if (shape[2] == 6) return YoloOutputLayout.endToEnd;
  if (shape[2] == numClasses + 4) return YoloOutputLayout.channelsLast;
  throw FormatException(
    'Detector output shape $shape does not match $numClasses labels. '
    'Check that product_labels.txt lists the same classes, in the same order, as the model.',
  );
}

/// Turns a YOLO output tensor into detections. Coordinates may be in model
/// input pixels or already normalized; both are handled. [inputSize] is the
/// model's square input size in pixels.
List<Detection> decodeYoloOutput(
  Float32List data,
  List<int> shape, {
  required int numClasses,
  required int inputSize,
  YoloDecoderOptions options = const YoloDecoderOptions(),
}) {
  final layout = detectLayout(shape, numClasses);
  final candidates = <Detection>[];

  if (layout == YoloOutputLayout.endToEnd) {
    final rows = shape[1];
    final scale = _coordinateScale(data, rows, 6, const [0, 1, 2, 3], inputSize);
    for (var i = 0; i < rows; i++) {
      final base = i * 6;
      final score = data[base + 4];
      if (score < options.scoreThreshold) continue;
      final classIndex = data[base + 5].round();
      if (classIndex < 0 || classIndex >= numClasses) continue;
      candidates.add(Detection(
        classIndex: classIndex,
        score: score,
        x1: data[base] / scale,
        y1: data[base + 1] / scale,
        x2: data[base + 2] / scale,
        y2: data[base + 3] / scale,
      ));
    }
    // End-to-end models already removed duplicates of the same class.
    return _crossClassSuppress(_sortAndCap(candidates, options.maxDetections), options);
  }

  final channelsFirst = layout == YoloOutputLayout.channelsFirst;
  final anchors = channelsFirst ? shape[2] : shape[1];
  final channels = numClasses + 4;
  double value(int anchor, int channel) => channelsFirst
      ? data[channel * anchors + anchor]
      : data[anchor * channels + channel];

  var maxCoordinate = 0.0;
  for (var a = 0; a < anchors; a++) {
    var bestClass = -1;
    var bestScore = options.scoreThreshold;
    for (var c = 0; c < numClasses; c++) {
      final s = value(a, 4 + c);
      if (s >= bestScore) {
        bestScore = s;
        bestClass = c;
      }
    }
    if (bestClass < 0) continue;

    final cx = value(a, 0);
    final cy = value(a, 1);
    final w = value(a, 2);
    final h = value(a, 3);
    maxCoordinate = math.max(maxCoordinate, math.max(cx + w / 2, cy + h / 2));
    candidates.add(Detection(
      classIndex: bestClass,
      score: bestScore,
      x1: cx - w / 2,
      y1: cy - h / 2,
      x2: cx + w / 2,
      y2: cy + h / 2,
    ));
  }

  // Some exports give pixel coordinates, others 0..1; normalize either way.
  final scale = maxCoordinate > 2 ? inputSize.toDouble() : 1.0;
  final normalized = scale == 1.0
      ? candidates
      : candidates
          .map((d) => Detection(
                classIndex: d.classIndex,
                score: d.score,
                x1: d.x1 / scale,
                y1: d.y1 / scale,
                x2: d.x2 / scale,
                y2: d.y2 / scale,
              ))
          .toList();

  final kept = _nonMaxSuppression(normalized, options);
  return _crossClassSuppress(kept, options);
}

double _coordinateScale(Float32List data, int rows, int stride, List<int> coordinateColumns, int inputSize) {
  var maxValue = 0.0;
  for (var i = 0; i < rows; i++) {
    for (final c in coordinateColumns) {
      maxValue = math.max(maxValue, data[i * stride + c]);
    }
  }
  return maxValue > 2 ? inputSize.toDouble() : 1.0;
}

List<Detection> _sortAndCap(List<Detection> detections, int max) {
  detections.sort((a, b) => b.score.compareTo(a.score));
  return detections.length > max ? detections.sublist(0, max) : detections;
}

/// Standard per-class non-maximum suppression.
List<Detection> _nonMaxSuppression(List<Detection> detections, YoloDecoderOptions options) {
  final sorted = _sortAndCap(List.of(detections), options.maxDetections * 10);
  final kept = <Detection>[];
  for (final candidate in sorted) {
    final overlaps = kept.any((k) =>
        k.classIndex == candidate.classIndex &&
        k.iou(candidate) > options.iouThreshold);
    if (!overlaps) kept.add(candidate);
    if (kept.length >= options.maxDetections) break;
  }
  return kept;
}

/// Removes near-identical boxes that were given different product classes.
List<Detection> _crossClassSuppress(List<Detection> detections, YoloDecoderOptions options) {
  final kept = <Detection>[];
  for (final candidate in detections) {
    final duplicate = kept.any((k) =>
        k.classIndex != candidate.classIndex &&
        k.iou(candidate) > options.crossClassIouThreshold);
    if (!duplicate) kept.add(candidate);
  }
  return kept;
}

/// Converts a quantized (int8/uint8) output to floats.
Float32List dequantize(List<int> values, double scale, int zeroPoint) {
  final out = Float32List(values.length);
  for (var i = 0; i < values.length; i++) {
    out[i] = (values[i] - zeroPoint) * scale;
  }
  return out;
}
