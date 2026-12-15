import '../live_service.dart';
import '../restock_recognition_service.dart';
import 'scan_from_detections.dart';
import 'yolo_decoder.dart';

/// Turns what the trained model saw into a restock result: one line per
/// store product, counted. A model label that matches none of the store's
/// products (for example another brand the model knows) is listed under
/// "Not in your products" and nothing is added for it.
RestockResult restockFromDetections(
  List<Detection> detections,
  List<String> labels,
  List<LiveStockItem> catalog,
) {
  if (detections.isEmpty) {
    return const RestockResult(
      items: [],
      unmatched: [],
      photoIssue: 'None of the products your model was trained on were found in this photo.',
    );
  }
  final byClass = <int, List<Detection>>{};
  for (final d in detections) {
    byClass.putIfAbsent(d.classIndex, () => []).add(d);
  }
  final products = [for (final p in catalog) (id: p.id, name: p.name)];
  final items = <String, RestockItem>{};
  final unmatched = <RestockUnmatched>[];

  for (final classIndex in byClass.keys.toList()..sort()) {
    final group = byClass[classIndex]!;
    final label = classIndex < labels.length ? labels[classIndex] : 'Product ${classIndex + 1}';
    final average = group.fold<double>(0, (sum, d) => sum + d.score) / group.length;
    final confidence = confidenceFor(average);
    final note = confidence == 'low' ? 'Some of these were hard to see. Please check the count.' : null;
    final product = matchLabel(label, products);
    if (product == null) {
      unmatched.add(RestockUnmatched(label: label, quantity: group.length, confidence: confidence, note: note));
      continue;
    }
    // Two model labels can stand for the same product.
    final earlier = items[product.id];
    items[product.id] = RestockItem(
      productId: product.id,
      productName: product.name,
      quantity: group.length + (earlier?.quantity ?? 0),
      confidence: earlier == null ? confidence : (earlier.confidence == 'low' ? 'low' : confidence),
      note: note ?? earlier?.note,
    );
  }
  return RestockResult(items: items.values.toList(), unmatched: unmatched);
}
