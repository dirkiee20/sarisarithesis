import '../core/product_defaults.dart';
import '../core/staff_role.dart';
import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:image_picker/image_picker.dart' show XFile;

import '../data/repositories/product_repository.dart';
import '../data/repositories/stock_adjustment_repository.dart';
import '../data/models/product_model.dart';
import '../data/models/stock_adjustment_model.dart';
import '../data/database/database_helper.dart';
import 'live/live_sync_service.dart';
import 'plan_service.dart';
import 'summary_sync_service.dart';

/// Thrown when an action is outside the store's subscription plan.
class PlanLimitException implements Exception {
  final String message;
  const PlanLimitException(this.message);

  @override
  String toString() => message;
}

/// Service for Product business logic
class ProductService {
  final ProductRepository _productRepository = ProductRepository();
  final StockAdjustmentRepository _stockAdjustmentRepository =
      StockAdjustmentRepository();
  final SummarySyncService _summarySyncService = SummarySyncService();

  /// Create a new product
  Future<int> createProduct(ProductModel product) async {
    StaffRole.require('products');
    // Validate product data
    if (product.name.isEmpty) {
      throw Exception('Product name is required');
    }
    if (product.costPrice <= 0) {
      throw Exception('Cost price must be greater than 0');
    }
    if (product.sellingPrice <= 0) {
      throw Exception('Selling price must be greater than 0');
    }
    if (product.sellingPrice < product.costPrice) {
      throw Exception('Selling price should be higher than cost price');
    }
    if (product.stock < 0) {
      throw Exception('Stock cannot be negative');
    }

    final plan = await PlanService().cached();
    final maxProducts = plan?.maxProducts;
    if (maxProducts != null &&
        await _productRepository.getProductCount() >= maxProducts) {
      throw PlanLimitException(
        'The ${plan!.name} plan allows up to $maxProducts products. '
        'Upgrade to Pro for unlimited products.',
      );
    }

    final code = product.barcode?.trim();
    if (code != null && code.isNotEmpty && await getProductByBarcode(code) != null) {
      throw Exception('Another product already uses this barcode.');
    }
    final result = await _productRepository.createProduct(product.copyWith(
        barcode: code == null || code.isEmpty ? internalBarcode() : code));
    await _shareProduct(result, initialStock: product.stock);
    await _shareImage(result, product.imagePath);
    unawaited(_summarySyncService.syncToday());
    return result;
  }

  /// Update product
  ///
  /// [priceScope] says where a changed selling price applies for a store
  /// that syncs: 'branch' (this branch only) or 'store' (every branch).
  Future<int> updateProduct(ProductModel product, {String? priceScope}) async {
    StaffRole.require('products');
    if (product.id == null) {
      throw Exception('Product ID is required for update');
    }

    // Validate product data
    if (product.name.isEmpty) {
      throw Exception('Product name is required');
    }
    if (product.costPrice <= 0) {
      throw Exception('Cost price must be greater than 0');
    }
    if (product.sellingPrice <= 0) {
      throw Exception('Selling price must be greater than 0');
    }
    if (product.sellingPrice < product.costPrice) {
      throw Exception('Selling price should be higher than cost price');
    }

    final before = await _productRepository.getProductById(product.id!);
    if(before!=null && before.stock!=product.stock)StaffRole.require('stock');
    final result = await _productRepository.updateProduct(product);
    final priceChanged = before != null && before.sellingPrice != product.sellingPrice;
    final scope = priceChanged ? priceScope : null;
    if (scope == 'store') {
      // Every branch sells at this price now, this one included.
      final db = await DatabaseHelper.instance.database;
      await db.update('products', {'store_price': null}, where: 'id = ?', whereArgs: [product.id]);
    } else if (scope == 'branch') {
      final db = await DatabaseHelper.instance.database;
      await db.rawUpdate(
        'UPDATE products SET store_price = COALESCE(store_price, ?) WHERE id = ?',
        [before!.sellingPrice, product.id],
      );
    }
    await _shareProduct(product.id!, priceScope: scope);
    if (product.imagePath != before?.imagePath) await _shareImage(product.id!, product.imagePath);
    if (before != null && before.stock != product.stock) {
      await _shareStockChange(product.id!, product.stock - before.stock, 'adjustment', reference: 'Edited product');
    }
    unawaited(_summarySyncService.syncToday());
    return result;
  }

