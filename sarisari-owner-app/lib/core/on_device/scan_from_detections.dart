import '../product_scan_service.dart';
import 'yolo_decoder.dart';

String normalizeLabel(String value) =>
    value.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'), ' ').trim().replaceAll(RegExp(r'\s+'), ' ');

/// The store product a model label stands for: same name (ignoring case and
/// punctuation), or, failing that, the only product whose name contains it.
({String id, String name})? matchLabel(String label, List<({String id, String name})> catalog) {
  final key = normalizeLabel(label);
  if (key.isEmpty) return null;
  for (final p in catalog) {
    if (normalizeLabel(p.name) == key) return p;
  }
  final partial = catalog.where((p) {
    final name = normalizeLabel(p.name);
    return name.isNotEmpty && (name.contains(key) || key.contains(name));
  }).toList();
  return partial.length == 1 ? partial.single : null;
}

String confidenceFor(double averageScore) {
  if (averageScore >= 0.7) return 'high';
  if (averageScore >= 0.5) return 'medium';
  return 'low';
}

/// Turns what the trained model saw into a Scan product result. Add product
/// is for products the store does not sell yet, so a product that is not in
/// [catalog] comes first; then the one with the most units.
ProductScan scanFromDetections(
  List<Detection> detections,
  List<String> labels,
  List<({String id, String name})> catalog,
) {
  if (detections.isEmpty) {
    return ProductScan(
      name: '',
      photoIssue: 'None of the products your model was trained on were found in this photo.',
      onDevice: true,
    );
  }
  final byClass = <int, List<Detection>>{};
  for (final d in detections) {
    byClass.putIfAbsent(d.classIndex, () => []).add(d);
  }
  final groups = byClass.entries.map((e) {
    final label = e.key < labels.length ? labels[e.key] : 'Product ${e.key + 1}';
    return (label: label, items: e.value, existing: matchLabel(label, catalog));
  }).toList()
    ..sort((a, b) {
      final newFirst = (a.existing == null ? 0 : 1).compareTo(b.existing == null ? 0 : 1);
      return newFirst != 0 ? newFirst : b.items.length.compareTo(a.items.length);
    });

  final top = groups.first;
  final average = top.items.fold<double>(0, (sum, d) => sum + d.score) / top.items.length;
  return ProductScan(
    name: top.existing?.name ?? top.label,
    quantity: top.items.length,
    confidence: confidenceFor(average),
    existingName: top.existing?.name,
    existingId: top.existing?.id,
    photoIssue: groups.length > 1
        ? 'The photo has more than one product; this is ${top.existing?.name ?? top.label}. Photograph one product at a time.'
        : null,
    onDevice: true,
  );
}
