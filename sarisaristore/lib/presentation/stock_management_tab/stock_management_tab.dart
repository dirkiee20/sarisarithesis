import 'package:flutter/material.dart';

import '../../services/app_settings.dart';
import '../../services/live/live_sync_service.dart';
import 'package:flutter/services.dart';
import 'package:sizer/sizer.dart';

import '../../core/app_export.dart';
import '../../core/responsive.dart';
import '../../widgets/cashier_assistant_bubble.dart';
import '../../widgets/custom_bottom_bar.dart';
import '../../data/models/product_model.dart';
import '../../services/product_service.dart';
import '../../services/file_service.dart';
import '../../services/barcode_scanner_service.dart';
import '../../core/feature_flags.dart';
import '../../core/staff_role.dart';
import '../photo_restock/photo_restock_screen.dart';
import './widgets/stock_adjustment_modal.dart';
import './widgets/stock_filter_chips.dart';
import './widgets/stock_item_card.dart';
import './widgets/stock_search_bar.dart';

class StockManagementTab extends StatefulWidget {
  const StockManagementTab({super.key});

  @override
  State<StockManagementTab> createState() => _StockManagementTabState();
}

class _StockManagementTabState extends State<StockManagementTab>
    with TickerProviderStateMixin {
  String _searchQuery = '';
  String _selectedFilter = 'All';
  String _sortBy = 'name';
  bool _isMultiSelectMode = false;
  bool _isLoading = true;
  final Set<int> _selectedProducts = {};
  late AnimationController _fabAnimationController;
  late Animation<double> _fabAnimation;
  final ProductService _productService = ProductService();

  List<ProductModel> _products = [];

  @override
  void initState() {
    super.initState();
    _fabAnimationController = AnimationController(
      duration: const Duration(milliseconds: 300),
      vsync: this,
    );
    _fabAnimation = Tween<double>(begin: 0.0, end: 1.0).animate(
      CurvedAnimation(parent: _fabAnimationController, curve: Curves.easeInOut),
    );
    _fabAnimationController.forward();
    _loadProducts();
    LiveSyncService.instance.addListener(_onLiveSync);
  }

  @override
  void dispose() {
    LiveSyncService.instance.removeListener(_onLiveSync);
    _fabAnimationController.dispose();
    super.dispose();
  }

  int _liveRevision = LiveSyncService.instance.revision;

  /// Another phone sold or restocked: show the new stock.
  void _onLiveSync() {
    if (!mounted || LiveSyncService.instance.revision == _liveRevision) return;
    _liveRevision = LiveSyncService.instance.revision;
    _loadProducts();
  }

  Future<void> _openPhotoRestock() async {
    final added = await openPhotoRestock(context);
    if (added && mounted) await _loadProducts();
  }

  Future<void> _loadProducts() async {
    setState(() {
      _isLoading = true;
    });

    try {
      final products = await _productService.getAllProducts();
      setState(() {
        _products = products;
        _isLoading = false;
      });
    } catch (e) {
      // Show error message
      setState(() {
        _isLoading = false;
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed to load products: $e'),
            backgroundColor: AppTheme.errorLight,
          ),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final filteredProducts = _getFilteredProducts();
    final filterCounts = _getFilterCounts();

    if (_isLoading) {
      return Scaffold(
        backgroundColor: AppTheme.backgroundLight,
        appBar: AppBar(
          backgroundColor: AppTheme.lightTheme.colorScheme.surface,
          elevation: 0,
          surfaceTintColor: Colors.transparent,
          title: Text(
            'Stock',
            style: GoogleFonts.inter(
              fontSize: 18,
              fontWeight: FontWeight.w700,
              color: AppTheme.textPrimaryLight,
            ),
          ),
        ),
        body: const Center(
          child: CircularProgressIndicator(),
        ),
        bottomNavigationBar: CustomBottomBar(
          currentIndex: 2,
          onTap: (index) {
            switch (index) {
              case 0:
                Navigator.pushReplacementNamed(context, '/products-tab');
                break;
              case 1:
                Navigator.pushReplacementNamed(context, '/analytics-tab');
                break;
              case 2:
                // Already on Stock Management tab
                break;
              case 3:
                Navigator.pushReplacementNamed(context, '/account');
                break;
            }
          },
        ),
      );
    }

    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(
        backgroundColor: AppTheme.lightTheme.colorScheme.surface,
        elevation: 0,
        surfaceTintColor: Colors.transparent,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Stock',
              style: GoogleFonts.inter(
                fontSize: 18,
                fontWeight: FontWeight.w700,
                color: AppTheme.textPrimaryLight,
              ),
            ),
            Text(
              '${filteredProducts.length} product${filteredProducts.length == 1 ? '' : 's'}',
              style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                color: AppTheme.textSecondaryLight,
              ),
            ),
          ],
        ),
        actions: [
          if (_isMultiSelectMode) ...[
            IconButton(
              onPressed: _selectAllProducts,
              icon: CustomIconWidget(
                iconName: 'select_all',
                color: AppTheme.textPrimaryLight,
                size: 24,
              ),
              tooltip: 'Select All',
            ),
            IconButton(
              onPressed: _exitMultiSelectMode,
              icon: CustomIconWidget(
                iconName: 'close',
                color: AppTheme.textPrimaryLight,
                size: 24,
              ),
              tooltip: 'Exit Selection',
            ),
          ] else ...[
            IconButton(
              onPressed: () => _showNotificationSettings(context),
              icon: Stack(
                children: [
                  CustomIconWidget(
                    iconName: 'notifications_outlined',
                    color: AppTheme.textPrimaryLight,
                    size: 24,
                  ),
                  if (_getLowStockCount() > 0)
                    Positioned(
                      right: 0,
                      top: 0,
                      child: Container(
                        width: 8,
                        height: 8,
                        decoration: BoxDecoration(
                          color: AppTheme.errorLight,
                          shape: BoxShape.circle,
                        ),
                      ),
                    ),
                ],
              ),
              tooltip: 'Stock Alerts',
            ),
          ],
        ],
      ),
      body: Column(
        children: [
          // Search and sort bar
          StockSearchBar(
            searchQuery: _searchQuery,
            onSearchChanged: (query) {
              setState(() {
                _searchQuery = query;
              });
            },
            onScanBarcode: _scanBarcode,
            sortBy: _sortBy,
            onSortChanged: (sortBy) {
              setState(() {
                _sortBy = sortBy;
              });
            },
            // A cashier can look at stock but not change it.
            onBulkUpdate: viewOnly ? null : _showBulkUpdateDialog,
            onExportReport: viewOnly ? null : _exportStockReport,
            onLowStockSettings: viewOnly ? null : _showLowStockSettings,
          ),

          // Filter chips
          StockFilterChips(
            selectedFilter: _selectedFilter,
            onFilterChanged: (filter) {
              setState(() {
                _selectedFilter = filter;
              });
            },
            filterCounts: filterCounts,
          ),

          if (viewOnly) const _ViewOnlyNote(),

          // Multi-select toolbar
          if (_isMultiSelectMode && !viewOnly)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
              decoration: BoxDecoration(
                color: AppTheme.primaryLight.withValues(alpha: 0.1),
                border: Border(
                  bottom: BorderSide(color: AppTheme.dividerLight),
                ),
              ),
              child: Row(
                children: [
                  Text(
                    '${_selectedProducts.length} selected',
                    style: AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                      color: AppTheme.primaryLight,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const Spacer(),
                  TextButton.icon(
                    onPressed:
                        _selectedProducts.isNotEmpty ? _bulkStockUpdate : null,
                    icon: CustomIconWidget(
                      iconName: 'edit',
                      color: AppTheme.primaryLight,
                      size: 16,
                    ),
                    label: Text(
                      'Update Stock',
                      style:
                          AppTheme.lightTheme.textTheme.labelMedium?.copyWith(
                        color: AppTheme.primaryLight,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
            ),

          // Product list
          Expanded(
            child: filteredProducts.isEmpty
                ? _buildEmptyState()
                : RefreshIndicator(
                    onRefresh: _refreshStockData,
                    color: AppTheme.primaryLight,
                    // Two across on wide screens (web).
                    child: ResponsiveListView.builder(
                      maxColumns: 2,
                      padding: EdgeInsets.only(bottom: 20.h),
                      itemCount: filteredProducts.length,
                      itemBuilder: (context, index) {
                        final product = filteredProducts[index];
                        final isSelected =
                            _selectedProducts.contains(product.id!);

                        return StockItemCard(
                          product: product,
                          isSelected: isSelected,
                          onTap: viewOnly ? null : () => _handleProductTap(product.id!),
                          onStockAdjustment: viewOnly
                              ? null
                              : () => _showStockAdjustmentModal(product),
                          onReorder: viewOnly ? null : () => _quickCheckout(product),
                        );
                      },
                    ),
                  ),
          ),
        ],
      ),
      floatingActionButtonLocation: FloatingActionButtonLocation.centerFloat,
      floatingActionButton: SizedBox(
        width: MediaQuery.of(context).size.width - 32,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            if (!StaffRole.allows('products')) const Spacer() else
            ScaleTransition(
              scale: _fabAnimation,
              child: FloatingActionButton.extended(
                heroTag: 'stock-add-product',
                onPressed: () =>
                    Navigator.pushNamed(context, '/add-product-screen'),
                backgroundColor: AppTheme.primaryLight,
                foregroundColor: Colors.white,
                icon: CustomIconWidget(
                  iconName: 'add',
                  color: Colors.white,
                  size: 24,
                ),
                label: Text(
                  'Add Product',
                  style: AppTheme.lightTheme.textTheme.labelLarge?.copyWith(
                    color: Colors.white,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
            if (FeatureFlags.photoRestock && !viewOnly) ...[
              const Spacer(),
              ScaleTransition(
                scale: _fabAnimation,
                child: FloatingActionButton(
                  heroTag: 'stock-photo-restock',
                  onPressed: _openPhotoRestock,
                  tooltip: 'Restock by photo',
                  backgroundColor: AppTheme.accentLight,
                  foregroundColor: Colors.white,
                  child: const Icon(Icons.photo_camera),
                ),
              ),
              const SizedBox(width: 10),
            ],
            const CashierAssistantBubble(small: true),
          ],
        ),
      ),
      bottomNavigationBar: CustomBottomBar(
        currentIndex: 2, // Stock Management tab
        onTap: (index) {
          switch (index) {
            case 0:
              Navigator.pushReplacementNamed(context, '/products-tab');
              break;
            case 1:
              Navigator.pushReplacementNamed(context, '/analytics-tab');
              break;
            case 2:
              // Already on Stock Management tab
              break;
            case 3:
              Navigator.pushReplacementNamed(context, '/account');
              break;
          }
        },
      ),
    );
  }

  /// Cashiers see stock levels but can't change them.
  bool get viewOnly => !StaffRole.allows('stock');

  List<ProductModel> _getFilteredProducts() {
    List<ProductModel> filtered = List.from(_products);

    // Apply search filter
    if (_searchQuery.isNotEmpty) {
      filtered = filtered.where((product) {
        final name = product.name.toLowerCase();
        final barcode = (product.barcode ?? '').toLowerCase();
        final category = product.category.toLowerCase();
        final query = _searchQuery.toLowerCase();

        return name.contains(query) ||
            barcode.contains(query) ||
            category.contains(query);
      }).toList();
    }

    // Apply status filter
    if (_selectedFilter != 'All') {
      filtered = filtered.where((product) {
        final status = _getStockStatus(
            product.stock, 10); // Using default reorder level of 10
        return status == _selectedFilter;
      }).toList();
    }

    // Apply sorting
    filtered.sort((a, b) {
      switch (_sortBy) {
        case 'name':
          return a.name.compareTo(b.name);
        case 'stock_low':
          return a.stock.compareTo(b.stock);
        case 'stock_high':
          return b.stock.compareTo(a.stock);
        case 'status':
          final statusA = _getStockStatus(a.stock, 10);
          final statusB = _getStockStatus(b.stock, 10);
          final statusOrder = {
            'Out of Stock': 0,
            'Low Stock': 1,
            'In Stock': 2
          };
          return (statusOrder[statusA] ?? 3)
              .compareTo(statusOrder[statusB] ?? 3);
        case 'category':
          return a.category.compareTo(b.category);
        default:
          return 0;
      }
    });

    return filtered;
  }

  Map<String, int> _getFilterCounts() {
    final counts = <String, int>{
      'All': _products.length,
      'In Stock': 0,
      'Low Stock': 0,
      'Out of Stock': 0,
    };

    for (final product in _products) {
      final status = _getStockStatus(
          product.stock, 10); // Using default reorder level of 10
      counts[status] = (counts[status] ?? 0) + 1;
    }

    return counts;
  }

  String _getStockStatus(int currentStock, int reorderLevel) {
    if (currentStock == 0) return 'Out of Stock';
    if (currentStock <= reorderLevel) return 'Low Stock';
    return 'In Stock';
  }

  int _getLowStockCount() {
    return _products.where((product) {
      return product.stock <= 10; // Using default reorder level of 10
    }).length;
  }

  void _handleProductTap(int productId) {
    if (_isMultiSelectMode) {
      setState(() {
        if (_selectedProducts.contains(productId)) {
          _selectedProducts.remove(productId);
        } else {
          _selectedProducts.add(productId);
        }

        if (_selectedProducts.isEmpty) {
          _isMultiSelectMode = false;
        }
      });
      HapticFeedback.selectionClick();
    } else {
      // Long press to enter multi-select mode
      setState(() {
        _isMultiSelectMode = true;
        _selectedProducts.add(productId);
      });
      HapticFeedback.mediumImpact();
    }
  }

  void _selectAllProducts() {
    setState(() {
      _selectedProducts.clear();
      _selectedProducts.addAll(_getFilteredProducts().map((p) => p.id!));
    });
    HapticFeedback.selectionClick();
  }

  void _exitMultiSelectMode() {
    setState(() {
      _isMultiSelectMode = false;
      _selectedProducts.clear();
    });
  }

  void _showStockAdjustmentModal(ProductModel product) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (context) => Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.of(context).viewInsets.bottom,
        ),
        child: StockAdjustmentModal(
          product: product,
          onStockUpdated: (newStock, reason) async {
            try {
              await _productService.adjustStock(product.id!, newStock, reason);
              await _loadProducts(); // Refresh the list
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text('Stock updated successfully'),
                  backgroundColor: AppTheme.successLight,
                ),
              );
            } catch (e) {
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text('Failed to update stock: $e'),
                  backgroundColor: AppTheme.errorLight,
                ),
              );
            }
          },
        ),
      ),
    );
  }

  void _quickCheckout(ProductModel product) {
    // Navigate to checkout screen with selected product
    Navigator.pushNamed(
      context,
      '/checkout',
      arguments: {
        "id": product.id,
        "name": product.name,
        "category": product.category,
        "stock": product.stock,
        "costPrice": product.costPrice,
        "sellingPrice": product.sellingPrice.toStringAsFixed(2),
        "profitMargin": product.profitMargin,
        "image": product.imagePath ??
            "",
        "semanticLabel": "${product.name} product image",
        "barcode": product.barcode,
        "description": product.description,
        "lastUpdated": product.updatedAt,
      },
    ).then((_) {
      // Refresh products after returning from checkout (purchase completed)
      _loadProducts();
    });
  }

  void _bulkStockUpdate() async {
    if (_selectedProducts.isEmpty) return;

    // Get selected products
    final selectedProducts =
        _products.where((p) => _selectedProducts.contains(p.id)).toList();

    // Show bulk update dialog with options
    showDialog(
      context: context,
      builder: (context) => _BulkStockUpdateDialog(
        selectedProducts: selectedProducts,
        onUpdate: (adjustmentType, value, reason) async {
          Navigator.pop(context); // Close dialog
          await _performBulkStockUpdate(
              selectedProducts, adjustmentType, value, reason);
        },
        onCancel: () => Navigator.pop(context),
      ),
    );
  }

  Future<void> _performBulkStockUpdate(
    List<ProductModel> selectedProducts,
    String adjustmentType,
    int value,
    String reason,
  ) async {
    try {
      int successCount = 0;
      int failCount = 0;

      for (final product in selectedProducts) {
        try {
          int newStock;
          switch (adjustmentType) {
            case 'set':
              newStock = value;
              break;
            case 'add':
              newStock = product.stock + value;
              break;
            case 'subtract':
              newStock = product.stock - value;
              if (newStock < 0) newStock = 0; // Prevent negative stock
              break;
            default:
              continue;
          }

          await _productService.adjustStock(product.id!, newStock, reason);
          successCount++;
        } catch (e) {
          failCount++;
          // Continue with other products even if one fails
        }
      }

      // Exit multi-select mode
      _exitMultiSelectMode();

      // Show results
      if (successCount > 0) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              'Successfully updated $successCount product${successCount == 1 ? '' : 's'}'
              '${failCount > 0 ? ' ($failCount failed)' : ''}',
            ),
            backgroundColor:
                failCount == 0 ? AppTheme.successLight : AppTheme.warningLight,
            duration: const Duration(seconds: 3),
          ),
        );
      }

      if (failCount > 0 && successCount == 0) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
                'Failed to update $failCount product${failCount == 1 ? '' : 's'}'),
            backgroundColor: AppTheme.errorLight,
          ),
        );
      }

      // Refresh the product list
      await _loadProducts();
    } catch (e) {
      _exitMultiSelectMode();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Bulk update failed: $e'),
          backgroundColor: AppTheme.errorLight,
        ),
      );
    }
  }

  void _showBulkUpdateDialog() {
    debugPrint('showBulkUpdateDialog called');
    debugPrint('Context: $context');
    debugPrint('Context mounted: ${context.mounted}');

    debugPrint('Showing bulk update dialog');
    try {
      showDialog(
        context: context,
        builder: (context) {
          debugPrint('Dialog builder called');
          return _BulkStockUpdateDialog(
            selectedProducts: _products, // Allow bulk update for all products
            onUpdate: (adjustmentType, value, reason) async {
              debugPrint(
                  'Bulk update submitted: $adjustmentType, $value, $reason');
              Navigator.pop(context); // Close dialog
              await _performBulkStockUpdate(
                  _products, adjustmentType, value, reason);
            },
            onCancel: () => Navigator.pop(context),
          );
        },
      );
      debugPrint('showDialog completed successfully');
    } catch (e) {
      debugPrint('Error showing bulk update dialog: $e');
    }
  }

  void _exportStockReport() {
    debugPrint('_exportStockReport called');
    debugPrint('Context: $context');
    debugPrint('Context mounted: ${context.mounted}');

    debugPrint('Showing export report dialog');
    try {
      showDialog(
        context: context,
        builder: (context) {
          debugPrint('Export dialog builder called');
          return _ExportReportDialog(
            products: _products,
            filteredProducts: _getFilteredProducts(),
            onExport: (format, includeDetails) async {
              debugPrint('Export submitted: $format, $includeDetails');
              Navigator.pop(context);
              await _performExport(format, includeDetails);
            },
            onCancel: () => Navigator.pop(context),
          );
        },
      );
      debugPrint('showDialog for export completed successfully');
    } catch (e) {
      debugPrint('Error showing export report dialog: $e');
    }
  }

  Future<void> _performExport(String format, bool includeDetails) async {
    try {
      final products = _getFilteredProducts();
      final timestamp = DateTime.now().toIso8601String().split('T')[0];
      final fileName = 'stock_report_$timestamp';

      // Generate report content
      final reportContent = _generateReportContent(products, includeDetails);

      // Save the file
      final filePath = await FileService.saveReportToFile(
        reportContent,
        fileName,
        format,
      );

      if (filePath != null) {
        // Show success dialog with options to share or close
        showDialog(
          context: context,
          builder: (context) => AlertDialog(
            title: Text('Report Saved Successfully'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Report saved to: $filePath',
                  style: AppTheme.lightTheme.textTheme.bodySmall,
                ),
                const SizedBox(height: 10),
                Text(
                  'Report for ${products.length} products (${format.toUpperCase()} format)',
                  style: AppTheme.lightTheme.textTheme.bodyMedium,
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Close'),
              ),
              ElevatedButton.icon(
                onPressed: () async {
                  Navigator.pop(context);
                  try {
                    await FileService.shareFile(
                      filePath,
                      'Stock Report - $timestamp',
                    );
                  } catch (e) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(
                        content: Text('Failed to share report: $e'),
                        backgroundColor: AppTheme.errorLight,
                      ),
                    );
                  }
                },
                icon: CustomIconWidget(
                  iconName: 'share',
                  color: Colors.white,
                  size: 20,
                ),
                label: const Text('Share Report'),
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppTheme.primaryLight,
                  foregroundColor: Colors.white,
                ),
              ),
            ],
          ),
        );
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
                'Failed to save report. Please check storage permissions.'),
            backgroundColor: AppTheme.errorLight,
          ),
        );
      }
    } catch (e) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Failed to generate report: $e'),
          backgroundColor: AppTheme.errorLight,
        ),
      );
    }
  }

  String _generateReportContent(
      List<ProductModel> products, bool includeDetails) {
    final buffer = StringBuffer();

    buffer.writeln('STOCK MANAGEMENT REPORT');
    buffer.writeln('Generated: ${DateTime.now()}');
    buffer.writeln('Total Products: ${products.length}');
    buffer.writeln('');

    buffer.writeln('SUMMARY:');
    final inStock = products.where((p) => p.stock > 10).length;
    final lowStock = products.where((p) => p.stock > 0 && p.stock <= 10).length;
    final outOfStock = products.where((p) => p.stock == 0).length;
    final totalValue =
        products.fold<double>(0, (sum, p) => sum + (p.sellingPrice * p.stock));

    buffer.writeln('  In Stock: $inStock products');
    buffer.writeln('  Low Stock: $lowStock products');
    buffer.writeln('  Out of Stock: $outOfStock products');
    buffer.writeln('  Total Value: ₱${totalValue.toStringAsFixed(2)}');
    buffer.writeln('');

    if (includeDetails) {
      buffer.writeln('PRODUCT DETAILS:');
      buffer.writeln('Name,Category,Stock,Unit Price,Total Value,Status');
      for (final product in products) {
        final status = product.stock == 0
            ? 'Out of Stock'
            : product.stock <= 10
                ? 'Low Stock'
                : 'In Stock';
        final totalValue = product.sellingPrice * product.stock;
        buffer.writeln(
            '"${product.name}","${product.category}",${product.stock},₱${product.sellingPrice.toStringAsFixed(2)},₱${totalValue.toStringAsFixed(2)},"$status"');
      }
    }

    return buffer.toString();
  }

  void _showLowStockSettings() {
    debugPrint('_showLowStockSettings called');
    debugPrint('Context: $context');
    debugPrint('Context mounted: ${context.mounted}');
    debugPrint('Showing low stock settings dialog');
    try {
      showDialog(
        context: context,
        builder: (context) {
          debugPrint('Low stock settings dialog builder called');
          return _LowStockSettingsDialog(
            onSave: (threshold, enableNotifications) async {
              debugPrint(
                  'Low stock settings saved: $threshold, $enableNotifications');
              Navigator.pop(context);
              await _saveLowStockSettings(threshold, enableNotifications);
            },
            onCancel: () => Navigator.pop(context),
          );
        },
      );
      debugPrint('showDialog for low stock settings completed successfully');
    } catch (e) {
      debugPrint('Error showing low stock settings dialog: $e');
    }
  }

  Future<void> _saveLowStockSettings(
      int threshold, bool enableNotifications) async {
    try {
      // The alert switch is saved; the level stays at 10 across the app.
      await AppSettings.instance.setLowStockAlerts(enableNotifications);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
              'Low stock settings updated: Threshold = $threshold, Notifications = ${enableNotifications ? 'Enabled' : 'Disabled'}'),
          backgroundColor: AppTheme.successLight,
        ),
      );

      // Refresh to apply new settings
      await _loadProducts();
    } catch (e) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Failed to save settings: $e'),
          backgroundColor: AppTheme.errorLight,
        ),
      );
    }
  }

  void _scanBarcode() async {
    try {
      final barcodeScanner = BarcodeScannerService();
      final scannedBarcode = await barcodeScanner.scanBarcode(context);

      if (scannedBarcode != null) {
        // Validate barcode
        if (barcodeScanner.isValidBarcode(scannedBarcode)) {
          // Search for product with this barcode
          final matchingProduct = _products.firstWhere(
            (product) => product.barcode == scannedBarcode,
            orElse: () => ProductModel(
              id: -1,
              name: '',
              category: '',
              barcode: '',
              costPrice: 0.0,
              sellingPrice: 0.0,
              stock: 0,
              createdAt: DateTime.now(),
              updatedAt: DateTime.now(),
            ),
          );

          if (matchingProduct.id != -1) {
            // Product found - show product details
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text('Found product: ${matchingProduct.name}'),
                backgroundColor: AppTheme.successLight,
                action: SnackBarAction(
                  label: 'View',
                  textColor: Colors.white,
                  onPressed: () {
                    // Could navigate to product details or highlight the product
                    setState(() {
                      _searchQuery = scannedBarcode;
                    });
                  },
                ),
              ),
            );
          } else {
            // Product not found - offer to add new product
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text('Product not found for barcode: $scannedBarcode'),
                backgroundColor: AppTheme.warningLight,
                action: viewOnly ? null : SnackBarAction(
                  label: 'Add Product',
                  textColor: Colors.white,
                  onPressed: () {
                    // Navigate to add product screen with pre-filled barcode
                    Navigator.pushNamed(
                      context,
                      '/add-product-screen',
                      arguments: {'barcode': scannedBarcode},
                    );
                  },
                ),
              ),
            );
          }
        } else {
          // Invalid barcode format
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text('Invalid barcode format: $scannedBarcode'),
              backgroundColor: AppTheme.errorLight,
            ),
          );
        }
      }
    } catch (e) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Failed to scan barcode: $e'),
          backgroundColor: AppTheme.errorLight,
        ),
      );
    }
  }

  Future<void> _refreshStockData() async {
    try {
      await _loadProducts();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Stock data refreshed'),
          backgroundColor: AppTheme.successLight,
          duration: const Duration(seconds: 2),
        ),
      );
    } catch (e) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Failed to refresh data: $e'),
          backgroundColor: AppTheme.errorLight,
        ),
      );
    }
  }

  void _showNotificationSettings(BuildContext context) {
    debugPrint('_showNotificationSettings called');
    debugPrint('Context: $context');
    debugPrint('Context mounted: ${context.mounted}');
    final lowStockProducts =
        _products.where((product) => product.stock <= 10).toList();
    debugPrint('Low stock products count: ${lowStockProducts.length}');

    try {
      showDialog(
        context: context,
        builder: (context) {
          debugPrint('Notification settings dialog builder called');
          return AlertDialog(
            title: Text(
              'Stock Alerts',
              style: AppTheme.lightTheme.textTheme.titleLarge?.copyWith(
                fontWeight: FontWeight.w600,
              ),
            ),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'You have ${lowStockProducts.length} products that need attention:',
                  style: AppTheme.lightTheme.textTheme.bodyMedium,
                ),
                const SizedBox(height: 10),
                ...lowStockProducts.take(3).map((product) {
                  final status = _getStockStatus(product.stock, 10);
                  return Padding(
                    padding: EdgeInsets.only(bottom: 1.h),
                    child: Row(
                      children: [
                        Container(
                          width: 8,
                          height: 8,
                          decoration: BoxDecoration(
                            color: status == 'Out of Stock'
                                ? AppTheme.errorLight
                                : AppTheme.warningLight,
                            shape: BoxShape.circle,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            '${product.name} (${product.stock} left)',
                            style: AppTheme.lightTheme.textTheme.bodySmall,
                          ),
                        ),
                      ],
                    ),
                  );
                }).toList(),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context),
                child: Text(
                  'Close',
                  style: AppTheme.lightTheme.textTheme.labelLarge?.copyWith(
                    color: AppTheme.textSecondaryLight,
                  ),
                ),
              ),
              ElevatedButton(
                onPressed: () {
                  Navigator.pop(context);
                  setState(() {
                    _selectedFilter = 'Low Stock';
                  });
                },
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppTheme.primaryLight,
                  foregroundColor: Colors.white,
                ),
                child: Text(
                  'View All',
                  style: AppTheme.lightTheme.textTheme.labelLarge?.copyWith(
                    color: Colors.white,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          );
        },
      );
      debugPrint('showDialog for notification settings completed successfully');
    } catch (e) {
      debugPrint('Error showing notification settings dialog: $e');
    }
  }

  Widget _buildEmptyState() {
    final filtering = _searchQuery.isNotEmpty || _selectedFilter != 'All';
    return Center(
      child: Padding(
        padding: EdgeInsets.fromLTRB(8.w, 0, 8.w, 10.h),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.inventory_2_outlined,
                color: AppTheme.textDisabledLight, size: 44),
            const SizedBox(height: 12),
            Text(
              filtering ? 'No matching products' : 'No products yet',
              style: GoogleFonts.inter(
                fontSize: 15,
                fontWeight: FontWeight.w600,
                color: AppTheme.textPrimaryLight,
              ),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 4),
            Text(
              filtering
                  ? 'Try a different search or filter.'
                  : !StaffRole.allows('products')
                      ? 'Your manager or the owner adds products.'
                      : 'Tap Add Product to start your inventory.',
              style: GoogleFonts.inter(
                fontSize: 12.5,
                color: AppTheme.textSecondaryLight,
              ),
              textAlign: TextAlign.center,
            ),
          ],
        ),
      ),
    );
  }

}