  /// Adjust product stock with history tracking
  Future<void> adjustStock(
    int productId,
    int newStock,
    String reason, {
    String? notes,
  }) async {
    StaffRole.require('stock');
    final product = await _productRepository.getProductById(productId);
    if (product == null) {
      throw Exception('Product not found');
    }

    final previousStock = product.stock;
    final adjustment = newStock - previousStock;

    // Ignore if there is no actual change in stock
    if (adjustment == 0) return;

    await _productRepository.updateProductStock(productId, newStock);
    await _stockAdjustmentRepository.createStockAdjustment(
      StockAdjustmentModel(
        productId: productId,
        productName: product.name,
        previousStock: previousStock,
        newStock: newStock,
        reason: reason,
        notes: notes,
      ),
    );
    await _shareStockChange(productId, adjustment, reason, reference: notes);
    unawaited(_summarySyncService.syncToday());
  }

  /// Adds stock to several products at once (e.g. from a restock photo) and
  /// records a stock adjustment for each. Syncs to the cloud once at the end.
  Future<int> addStockBatch(
    Map<int, int> quantities, {
    required String reason,
    String? notes,
  }) async {
    StaffRole.require('stock');
    var unitsAdded = 0;
    for (final entry in quantities.entries) {
      if (entry.value <= 0) continue;
      final product = await _productRepository.getProductById(entry.key);
      if (product == null) continue;

      final newStock = product.stock + entry.value;
      await _productRepository.updateProductStock(entry.key, newStock);
      await _stockAdjustmentRepository.createStockAdjustment(
        StockAdjustmentModel(
          productId: entry.key,
          productName: product.name,
          previousStock: product.stock,
          newStock: newStock,
          reason: reason,
          notes: notes,
        ),
      );
      await _shareStockChange(entry.key, entry.value, 'restock', reference: notes ?? reason);
      unitsAdded += entry.value;
    }
    if (unitsAdded > 0) unawaited(_summarySyncService.syncToday());
    return unitsAdded;
  }

  /// Get all products
  Future<List<ProductModel>> getAllProducts() async {
    return await _productRepository.getAllProducts();
  }

  /// Get product by ID
  Future<ProductModel?> getProductById(int id) async {
    return await _productRepository.getProductById(id);
  }

  /// Get product by barcode
  Future<ProductModel?> getProductByBarcode(String barcode) async {
    return await _productRepository.getProductByBarcode(barcode);
  }

  /// Get products by category
  Future<List<ProductModel>> getProductsByCategory(String category) async {
    return await _productRepository.getProductsByCategory(category);
  }

  /// Search products
  Future<List<ProductModel>> searchProducts(String query) async {
    return await _productRepository.searchProducts(query);
  }

  /// Get low stock products
  Future<List<ProductModel>> getLowStockProducts({int threshold = 10}) async {
    return await _productRepository.getLowStockProducts(threshold: threshold);
  }

  /// Delete product
  Future<int> deleteProduct(int id) async {
    StaffRole.require('products');
    final db = await DatabaseHelper.instance.database;
    final row = (await db.query('products', where: 'id = ?', whereArgs: [id], limit: 1)).firstOrNull;
    final result = await _productRepository.deleteProduct(id);
    if (row != null) await _shareProduct(id, deletedRow: row);
    unawaited(_summarySyncService.syncToday());
    return result;
  }

  /// Stops selling a product in this branch only: it leaves this phone and
  /// the branch's other phones, while other branches keep selling it. On a
  /// phone that does not sync, this is the same as [deleteProduct].
  Future<void> removeFromBranch(int id) async {
    StaffRole.require('products');
    final live = await LiveContext.load();
    final db = await DatabaseHelper.instance.database;
    final row = (await db.query('products', where: 'id = ?', whereArgs: [id], limit: 1)).firstOrNull;
    final serverId = row?['server_id'] as String?;
    if (live == null || serverId == null || serverId.isEmpty) {
      await deleteProduct(id);
      return;
    }
    await db.transaction((txn) async {
      await txn.delete('products', where: 'id = ?', whereArgs: [id]);
      await Outbox.addBranchRemoval(txn, serverId, branchKey: live.branchKey);
    });
    LiveSyncService.instance.kick();
    unawaited(_summarySyncService.syncToday());
  }

  /// The store's price when this branch sells [id] at its own price, else
  /// null (the branch uses the store price).
  Future<double?> storePriceIfBranchPriced(int id) async {
    final db = await DatabaseHelper.instance.database;
    final row = (await db.query('products',
            columns: ['selling_price', 'store_price'], where: 'id = ?', whereArgs: [id], limit: 1))
        .firstOrNull;
    final store = (row?['store_price'] as num?)?.toDouble();
    final selling = (row?['selling_price'] as num?)?.toDouble();
    if (store == null || selling == null || (store - selling).abs() < 0.005) return null;
    return store;
  }

