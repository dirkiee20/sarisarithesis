import 'dart:async';

import '../data/repositories/product_repository.dart';
import '../data/repositories/stock_adjustment_repository.dart';
import '../data/models/product_model.dart';
import '../data/models/stock_adjustment_model.dart';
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

    final result = await _productRepository.updateProduct(product);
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
    final result = await _productRepository.deleteProduct(id);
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
}