/// Tells a cashier that the Stock tab is for looking only.
class _ViewOnlyNote extends StatelessWidget {
  const _ViewOnlyNote();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      margin: EdgeInsets.fromLTRB(4.w, 0, 4.w, 8),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: AppTheme.primaryLight.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: [
          Icon(Icons.visibility_outlined, size: 18, color: AppTheme.primaryLight),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              'View only. Ask your manager or the owner to restock or adjust stock.',
              style: GoogleFonts.inter(fontSize: 12.5, color: AppTheme.textPrimaryLight),
            ),
          ),
        ],
      ),
    );
  }
}

class _BulkStockUpdateDialog extends StatefulWidget {
  final List<ProductModel> selectedProducts;
  final Function(String adjustmentType, int value, String reason) onUpdate;
  final VoidCallback onCancel;

  const _BulkStockUpdateDialog({
    required this.selectedProducts,
    required this.onUpdate,
    required this.onCancel,
  });

  @override
  State<_BulkStockUpdateDialog> createState() => _BulkStockUpdateDialogState();
}

class _BulkStockUpdateDialogState extends State<_BulkStockUpdateDialog> {
  String _adjustmentType = 'set';
  final TextEditingController _valueController = TextEditingController();
  final TextEditingController _reasonController =
      TextEditingController(text: 'Bulk Stock Adjustment');

