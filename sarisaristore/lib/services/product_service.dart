import 'dart:async';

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

    final result = await _productRepository.createProduct(product);
    await _shareProduct(result, initialStock: product.stock);
    unawaited(_summarySyncService.syncToday());
    return result;
  }

  /// Update product
  Future<int> updateProduct(ProductModel product) async {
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
    final result = await _productRepository.updateProduct(product);
    await _shareProduct(product.id!);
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
    final db = await DatabaseHelper.instance.database;
    final row = (await db.query('products', where: 'id = ?', whereArgs: [id], limit: 1)).firstOrNull;
    final result = await _productRepository.deleteProduct(id);
    if (row != null) await _shareProduct(id, deletedRow: row);
    unawaited(_summarySyncService.syncToday());
    return result;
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
  Future<void> _shareProduct(int productId, {int? initialStock, Map<String, Object?>? deletedRow}) async {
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
        Outbox.productPayload({...row, 'server_id': serverId}, initialStock: initialStock),
        branchKey: live.branchKey,
      );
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
