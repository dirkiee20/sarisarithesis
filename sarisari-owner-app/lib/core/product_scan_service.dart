import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import 'api_client.dart';
import 'owner_data_service.dart';

/// Product details read from a photo of the packaging ("Scan product").
class ProductScan {
  ProductScan({
    required this.name,
    this.category,
    this.description,
    this.barcode,
    this.quantity = 0,
    this.confidence = 'medium',
    this.existingName,
    this.photoIssue,
    this.scansUsed = 0,
    this.scanLimit,
  });

  /// Empty when no product could be read.
  final String name;
  final String? category;
  final String? description;
  final String? barcode;
  final int quantity;
  final String confidence;

  /// Name of a product the store already sells that looks like the same one.
  final String? existingName;
  final String? photoIssue;
  final int scansUsed;
  final int? scanLimit;

  bool get found => name.trim().isNotEmpty;

  factory ProductScan.fromJson(Map<String, dynamic> data) {
    final product = data['product'] is Map ? Map<String, dynamic>.from(data['product'] as Map) : const {};
    final existing = data['existing'] is Map ? Map<String, dynamic>.from(data['existing'] as Map) : const {};
    final usage = data['usage'] is Map ? Map<String, dynamic>.from(data['usage'] as Map) : const {};
    String? text(Object? v) {
      final s = v?.toString().trim() ?? '';
      return s.isEmpty ? null : s;
    }

    return ProductScan(
      name: text(product['name']) ?? '',
      category: text(product['category']) ?? text(product['suggestedCategory']),
      description: text(product['description']),
      barcode: text(product['barcode']),
      quantity: (product['quantity'] as num?)?.toInt() ?? 0,
      confidence: text(product['confidence']) ?? 'medium',
      existingName: text(existing['name']),
      photoIssue: text(data['photoIssue']),
      scansUsed: (usage['used'] as num?)?.toInt() ?? 0,
      scanLimit: (usage['limit'] as num?)?.toInt(),
    );
  }
}

class ProductScanException implements Exception {
  const ProductScanException(this.message, {this.upgradeRequired = false});
  final String message;
  final bool upgradeRequired;

  @override
  String toString() => message;
}

/// Sends a product photo to the server, which reads the packaging. Counts as
/// one of the store's monthly photo scans (Pro and Enterprise).
class ProductScanService {
  const ProductScanService();

  static const _timeout = Duration(seconds: 90);

  Future<ProductScan> scan({
    required Uint8List imageBytes,
    required String mediaType,
    required List<String> categories,
    List<({String id, String name})> catalog = const [],
  }) async {
    try {
      final response = await apiClient.post(
        '/stock-recognition/product',
        data: {
          'image': base64Encode(imageBytes),
          'mediaType': mediaType,
          'categories': categories,
          'catalog': [for (final p in catalog) {'ref': p.id, 'name': p.name}],
        },
        options: Options(sendTimeout: _timeout, receiveTimeout: _timeout),
      );
      return ProductScan.fromJson(Map<String, dynamic>.from(response.data as Map));
    } on DioException catch (e) {
      final status = e.response?.statusCode;
      if (status == 402) {
        throw ProductScanException(
          OwnerDataService.errorMessage(e, fallback: 'Scan product is included in the Pro and Enterprise plans.'),
          upgradeRequired: true,
        );
      }
      if (status == 404) {
        throw const ProductScanException('Scan product is not available on this server.');
      }
      if (e.type == DioExceptionType.sendTimeout || e.type == DioExceptionType.receiveTimeout) {
        throw const ProductScanException('The photo is taking too long to process. Please try again.');
      }
      throw ProductScanException(
        OwnerDataService.errorMessage(e, fallback: 'Could not read the photo right now. Please try again.'),
      );
    }
  }
}