  /// Get product count
  Future<int> getProductCount() async {
    return await _productRepository.getProductCount();
  }

  /// Get product count by category
  Future<int> getProductCountByCategory(String category) async {
    return await _productRepository.getProductCountByCategory(category);
  }

  // ── Sharing changes with the branch's other phones ─────────────────────

  static String _reasonFor(String reason) {
    final r = reason.toLowerCase();
    if (r.contains('restock') || r.contains('deliver') || r.contains('purchase') || r.contains('photo')) return 'restock';
    if (r.contains('damage')) return 'damaged';
    if (r.contains('expire')) return 'expired';
    if (r.contains('return')) return 'return';
    return 'adjustment';
  }

  /// Queues the product's details (and, for a new product, its starting
  /// stock) for the server.
  Future<void> _shareProduct(
    int productId, {
    int? initialStock,
    Map<String, Object?>? deletedRow,
    String? priceScope,
  }) async {
    final live = await LiveContext.load();
    if (live == null) return;
    final db = await DatabaseHelper.instance.database;
    await db.transaction((txn) async {
      if (deletedRow != null) {
        if (deletedRow['server_id'] == null) return;
        await Outbox.add(txn, 'product', Outbox.productPayload(deletedRow, deleted: true), branchKey: live.branchKey);
        return;
      }
      final serverId = await Outbox.serverIdFor(txn, productId);
      final row = (await txn.query('products', where: 'id = ?', whereArgs: [productId], limit: 1)).first;
      await Outbox.add(
        txn,
        'product',
        Outbox.productPayload({...row, 'server_id': serverId}, initialStock: initialStock, priceScope: priceScope),
        branchKey: live.branchKey,
      );
    });
    LiveSyncService.instance.kick();
  }

  /// Queues a picture picked on this device (a file on a phone, a blob: URL
  /// on the web) so the owner app and the other phones get it. Pictures
  /// that are already online (http) or not JPG/PNG/WebP are left alone.
  Future<void> _shareImage(int productId, String? path) async {
    if (path == null || path.trim().isEmpty || path.startsWith('http')) return;
    final live = await LiveContext.load();
    if (live == null) return;
    final String? dataUrl;
    try {
      dataUrl = productImageDataUrl(await XFile(path).readAsBytes());
    } catch (e) {
      debugPrint('Could not read the product picture: $e');
      return;
    }
    if (dataUrl == null) return;
    final image = dataUrl;
    final db = await DatabaseHelper.instance.database;
    await db.transaction((txn) async {
      await Outbox.addProductImage(txn, productId, image, branchKey: live.branchKey);
    });
    LiveSyncService.instance.kick();
  }

  /// Queues a stock change (+ in, - out) for the server.
  Future<void> _shareStockChange(int productId, int delta, String reason, {String? reference}) async {
    if (delta == 0) return;
    final live = await LiveContext.load();
    if (live == null) return;
    final db = await DatabaseHelper.instance.database;
    await db.transaction((txn) async {
      await Outbox.add(
        txn,
        'movement',
        {
          'id': newLiveId(),
          'productId': await Outbox.serverIdFor(txn, productId),
          'delta': delta,
          'reason': _reasonFor(reason),
          if (reference != null) 'reference': reference,
          'occurredAt': DateTime.now().toIso8601String(),
        },
        branchKey: live.branchKey,
      );
    });
    LiveSyncService.instance.kick();
  }
}

/// The bytes of a JPG, PNG or WebP picture as a data: URL the server takes,
/// or null for another kind of file or one over the server's 2 MB limit.
@visibleForTesting
String? productImageDataUrl(List<int> bytes) {
  bool starts(List<int> sig, [int at = 0]) =>
      bytes.length >= at + sig.length && List.generate(sig.length, (i) => bytes[at + i] == sig[i]).every((b) => b);
  final String mime;
  if (starts(const [0xFF, 0xD8, 0xFF])) {
    mime = 'image/jpeg';
  } else if (starts(const [0x89, 0x50, 0x4E, 0x47])) {
    mime = 'image/png';
  } else if (starts(const [0x52, 0x49, 0x46, 0x46]) && starts(const [0x57, 0x45, 0x42, 0x50], 8)) {
    mime = 'image/webp';
  } else {
    return null;
  }
  if (bytes.isEmpty || bytes.length > 2 * 1024 * 1024) return null;
  return 'data:$mime;base64,${base64Encode(bytes)}';
}
