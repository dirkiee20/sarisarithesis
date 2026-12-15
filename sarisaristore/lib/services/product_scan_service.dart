import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/api_client.dart';
import '../data/models/product_model.dart';
import 'on_device/on_device_stock_recognizer.dart';
import 'stock_recognition_service.dart';

/// Product details read from a photo of its packaging.
class ScannedProduct {
  final String name;
  final String? brand;
  final String? size;

  /// One of the categories the app sent, or null when none fit.
  final String? category;

  /// The service's own idea of a category when none of the app's fit.
  final String? suggestedCategory;
  final String? description;
  final String? barcode;

  /// Units of the product visible in the photo (0 when it could not count).
  final int quantity;
  final String confidence;

  /// Suggested retail price printed on the pack, in pesos; null when none is
  /// printed. Never an estimate.
  final double? srp;

  const ScannedProduct({
    required this.name,
    this.brand,
    this.size,
    this.category,
    this.suggestedCategory,
    this.description,
    this.barcode,
    this.quantity = 0,
    this.confidence = 'medium',
    this.srp,
  });

  factory ScannedProduct.fromJson(Map<String, dynamic> json) => ScannedProduct(
        name: json['name']?.toString() ?? '',
        brand: json['brand']?.toString(),
        size: json['size']?.toString(),
        category: json['category']?.toString(),
        suggestedCategory: json['suggestedCategory']?.toString(),
        description: json['description']?.toString(),
        barcode: json['barcode']?.toString(),
        quantity: (json['quantity'] as num?)?.toInt() ?? 0,
        confidence: json['confidence']?.toString() ?? 'medium',
        srp: _positive(json['srp']),
      );

  static double? _positive(Object? value) {
    final n = value is num ? value.toDouble() : double.tryParse(value?.toString() ?? '');
    return n != null && n.isFinite && n > 0 ? n : null;
  }
}

class ProductScanResult {
  /// Null when no product could be read from the photo.
  final ScannedProduct? product;

  /// A product the store already has that looks like the same one.
  final ProductModel? existing;
  final String? photoIssue;
  final int scansUsed;
  final int? scanLimit;

  /// True when read by the trained model on the phone (offline, no scan used).
  final bool onDevice;

  const ProductScanResult({
    required this.product,
    this.existing,
    this.photoIssue,
    this.scansUsed = 0,
    this.scanLimit,
    this.onDevice = false,
  });
}

/// Reads a new product's packaging from a photo, to fill in Add product.
abstract class ProductScanner {
  Future<ProductScanResult> scan({
    required Uint8List imageBytes,
    required String mediaType,
    required List<String> categories,
    required List<ProductModel> catalog,
  });
}

/// "Scan product": sends the photo, the category list and the product list
/// to the backend, which reads the packaging. Counts as one photo scan.
class ProductScanService implements ProductScanner {
  static const Duration _timeout = Duration(seconds: 90);

  @override
  Future<ProductScanResult> scan({
    required Uint8List imageBytes,
    required String mediaType,
    required List<String> categories,
    required List<ProductModel> catalog,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString('auth_token');
    if (token == null || token.isEmpty) {
      throw const StockRecognitionException(
        'Sign in to your store account to scan products.',
      );
    }

    final products = catalog.where((p) => p.id != null).toList();
    final byId = {for (final p in products) p.id!: p};

    try {
      final response = await apiClient.post(
        '/stock-recognition/product',
        data: {
          'image': base64Encode(imageBytes),
          'mediaType': mediaType,
          'categories': categories,
          'catalog': products
              .map((p) => {
                    'ref': p.id.toString(),
                    'name': p.name,
                    'category': p.category,
                  })
              .toList(),
        },
        options: Options(sendTimeout: _timeout, receiveTimeout: _timeout),
      );

      final data = Map<String, dynamic>.from(response.data as Map);
      final rawProduct = data['product'];
      final product = rawProduct is Map
          ? ScannedProduct.fromJson(Map<String, dynamic>.from(rawProduct))
          : null;
      final rawExisting = data['existing'];
      final existingId = rawExisting is Map
          ? int.tryParse(rawExisting['ref']?.toString() ?? '')
          : null;
      final usage = Map<String, dynamic>.from(data['usage'] as Map? ?? {});

      return ProductScanResult(
        product: product == null || product.name.trim().isEmpty ? null : product,
        existing: existingId == null ? null : byId[existingId],
        photoIssue: data['photoIssue']?.toString(),
        scansUsed: (usage['used'] as num?)?.toInt() ?? 0,
        scanLimit: (usage['limit'] as num?)?.toInt(),
      );
    } on DioException catch (e) {
      throw friendlyRecognitionError(e, feature: 'Scan product');
    }
  }
}

/// Scan product with the store's own trained model (see ml/README.md): finds
/// which trained product is in the photo and counts it, on the phone. Free
/// and offline, but it only knows the products it was trained on and cannot
/// read a category, barcode or description.
class OnDeviceProductScanner implements ProductScanner {
  final StockRecognizer recognizer;

