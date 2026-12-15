import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/api_client.dart';
import '../data/models/product_model.dart';

/// A catalog product found in the photo.
class RecognizedStockItem {
  final int productId;
  final String productName;
  final String label;
  final int quantity;
  final String confidence;
  final String? note;

  const RecognizedStockItem({
    required this.productId,
    required this.productName,
    required this.label,
    required this.quantity,
    required this.confidence,
    this.note,
  });
}

/// Something in the photo that is not in the store's product list.
class UnmatchedStockItem {
  final String label;
  final int quantity;
  final String confidence;
  final String? note;

  const UnmatchedStockItem({
    required this.label,
    required this.quantity,
    required this.confidence,
    this.note,
  });
}

class StockRecognitionResult {
  final List<RecognizedStockItem> items;
  final List<UnmatchedStockItem> unmatched;
  final String? photoIssue;
  final int scansUsed;
  final int? scanLimit;

  /// True when recognized by the model on the phone (offline, no scan used).
  final bool onDevice;

  const StockRecognitionResult({
    required this.items,
    required this.unmatched,
    required this.photoIssue,
    required this.scansUsed,
    required this.scanLimit,
    this.onDevice = false,
  });
}

/// Identifies and counts products in a restock photo.
abstract class StockRecognizer {
  Future<StockRecognitionResult> recognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<ProductModel> catalog,
  });
}

/// A failure with a message that can be shown to the cashier as-is.
class StockRecognitionException implements Exception {
  final String message;
  final bool upgradeRequired;

  const StockRecognitionException(this.message, {this.upgradeRequired = false});

  @override
  String toString() => message;
}

/// Uses the trained model on the phone first. When it finds none of its
/// products in the photo (another brand, or a product it was not trained on),
/// the photo goes to cloud recognition instead. Offline, or when the cloud
/// can't read it, the model's empty result stands, so nothing is added.
class ModelThenCloudRecognizer implements StockRecognizer {
  final StockRecognizer model;
  final StockRecognizer cloud;

  ModelThenCloudRecognizer({required this.model, required this.cloud});

  @override
  Future<StockRecognitionResult> recognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<ProductModel> catalog,
  }) async {
    final local = await model.recognize(imageBytes: imageBytes, mediaType: mediaType, catalog: catalog);
    if (local.items.isNotEmpty || local.unmatched.isNotEmpty) return local;
    try {
      return await cloud.recognize(imageBytes: imageBytes, mediaType: mediaType, catalog: catalog);
    } on StockRecognitionException {
      return local;
    }
  }
}

/// Cloud recognition: sends a restock photo and the store's product list to
/// the backend, which identifies the products in the photo and counts them.
class StockRecognitionService implements StockRecognizer {
  static const Duration _timeout = Duration(seconds: 90);

  @override
  Future<StockRecognitionResult> recognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<ProductModel> catalog,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString('auth_token');
    if (token == null || token.isEmpty) {
      throw const StockRecognitionException(
        'Sign in to your store account to use photo restock.',
      );
    }

    final products = catalog.where((p) => p.id != null).toList();
    final byId = {for (final p in products) p.id!: p};

    try {
      final response = await apiClient.post(
        '/stock-recognition',
        data: {
          'image': base64Encode(imageBytes),
          'mediaType': mediaType,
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
      final items = <RecognizedStockItem>[];
      for (final raw in (data['items'] as List? ?? const [])) {
        final item = Map<String, dynamic>.from(raw as Map);
        final id = int.tryParse(item['ref']?.toString() ?? '');
        final product = id == null ? null : byId[id];
        final quantity = (item['quantity'] as num?)?.toInt() ?? 0;
        if (product == null || quantity <= 0) continue;
        items.add(RecognizedStockItem(
          productId: product.id!,
          productName: product.name,
          label: item['label']?.toString() ?? product.name,
          quantity: quantity,
          confidence: item['confidence']?.toString() ?? 'medium',
          note: item['note']?.toString(),
        ));
      }

      final unmatched = (data['unmatched'] as List? ?? const [])
          .map((raw) => Map<String, dynamic>.from(raw as Map))
          .map((item) => UnmatchedStockItem(
                label: item['label']?.toString() ?? 'Unknown item',
                quantity: (item['quantity'] as num?)?.toInt() ?? 0,
                confidence: item['confidence']?.toString() ?? 'medium',
                note: item['note']?.toString(),
              ))
          .where((item) => item.quantity > 0)
          .toList();

      final usage = Map<String, dynamic>.from(data['usage'] as Map? ?? {});
      return StockRecognitionResult(
        items: items,
        unmatched: unmatched,
        photoIssue: data['photoIssue']?.toString(),
        scansUsed: (usage['used'] as num?)?.toInt() ?? 0,
        scanLimit: (usage['limit'] as num?)?.toInt(),
      );
    } on DioException catch (e) {
      throw _toFriendlyError(e);
    }
  }

  StockRecognitionException _toFriendlyError(DioException e) =>
      friendlyRecognitionError(e, feature: 'Photo restock');
}

/// Turns a failed photo-scan request into a message for the cashier.
StockRecognitionException friendlyRecognitionError(
  DioException e, {
  required String feature,
}) {
  final status = e.response?.statusCode;
  final body = e.response?.data;
  final serverMessage =
      body is Map && body['error'] is String ? body['error'] as String : null;

  if (status == 402) {
    return StockRecognitionException(
      serverMessage ?? '$feature is not included in your plan.',
      upgradeRequired: true,
    );
  }
  if (status != null && serverMessage != null) {
    return StockRecognitionException(serverMessage);
  }
  switch (e.type) {
    case DioExceptionType.connectionTimeout:
    case DioExceptionType.connectionError:
      return StockRecognitionException(
        '$feature needs an internet connection. Check your connection and try again, or enter the details manually.',
      );
    case DioExceptionType.sendTimeout:
    case DioExceptionType.receiveTimeout:
      return const StockRecognitionException(
        'The photo is taking too long to process. Please try again.',
      );
    default:
      return const StockRecognitionException(
        'Could not read the photo right now. Please try again.',
      );
  }
}