  @override
  void dispose() {
    _valueController.dispose();
    _reasonController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(
        'Bulk Stock Update',
        style: AppTheme.lightTheme.textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w600,
        ),
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Update stock for ${widget.selectedProducts.length} selected products:',
              style: AppTheme.lightTheme.textTheme.bodyMedium,
            ),
            const SizedBox(height: 10),

            // Show first few selected products
            ...widget.selectedProducts.take(3).map((product) => Padding(
                  padding: EdgeInsets.only(bottom: 0.5.h),
                  child: Text(
                    '• ${product.name} (${product.stock} units)',
                    style: AppTheme.lightTheme.textTheme.bodySmall,
                  ),
                )),
            if (widget.selectedProducts.length > 3)
              Text(
                '... and ${widget.selectedProducts.length - 3} more',
                style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                  color: AppTheme.textSecondaryLight,
                ),
              ),

            const SizedBox(height: 14),

            // Adjustment type selector
            Text(
              'Adjustment Type',
              style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 6),
            DropdownButtonFormField<String>(
              value: _adjustmentType,
              decoration: InputDecoration(
                contentPadding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              items: const [
                DropdownMenuItem(
                    value: 'set', child: Text('Set to specific value')),
                DropdownMenuItem(
                    value: 'add', child: Text('Add to current stock')),
                DropdownMenuItem(
                    value: 'subtract',
                    child: Text('Subtract from current stock')),
              ],
              onChanged: (value) {
                setState(() {
                  _adjustmentType = value ?? 'set';
                });
              },
            ),

            const SizedBox(height: 10),

            // Value input
            Text(
              'Value',
              style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 6),
            TextFormField(
              controller: _valueController,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: InputDecoration(
                hintText: _adjustmentType == 'set'
                    ? 'New stock level'
                    : 'Amount to adjust',
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              validator: (value) {
                if (value == null || value.isEmpty) {
                  return 'Please enter a value';
                }
                final numValue = int.tryParse(value);
                if (numValue == null || numValue < 0) {
                  return 'Please enter a valid positive number';
                }
                return null;
              },
            ),

            const SizedBox(height: 10),

            // Reason input
            Text(
              'Reason',
              style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 6),
            TextFormField(
              controller: _reasonController,
              decoration: InputDecoration(
                hintText: 'Reason for stock adjustment',
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: widget.onCancel,
          child: Text(
            'Cancel',
            style: AppTheme.lightTheme.textTheme.labelLarge?.copyWith(
              color: AppTheme.textSecondaryLight,
            ),
          ),
        ),
        ElevatedButton(
          onPressed: _validateAndSubmit,
          style: ElevatedButton.styleFrom(
            backgroundColor: AppTheme.primaryLight,
            foregroundColor: Colors.white,
          ),
          child: Text(
            'Update All',
            style: AppTheme.lightTheme.textTheme.labelLarge?.copyWith(
              color: Colors.white,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ],
    );
  }

  void _validateAndSubmit() {
    final value = int.tryParse(_valueController.text);
    final reason = _reasonController.text.trim();

    if (value == null || value < 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please enter a valid positive number'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }

    if (reason.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please provide a reason for the adjustment'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }

    widget.onUpdate(_adjustmentType, value, reason);
  }
}

class _ExportReportDialog extends StatefulWidget {
  final List<ProductModel> products;
  final List<ProductModel> filteredProducts;
  final Function(String format, bool includeDetails) onExport;
  final VoidCallback onCancel;

  const _ExportReportDialog({
    required this.products,
    required this.filteredProducts,
    required this.onExport,
    required this.onCancel,
  });

  @override
  State<_ExportReportDialog> createState() => _ExportReportDialogState();
}

class _ExportReportDialogState extends State<_ExportReportDialog> {
  String _format = 'csv';
  bool _includeDetails = true;
  bool _exportFiltered = false;

  @override
  Widget build(BuildContext context) {
    final productsToExport =
        _exportFiltered ? widget.filteredProducts : widget.products;

    return AlertDialog(
      title: Text(
        'Export Stock Report',
        style: AppTheme.lightTheme.textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w600,
        ),
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Export ${productsToExport.length} products to report',
              style: AppTheme.lightTheme.textTheme.bodyMedium,
            ),
            const SizedBox(height: 10),

            // Export scope
            Text(
              'Export Scope',
              style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 6),
            RadioListTile<bool>(
              title: const Text('All Products'),
              value: false,
              groupValue: _exportFiltered,
              onChanged: (value) =>
                  setState(() => _exportFiltered = value ?? false),
            ),
            RadioListTile<bool>(
              title:
                  Text('Filtered Products (${widget.filteredProducts.length})'),
              value: true,
              groupValue: _exportFiltered,
              onChanged: (value) =>
                  setState(() => _exportFiltered = value ?? false),
            ),

            const SizedBox(height: 10),

            // Format selection
            Text(
              'Format',
              style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 6),
            DropdownButtonFormField<String>(
              value: _format,
              decoration: InputDecoration(
                contentPadding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              items: const [
                DropdownMenuItem(
                    value: 'csv', child: Text('CSV (Spreadsheet)')),
                DropdownMenuItem(value: 'txt', child: Text('Text Report')),
                DropdownMenuItem(value: 'json', child: Text('JSON (Data)')),
              ],
              onChanged: (value) => setState(() => _format = value ?? 'csv'),
            ),

            const SizedBox(height: 10),

            // Include details
            CheckboxListTile(
              title: const Text('Include detailed product information'),
              value: _includeDetails,
              onChanged: (value) =>
                  setState(() => _includeDetails = value ?? true),
              subtitle: const Text(
                  'Product names, categories, prices, and stock levels'),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: widget.onCancel,
          child: Text(
            'Cancel',
            style: AppTheme.lightTheme.textTheme.labelLarge?.copyWith(
              color: AppTheme.textSecondaryLight,
            ),
          ),
        ),
        ElevatedButton(
          onPressed: () => widget.onExport(_format, _includeDetails),
          style: ElevatedButton.styleFrom(
            backgroundColor: AppTheme.primaryLight,
            foregroundColor: Colors.white,
          ),
          child: Text(
            'Export',
            style: AppTheme.lightTheme.textTheme.labelLarge?.copyWith(
              color: Colors.white,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ],
    );
  }
}

class _LowStockSettingsDialog extends StatefulWidget {
  final Function(int threshold, bool enableNotifications) onSave;
  final VoidCallback onCancel;

  const _LowStockSettingsDialog({
    required this.onSave,
    required this.onCancel,
  });

  @override
  State<_LowStockSettingsDialog> createState() =>
      _LowStockSettingsDialogState();
}

class _LowStockSettingsDialogState extends State<_LowStockSettingsDialog> {
  int _threshold = 10;
  // Same switch as Account > Notifications > Low stock after a sale.
  bool _enableNotifications = AppSettings.instance.lowStockAlerts;

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(
        'Low Stock Settings',
        style: AppTheme.lightTheme.textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w600,
        ),
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Configure when products are considered low stock',
              style: AppTheme.lightTheme.textTheme.bodyMedium,
            ),
            const SizedBox(height: 14),

            // Threshold setting
            Text(
              'Low Stock Threshold',
              style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              'Products with stock at or below this level will be marked as low stock',
              style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                color: AppTheme.textSecondaryLight,
              ),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: Slider(
                    value: _threshold.toDouble(),
                    min: 0,
                    max: 50,
                    divisions: 50,
                    label: _threshold.toString(),
                    onChanged: (value) =>
                        setState(() => _threshold = value.toInt()),
                  ),
                ),
                const SizedBox(width: 10),
                Container(
                  width: 12.w,
                  child: TextField(
                    controller:
                        TextEditingController(text: _threshold.toString()),
                    keyboardType: TextInputType.number,
                    textAlign: TextAlign.center,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    onChanged: (value) {
                      final newValue = int.tryParse(value) ?? 10;
                      setState(() => _threshold = newValue.clamp(0, 50));
                    },
                    decoration: InputDecoration(
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(8),
                      ),
                      contentPadding: const EdgeInsets.symmetric(vertical: 6),
                    ),
                  ),
                ),
              ],
            ),

            const SizedBox(height: 14),

            // Notifications setting
            CheckboxListTile(
              title: const Text('Enable Low Stock Notifications'),
              value: _enableNotifications,
              onChanged: (value) =>
                  setState(() => _enableNotifications = value ?? true),
              subtitle: const Text(
                  'Show an alert when a sale leaves a product low on stock'),
            ),

            const SizedBox(height: 10),

            // Preview
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: AppTheme.lightTheme.colorScheme.surface,
                border: Border.all(color: AppTheme.dividerLight),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Preview',
                    style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Products with ≤ $_threshold units will be marked as low stock',
                    style: AppTheme.lightTheme.textTheme.bodySmall,
                  ),
                  if (_enableNotifications)
                    Text(
                      '• An alert shows after a sale leaves a product low',
                      style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                        color: AppTheme.textSecondaryLight,
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: widget.onCancel,
          child: Text(
            'Cancel',
            style: AppTheme.lightTheme.textTheme.labelLarge?.copyWith(
              color: AppTheme.textSecondaryLight,
            ),
          ),
        ),
        ElevatedButton(
          onPressed: () => widget.onSave(_threshold, _enableNotifications),
          style: ElevatedButton.styleFrom(
            backgroundColor: AppTheme.primaryLight,
            foregroundColor: Colors.white,
          ),
          child: Text(
            'Save Settings',
            style: AppTheme.lightTheme.textTheme.labelLarge?.copyWith(
              color: Colors.white,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ],
    );
  }
}