  OnDeviceProductScanner(this.recognizer);

  @override
  Future<ProductScanResult> scan({
    required Uint8List imageBytes,
    required String mediaType,
    required List<String> categories,
    required List<ProductModel> catalog,
  }) async {
    final result = await recognizer.recognize(
      imageBytes: imageBytes,
      mediaType: mediaType,
      catalog: catalog,
    );
    final byId = {for (final p in catalog) if (p.id != null) p.id!: p};
    final kinds = result.unmatched.length + result.items.length;
    final more = kinds > 1;

    // Add product is for products the store does not sell yet, so a trained
    // product that is not in the list comes first; most units wins.
    if (result.unmatched.isNotEmpty) {
      final pick = [...result.unmatched]..sort((a, b) => b.quantity.compareTo(a.quantity));
      final top = pick.first;
      return ProductScanResult(
        product: ScannedProduct(name: top.label, quantity: top.quantity, confidence: top.confidence),
        photoIssue: more ? _morePhotoIssue(top.label) : null,
        onDevice: true,
      );
    }
    if (result.items.isNotEmpty) {
      final pick = [...result.items]..sort((a, b) => b.quantity.compareTo(a.quantity));
      final top = pick.first;
      final existing = byId[top.productId];
      return ProductScanResult(
        product: ScannedProduct(
          name: top.productName,
          category: categories.contains(existing?.category) ? existing?.category : null,
          barcode: existing?.barcode,
          quantity: top.quantity,
          confidence: top.confidence,
        ),
        existing: existing,
        photoIssue: more ? _morePhotoIssue(top.productName) : null,
        onDevice: true,
      );
    }
    return ProductScanResult(
      product: null,
      photoIssue: result.photoIssue ??
          'None of the products your model was trained on were found in this photo.',
      onDevice: true,
    );
  }

  static String _morePhotoIssue(String name) =>
      'The photo has more than one product; this is $name. Photograph one product at a time.';
}

/// Scan product with the trained model first. When the model finds none of
/// its products, the photo goes to the cloud, which can read any packaging.
/// Offline, or when the cloud can't read it, the model's answer stands.
class ModelThenCloudProductScanner implements ProductScanner {
  final ProductScanner model;
  final ProductScanner cloud;

  ModelThenCloudProductScanner({required this.model, required this.cloud});

  @override
  Future<ProductScanResult> scan({
    required Uint8List imageBytes,
    required String mediaType,
    required List<String> categories,
    required List<ProductModel> catalog,
  }) async {
    final local = await model.scan(
      imageBytes: imageBytes,
      mediaType: mediaType,
      categories: categories,
      catalog: catalog,
    );
    if (local.product != null) return local;
    try {
      return await cloud.scan(
        imageBytes: imageBytes,
        mediaType: mediaType,
        categories: categories,
        catalog: catalog,
      );
    } on StockRecognitionException {
      return local;
    }
  }
}

/// Uses the trained model on the phone when one is bundled, with the cloud
/// for photos it doesn't know; otherwise only the cloud (which needs an AI key
/// on the server and uses a photo scan).
Future<ProductScanner> resolveProductScanner() async {
  final model = await bundledOnDeviceRecognizer();
  if (model != null) {
    return ModelThenCloudProductScanner(model: OnDeviceProductScanner(model), cloud: ProductScanService());
  }
  return ProductScanService();
}
