import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/api_client.dart';
import '../data/models/product_model.dart';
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
      );
}

class ProductScanResult {
  /// Null when no product could be read from the photo.
  final ScannedProduct? product;

  /// A product the store already has that looks like the same one.
  final ProductModel? existing;
  final String? photoIssue;
  final int scansUsed;
  final int? scanLimit;

  const ProductScanResult({
    required this.product,
    this.existing,
    this.photoIssue,
    this.scansUsed = 0,
    this.scanLimit,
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
