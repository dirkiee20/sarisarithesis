import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import 'api_client.dart';
import 'live_service.dart';
import 'on_device/product_detector.dart';
import 'on_device/restock_from_detections.dart';
import 'owner_data_service.dart';

/// A product from the store's list found in a restock photo.
class RestockItem {
  const RestockItem({
    required this.productId,
    required this.productName,
    required this.quantity,
    this.confidence = 'medium',
    this.note,
  });

  final String productId;
  final String productName;
  final int quantity;
  final String confidence;
  final String? note;
}

/// Something in the photo that is not in the store's list yet.
class RestockUnmatched {
  const RestockUnmatched({
    required this.label,
    required this.quantity,
    this.confidence = 'medium',
    this.note,
  });

  final String label;
  final int quantity;
  final String confidence;
  final String? note;
}

class RestockResult {
  const RestockResult({
    required this.items,
    required this.unmatched,
    this.photoIssue,
    this.scansUsed = 0,
    this.scanLimit,
  });

  final List<RestockItem> items;
  final List<RestockUnmatched> unmatched;
  final String? photoIssue;
  final int scansUsed;
  final int? scanLimit;
}

class RestockRecognitionException implements Exception {
  const RestockRecognitionException(this.message, {this.upgradeRequired = false});
  final String message;
  final bool upgradeRequired;

  @override
  String toString() => message;
}

/// Restock by photo. The store's trained model on the phone counts the
/// products first (free, offline). When it finds none of the products it was
/// trained on, the server finds and counts them instead, if the phone is
/// online; each server scan counts as one of the month's photo scans (Pro and
/// Enterprise), the same allowance the cashier app uses. Offline, nothing the
/// model doesn't know is added.
class RestockRecognitionService {
  const RestockRecognitionService({this.detector = bundledProductDetector});

  /// Finds the on-phone model; returns null when there is none.
  final Future<ProductDetector?> Function() detector;

  static const _timeout = Duration(seconds: 90);

  Future<RestockResult> recognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<LiveStockItem> catalog,
  }) async {
    ProductDetector? model;
    try {
      model = await detector();
    } catch (_) {
      model = null;
    }
    if (model == null) {
      return cloudRecognize(imageBytes: imageBytes, mediaType: mediaType, catalog: catalog);
    }

    RestockResult local;
    try {
      local = restockFromDetections(await model.detect(imageBytes), model.labels, catalog);
    } catch (e) {
      throw RestockRecognitionException('The product model on this phone could not read the photo: $e');
    }
    if (local.items.isNotEmpty || local.unmatched.isNotEmpty) return local;

    // None of the trained products: let the server look, if it can.
    try {
      return await cloudRecognize(imageBytes: imageBytes, mediaType: mediaType, catalog: catalog);
    } on RestockRecognitionException {
      return local;
    }
  }

  /// Server-side recognition of the photo.
  Future<RestockResult> cloudRecognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<LiveStockItem> catalog,
  }) async {
    final byId = {for (final p in catalog) p.id: p};
    try {
      final response = await apiClient.post(
        '/stock-recognition',
        data: {
          'image': base64Encode(imageBytes),
          'mediaType': mediaType,
          'catalog': [
            for (final p in catalog) {'ref': p.id, 'name': p.name, 'category': p.category},
          ],
        },
        options: Options(sendTimeout: _timeout, receiveTimeout: _timeout),
      );
      final data = Map<String, dynamic>.from(response.data as Map);
      final items = <RestockItem>[];
      for (final raw in (data['items'] as List? ?? const [])) {
        final item = Map<String, dynamic>.from(raw as Map);
        final product = byId[item['ref']?.toString()];
        final quantity = (item['quantity'] as num?)?.toInt() ?? 0;
        if (product == null || quantity <= 0) continue;
        items.add(RestockItem(
          productId: product.id,
          productName: product.name,
          quantity: quantity,
          confidence: item['confidence']?.toString() ?? 'medium',
          note: item['note']?.toString(),
        ));
      }
      final unmatched = (data['unmatched'] as List? ?? const [])
          .map((raw) => Map<String, dynamic>.from(raw as Map))
          .map((item) => RestockUnmatched(
                label: item['label']?.toString() ?? 'Unknown item',
                quantity: (item['quantity'] as num?)?.toInt() ?? 0,
                confidence: item['confidence']?.toString() ?? 'medium',
                note: item['note']?.toString(),
              ))
          .where((item) => item.quantity > 0)
          .toList();
      final usage = Map<String, dynamic>.from(data['usage'] as Map? ?? {});
      return RestockResult(
        items: items,
        unmatched: unmatched,
        photoIssue: data['photoIssue']?.toString(),
        scansUsed: (usage['used'] as num?)?.toInt() ?? 0,
        scanLimit: (usage['limit'] as num?)?.toInt(),
      );
    } on DioException catch (e) {
      final status = e.response?.statusCode;
      if (status == 402) {
        throw RestockRecognitionException(
          OwnerDataService.errorMessage(e, fallback: 'Restock by photo is included in the Pro and Enterprise plans.'),
          upgradeRequired: true,
        );
      }
      if (status == 404) {
        throw const RestockRecognitionException('Restock by photo is not available on this server.');
      }
      if (e.type == DioExceptionType.sendTimeout || e.type == DioExceptionType.receiveTimeout) {
        throw const RestockRecognitionException('The photo is taking too long to process. Please try again.');
      }
      throw RestockRecognitionException(
        OwnerDataService.errorMessage(e, fallback: 'Could not read the photo right now. Please try again.'),
      );
    }
  }
}
