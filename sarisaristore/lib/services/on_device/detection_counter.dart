import '../../data/models/product_model.dart';
import '../stock_recognition_service.dart';
import 'yolo_decoder.dart';

String normalizeLabel(String value) => value
    .toLowerCase()
    .replaceAll(RegExp(r'[^a-z0-9]+'), ' ')
    .trim()
    .replaceAll(RegExp(r'\s+'), ' ');

/// Finds the store product for a model class label. A label matches when it
/// equals the product's barcode or its name (ignoring case and punctuation),
/// or, failing that, when exactly one product name contains it.
ProductModel? matchLabelToProduct(String label, List<ProductModel> products) {
  final key = normalizeLabel(label);
  if (key.isEmpty) return null;

  for (final p in products) {
    final barcode = p.barcode?.trim();
    if (barcode != null && barcode.isNotEmpty && barcode == label.trim()) return p;
  }
  for (final p in products) {
    if (normalizeLabel(p.name) == key) return p;
  }
  final partial = products.where((p) {
    final name = normalizeLabel(p.name);
    return name.contains(key) || key.contains(name);
  }).toList();
  return partial.length == 1 ? partial.single : null;
}

String confidenceFor(double averageScore) {
  if (averageScore >= 0.7) return 'high';
  if (averageScore >= 0.5) return 'medium';
  return 'low';
}

/// Counts detections per class and maps each class to a store product.
StockRecognitionResult countDetections(
  List<Detection> detections,
  List<String> labels,
  List<ProductModel> catalog,
) {
  final byClass = <int, List<Detection>>{};
  for (final d in detections) {
    byClass.putIfAbsent(d.classIndex, () => []).add(d);
  }

  final products = catalog.where((p) => p.id != null).toList();
  final matched = <int, RecognizedStockItem>{};
  final unmatched = <UnmatchedStockItem>[];

  final classes = byClass.keys.toList()..sort();
  for (final classIndex in classes) {
    final group = byClass[classIndex]!;
    final label = classIndex < labels.length ? labels[classIndex] : 'Class $classIndex';
    final average = group.fold<double>(0, (sum, d) => sum + d.score) / group.length;
    final confidence = confidenceFor(average);
    final note = confidence == 'low'
        ? 'Some of these were hard to see. Please check the count.'
        : null;
    final product = matchLabelToProduct(label, products);

    if (product == null) {
      unmatched.add(UnmatchedStockItem(
        label: label,
        quantity: group.length,
        confidence: confidence,
        note: note,
      ));
      continue;
    }

    // Two classes can map to the same product (e.g. front and back labels).
    final existing = matched[product.id!];
    matched[product.id!] = RecognizedStockItem(
      productId: product.id!,
      productName: product.name,
      label: label,
      quantity: group.length + (existing?.quantity ?? 0),
      confidence: existing == null || _rank(confidence) < _rank(existing.confidence)
          ? confidence
          : existing.confidence,
      note: note ?? existing?.note,
    );
  }

  return StockRecognitionResult(
    items: matched.values.toList(),
    unmatched: unmatched,
    photoIssue: detections.isEmpty
        ? 'No products were detected. Try a closer, well-lit photo with the labels facing the camera.'
        : null,
    scansUsed: 0,
    scanLimit: null,
    onDevice: true,
  );
}

int _rank(String confidence) =>
    const {'low': 0, 'medium': 1, 'high': 2}[confidence] ?? 1;
