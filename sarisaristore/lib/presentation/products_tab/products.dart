import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../services/live/live_sync_service.dart';
import 'package:sizer/sizer.dart';

import '../../core/app_export.dart';
import '../../core/cart_handoff.dart';
import '../../core/responsive.dart';
import '../../core/staff_role.dart';
import '../../data/models/product_model.dart';
import '../../services/product_service.dart';
import '../../services/barcode_scanner_service.dart';
import '../../widgets/cashier_assistant_bubble.dart';
import '../../widgets/custom_bottom_bar.dart';
import '../../widgets/platform_notices_bar.dart';
import './widgets/empty_state_widget.dart';
import './widgets/filter_chips_widget.dart';
import './widgets/product_card_widget.dart';
import './widgets/product_details_sheet.dart';
import './widgets/search_bar_widget.dart';

class ProductsTab extends StatefulWidget {
  const ProductsTab({super.key});

  @override
  State<ProductsTab> createState() => _ProductsTabState();
}

class _ProductsTabState extends State<ProductsTab>
    with TickerProviderStateMixin {
  final TextEditingController _searchController = TextEditingController();
  final ProductService _productService = ProductService();
  String _searchQuery = '';
  String? _selectedCategory;
  bool _isLoading = true;
  bool _showLowStock = false;
  bool _showHighProfit = false;
  bool _showRecentUpdates = false;

  List<ProductModel> _products = [];
  List<String> _categories = [];
  List<Map<String, dynamic>> _cartItems =
      []; // {productId, productModel, quantity}

  /// Who the cart is for, when it came from a customer's "Buy again".
  CheckoutCustomer? _cartCustomer;

  List<Map<String, dynamic>> get _filteredProducts => _filterProducts();
  List<Map<String,dynamic>> _filterProducts({bool all = false}) {
    // Convert ProductModel to Map for compatibility with existing UI
    var filtered = _products
        .map((product) => {
              "id": product.id,
              "name": product.name,
              "category": product.category,
              "stock": product.stock,
              "costPrice": product.costPrice,
              "sellingPrice": "₱${product.sellingPrice.toStringAsFixed(2)}",
              "sellingPriceValue": product.sellingPrice,
              "profitMargin": product.profitMargin,
              "image": product.imagePath ??
                  "",
              "semanticLabel": "${product.name} product image",
              "barcode": product.barcode,
              "description": product.description,
              "lastUpdated": product.updatedAt,
            })
        .toList();

    if (all) return filtered;
    // Filter by category
    if (_selectedCategory != null) {
      filtered = filtered
          .where((product) =>
              (product["category"] as String?) == _selectedCategory)
          .toList();
    }

    // Filter by search query
    if (_searchQuery.isNotEmpty) {
      filtered = filtered.where((product) {
        final name = (product["name"] as String?) ?? "";
        final category = (product["category"] as String?) ?? "";
        final barcode = (product["barcode"] as String?) ?? "";

        return name.toLowerCase().contains(_searchQuery.toLowerCase()) ||
            category.toLowerCase().contains(_searchQuery.toLowerCase()) ||
            barcode.contains(_searchQuery);
      }).toList();
    }

    // Apply additional filters
    if (_showLowStock) {
      filtered =
          filtered.where((product) => (product["stock"] as int) <= 10).toList();
    }

    if (_showHighProfit) {
      filtered = filtered
          .where((product) => (product["profitMargin"] as double) >= 30.0)
          .toList();
    }

    if (_showRecentUpdates) {
      final recentThreshold =
          DateTime.now().subtract(const Duration(hours: 24));
      filtered = filtered.where((product) {
        final lastUpdated = product["lastUpdated"] as DateTime;
        return lastUpdated.isAfter(recentThreshold);
      }).toList();
    }

    return filtered;
  }

  @override
  void initState() {
    super.initState();
    // A customer's "Buy again" left a cart: show it at checkout.
    final pending = CartHandoff.take();
    if (pending != null) {
      _cartItems = pending.items;
      _cartCustomer = pending.customer;
    }
    _loadProducts().then((_) {
      if (mounted && pending != null && _cartItems.isNotEmpty) _navigateToCart();
    });
    LiveSyncService.instance.addListener(_onLiveSync);
  }

  @override
  void dispose() {
    LiveSyncService.instance.removeListener(_onLiveSync);
    super.dispose();
  }

  int _liveRevision = LiveSyncService.instance.revision;

  /// Another phone sold or restocked: show the new stock.
  void _onLiveSync() {
    if (!mounted || LiveSyncService.instance.revision == _liveRevision) return;
    _liveRevision = LiveSyncService.instance.revision;
    _loadProducts();
  }

  Future<void> _loadProducts() async {
    setState(() {
      _isLoading = true;
    });

    try {
      final products = await _productService.getAllProducts();

      // Get unique categories from real products
      final categories = products.map((p) => p.category).toSet().toList();

      setState(() {
        _products = products;
        _categories = categories;
        _isLoading = false;
        // Use the fresh product data in the cart and drop what is no longer for sale.
        _cartItems.removeWhere((item) {
          final fresh = products.where((p) => p.id == item['productId']);
          if (fresh.isEmpty || fresh.first.stock <= 0) return true;
          item['productModel'] = fresh.first;
          if ((item['quantity'] as int) > fresh.first.stock) {
            item['quantity'] = fresh.first.stock;
          }
          return false;
        });
      });
    } catch (e) {
      setState(() {
        _isLoading = false;
      });
      // Show error message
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

  /// One short message at a time, so fast swipes don't queue up a pile of them.
  void _toast(String text, {Color? color}) {
    final messenger = ScaffoldMessenger.of(context);
    messenger.clearSnackBars();
    messenger.showSnackBar(SnackBar(
      content: Text(text),
      backgroundColor: color,
      duration: const Duration(milliseconds: 1200),
    ));
  }

  /// A tap opens the product's details. Nothing goes in the cart until the
  /// cashier presses the button there, so a stray tap changes nothing.
  Future<void> _openDetails(Map<String, dynamic> product) async {
    final productId = product["id"] as int?;
    if (productId == null) return;
    final result = await showProductDetails(
      context,
      product: product,
      inCart: _getCartQuantity(productId),
    );
    if (!mounted || result == null) return;
    if (result.edit) {
      _editProduct(product);
    } else if (result.updateStock) {
      _updateStock(product);
    } else if (result.cartQuantity != null) {
      _setCartQuantity(product, result.cartQuantity!);
    }
  }

  /// Puts exactly [quantity] of the product in the cart (0 takes it out).
  void _setCartQuantity(Map<String, dynamic> product, int quantity) {
    if (!StaffRole.allows('checkout')) return;
    final productId = product["id"] as int?;
    final matches = _products.where((p) => p.id == productId);
    if (matches.isEmpty) return;
    final productModel = matches.first;
    final wanted = quantity.clamp(0, productModel.stock);
    final index = _cartItems.indexWhere((item) => item['productId'] == productId);
    final before = index >= 0 ? _cartItems[index]['quantity'] as int : 0;
    if (wanted == before) return;
    setState(() {
      if (wanted == 0) {
        _cartItems.removeAt(index);
      } else if (index >= 0) {
        _cartItems[index]['quantity'] = wanted;
      } else {
        _cartItems.add({
          'productId': productId,
          'productModel': productModel,
          'quantity': wanted,
        });
      }
    });
    HapticFeedback.lightImpact();
  }

  /// Adds one unit to the cart (the + button, swipe right or a barcode scan).
  void _addToCart(Map<String, dynamic> product) {
    if (!StaffRole.allows('checkout')) return;
    final productId = product["id"] as int?;
    if (productId == null) return;
    final matches = _products.where((p) => p.id == productId);
    if (matches.isEmpty) return;
    final productModel = matches.first;

    final index = _cartItems.indexWhere((item) => item['productId'] == productId);
    final inCart = index >= 0 ? _cartItems[index]['quantity'] as int : 0;
    if (productModel.stock <= 0) {
      _toast('${productModel.name} is out of stock', color: AppTheme.warningLight);
      return;
    }
    if (inCart >= productModel.stock) {
      _toast('Only ${productModel.stock} ${productModel.name} in stock', color: AppTheme.warningLight);
      return;
    }
    setState(() {
      if (index >= 0) {
        _cartItems[index]['quantity'] = inCart + 1;
      } else {
        _cartItems.add({
          'productId': productId,
          'productModel': productModel,
          'quantity': 1,
        });
      }
    });
    // The cart bar and the highlighted card show it; a message would cover the screen.
    HapticFeedback.lightImpact();
  }

  /// Takes one unit out of the cart (swipe left).
  void _removeOneFromCart(Map<String, dynamic> product) {
    final productId = product["id"] as int?;
    final index = _cartItems.indexWhere((item) => item['productId'] == productId);
    if (index < 0) return;
    final quantity = _cartItems[index]['quantity'] as int;
    setState(() {
      if (quantity > 1) {
        _cartItems[index]['quantity'] = quantity - 1;
      } else {
        _cartItems.removeAt(index);
      }
    });
    HapticFeedback.lightImpact();
  }

  int get _cartCount => _cartItems.fold(0, (sum, item) => sum + (item['quantity'] as int));

  double get _cartTotal => _cartItems.fold(
      0.0,
      (sum, item) =>
          sum + (item['productModel'] as ProductModel).sellingPrice * (item['quantity'] as int));

  // Check if product is in cart
  bool _isInCart(int productId) {
    return _cartItems.any((item) => item['productId'] == productId);
  }

  // Get cart quantity for product
  int _getCartQuantity(int productId) {
    final item = _cartItems.firstWhere(
      (item) => item['productId'] == productId,
      orElse: () => <String, dynamic>{},
    );
    return item.isNotEmpty ? (item['quantity'] as int) : 0;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final brightness = theme.brightness;
    final isLight = brightness == Brightness.light;
    final filteredProducts = _filteredProducts;

    return Scaffold(
      backgroundColor: colorScheme.surface,
      body: SafeArea(
        child: Column(
          children: [
            // Header with title
            Container(
              padding: EdgeInsets.fromLTRB(4.w, 12, 2.w, 12),
              decoration: BoxDecoration(
                color: colorScheme.surface,
                border: Border(
                  bottom: BorderSide(
                    color:
                        isLight ? AppTheme.dividerLight : AppTheme.dividerDark,
                    width: 1,
                  ),
                ),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Products',
                          style: GoogleFonts.inter(
                            fontSize: 20,
                            color: colorScheme.onSurface,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '${_products.length} item${_products.length == 1 ? '' : 's'}',
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: isLight
                                ? AppTheme.textSecondaryLight
                                : AppTheme.textSecondaryDark,
                          ),
                        ),
                      ],
                    ),
                  ),
                  // Quick actions
                  Row(
                    children: [
                      if (StaffRole.allows('checkout')) IconButton(
                        onPressed: _navigateToCart,
                        icon: Badge(
                          isLabelVisible: _cartCount > 0,
                          label: Text('$_cartCount'),
                          backgroundColor: AppTheme.successLight,
                          child: CustomIconWidget(
                            iconName: 'shopping_cart',
                            color: AppTheme.primaryLight,
                            size: 22,
                          ),
                        ),
                        tooltip: 'Cart',
                      ),
                      IconButton(
                        onPressed: _refreshProducts,
                        icon: CustomIconWidget(
                          iconName: 'refresh',
                          color: AppTheme.primaryLight,
                          size: 22,
                        ),
                        tooltip: 'Refresh',
                      ),
                    ],
                  ),
                ],
              ),
            ),

            // Notices from the RetailPro team, such as maintenance.
            const PlatformNoticesBar(),

            // Search Bar
            SearchBarWidget(
              controller: _searchController,
              hintText: 'Search products, categories, or barcodes...',
              onSearchChanged: (query) {
                setState(() {
                  _searchQuery = query;
                });
              },
              onBarcodePressed: _showBarcodeScanner,
              onFilterPressed: _showFilterOptions,
            ),

            // Filter Chips
            FilterChipsWidget(
              categories: _categories
                  .map((cat) => {
                        "name": cat,
                        "count":
                            _products.where((p) => p.category == cat).length
                      })
                  .toList(),
              selectedCategory: _selectedCategory,
              onCategorySelected: (category) {
                setState(() {
                  _selectedCategory = category;
                });
              },
            ),

            if (filteredProducts.isNotEmpty && _cartItems.isEmpty)
              Padding(
                padding: EdgeInsets.fromLTRB(4.w, 0, 4.w, 6),
                child: Row(
                  children: [
                    const Icon(Icons.touch_app_outlined,
                        size: 16, color: AppTheme.textSecondaryLight),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        !StaffRole.allows('checkout') ? 'Tap a product or scan its code to see product details.' : 'Tap a product to see it and pick how many. Press + or swipe right to add one; swipe left to take one out.',
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: AppTheme.textSecondaryLight,
                        ),
                      ),
                    ),
                  ],
                ),
              ),

            // Products List or Empty State
            Expanded(
              child: _isLoading
                  ? const Center(child: CircularProgressIndicator())
                  : filteredProducts.isEmpty
                      ? (_searchQuery.isNotEmpty || _selectedCategory != null)
                          ? EmptyStateWidget(
                              icon: Icons.search_off_rounded,
                              title: 'No matching products',
                              subtitle: 'Try a different search or category.',
                              buttonText: 'Clear filters',
                              onButtonPressed: _clearFilters,
                            )
                          : EmptyStateWidget(
                              title: 'No products yet',
                              subtitle: StaffRole.allows('products')
                                  ? 'Tap + to add your first product.'
                                  : 'Your manager or the store owner adds the products.',
                            )
                      : RefreshIndicator(
                          onRefresh: _refreshProducts,
                          // Two or three across on wide screens (web).
                          child: ResponsiveListView.builder(
                            padding: EdgeInsets.only(bottom: 10.h),
                            itemCount: filteredProducts.length,
                            itemBuilder: (context, index) {
                              final product = filteredProducts[index];
                              final productId = product["id"] as int? ?? 0;
                              return ProductCardWidget(
                                product: product,
                                onTap: () => _openDetails(product),
                                // Product maintenance and stock adjustments have separate permissions.
                                onEdit: StaffRole.allows('products') ? () => _editProduct(product) : null,
                                // With synced branches, a manager removes a product from
                                // their own branch only; the owner chooses this branch or
                                // every branch.
                                onDelete: _canDeleteEverywhere ? () => _deleteProduct(product) : null,
                                onRemoveFromBranch: _canRemoveFromBranch ? () => _removeFromBranch(product) : null,
                                onStockUpdate: StaffRole.allows('stock') ? () => _updateStock(product) : null,
                                showMargin: StaffRole.allows('reports') || StaffRole.allows('products'),
                                onAddToCart: !StaffRole.allows('checkout') ? null : () => _addToCart(product),
                                onRemoveFromCart: !StaffRole.allows('checkout') ? null : () => _removeOneFromCart(product),
                                isInCart: _isInCart(productId),
                                cartQuantity: _getCartQuantity(productId),
                              );
                            },
                          ),
                        ),
            ),
          ],
        ),
      ),

      bottomNavigationBar: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (StaffRole.allows('checkout') && _cartItems.isNotEmpty) _cartBar(),
          CustomBottomBar(
        currentIndex: 0,
        onTap: (index) {
          switch (index) {
            case 0:
              // Already on Products tab
              break;
            case 1:
              Navigator.pushReplacementNamed(context, '/analytics-tab');
              break;
            case 2:
              Navigator.pushReplacementNamed(context, '/stock-management-tab');
              break;
            case 3:
              Navigator.pushReplacementNamed(context, '/account');
              break;
          }
        },
      ),
        ],
      ),

      // Floating Action Buttons
      floatingActionButtonLocation: FloatingActionButtonLocation.centerFloat,
      floatingActionButton: SizedBox(
        width: MediaQuery.of(context).size.width - 32,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            if (!StaffRole.allows('products'))
              const SizedBox.shrink()
            else
            FloatingActionButton(
              heroTag: 'products-add-product',
              onPressed: _navigateToAddProduct,
              backgroundColor: AppTheme.primaryLight,
              foregroundColor: Colors.white,
              tooltip: 'Add Product',
              child: CustomIconWidget(
                iconName: 'add',
                color: Colors.white,
                size: 24,
              ),
            ),
            if (!StaffRole.isInventory) const CashierAssistantBubble(small: true),
          ],
        ),
      ),
    );
  }

  /// Always-visible summary of the sale in progress, with the way to pay.
  Widget _cartBar() {
    return Container(
      key: const Key('cart-bar'),
      padding: EdgeInsets.fromLTRB(4.w, 10, 4.w, 10),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        border: const Border(top: BorderSide(color: AppTheme.fieldBorderLight)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  '$_cartCount item${_cartCount == 1 ? '' : 's'} in cart',
                  style: GoogleFonts.inter(fontSize: 12, color: AppTheme.textSecondaryLight),
                ),
                Text(
                  '₱${_cartTotal.toStringAsFixed(2)}',
                  style: GoogleFonts.inter(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                    color: AppTheme.textPrimaryLight,
                  ),
                ),
              ],
            ),
          ),
          TextButton(
            onPressed: () {
              setState(() {
                _cartItems.clear();
                _cartCustomer = null;
              });
              _toast('Cart cleared');
            },
            child: const Text('Clear'),
          ),
          const SizedBox(width: 6),
          ElevatedButton.icon(
            key: const Key('checkout-button'),
            onPressed: _navigateToCart,
            style: ElevatedButton.styleFrom(
              backgroundColor: AppTheme.primaryLight,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            ),
            icon: const Icon(Icons.shopping_cart_checkout_rounded, size: 18),
            label: const Text('Checkout'),
          ),
        ],
      ),
    );
  }

  Future<void> _refreshProducts() async {
    // Refresh real data
    await _loadProducts();

    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Products refreshed successfully'),
          duration: Duration(seconds: 2),
        ),
      );
    }
  }

  void _showBarcodeScanner() async {
    try {
      final barcodeScanner = BarcodeScannerService();
      final scannedBarcode = await barcodeScanner.scanBarcode(context);

      if (scannedBarcode != null) {
        // Validate barcode
        if (barcodeScanner.isValidBarcode(scannedBarcode)) {
          // Search for product with this barcode
          final matchingProduct = _filterProducts(all:true).firstWhere(
            (product) => product["barcode"] == scannedBarcode,
            orElse: () => <String, dynamic>{},
          );

          if (matchingProduct.isNotEmpty) {
            // Scanning a product at the counter puts it in the cart.
            if (StaffRole.allows('checkout')) {
              _addToCart(matchingProduct);
            } else {
              await _openDetails(matchingProduct);
            }
          } else {
            // Product not found - offer to add new product
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text('Product not found for barcode: $scannedBarcode'),
                backgroundColor: AppTheme.warningLight,
                action: !StaffRole.allows('products') ? null : SnackBarAction(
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

  void _showFilterOptions() {
    showModalBottomSheet(
      context: context,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (context) => StatefulBuilder(
        builder: (context, setModalState) => Container(
          padding: const EdgeInsets.all(12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 12.w,
                height: 0.5.h,
                decoration: BoxDecoration(
                  color: Colors.grey[300],
                  borderRadius: BorderRadius.circular(2),
                ),
                margin: EdgeInsets.only(bottom: 3.h),
              ),
              Text(
                'Filter Options',
                style: Theme.of(context).textTheme.titleLarge?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
              ),
              const SizedBox(height: 10),
              CheckboxListTile(
                value: _showLowStock,
                onChanged: (value) {
                  setModalState(() {
                    _showLowStock = value ?? false;
                  });
                  setState(() {}); // Update parent state for filtering
                },
                title: const Text('Low Stock Items'),
                subtitle: const Text('Products with 10 or fewer items'),
                secondary: CustomIconWidget(
                  iconName: 'warning',
                  color: AppTheme.errorLight,
                  size: 24,
                ),
              ),
              if (StaffRole.allows('products'))
              CheckboxListTile(
                value: _showHighProfit,
                onChanged: (value) {
                  setModalState(() {
                    _showHighProfit = value ?? false;
                  });
                  setState(() {}); // Update parent state for filtering
                },
                title: const Text('High Profit Margin'),
                subtitle: const Text('Products with 30%+ profit margin'),
                secondary: CustomIconWidget(
                  iconName: 'trending_up',
                  color: AppTheme.successLight,
                  size: 24,
                ),
              ),
              CheckboxListTile(
                value: _showRecentUpdates,
                onChanged: (value) {
                  setModalState(() {
                    _showRecentUpdates = value ?? false;
                  });
                  setState(() {}); // Update parent state for filtering
                },
                title: const Text('Recently Updated'),
                subtitle: const Text('Products updated in last 24 hours'),
                secondary: CustomIconWidget(
                  iconName: 'schedule',
                  color: AppTheme.primaryLight,
                  size: 24,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _clearFilters() {
    setState(() {
      _searchQuery = '';
      _selectedCategory = null;
      _showLowStock = false;
      _showHighProfit = false;
      _showRecentUpdates = false;
      _searchController.clear();
    });
  }

  void _navigateToCart() {
    if (!StaffRole.allows('checkout')) return;
    ScaffoldMessenger.of(context).clearSnackBars();
    Navigator.pushNamed(
      context,
      '/checkout',
      arguments: {
        'cartOnly': true,
        'cartItems': _cartItems,
        if (_cartCustomer != null) 'customer': _cartCustomer,
      },
    ).then((result) {
      if (!mounted) return;
      // The checkout edits this same cart; after a sale it is empty.
      setState(() {
        if (result == true) _cartItems.clear();
        if (_cartItems.isEmpty) _cartCustomer = null;
      });
      _loadProducts(); // stock went down after a sale
    });
  }

  void _navigateToAddProduct() {
    Navigator.pushNamed(context, '/add-product-screen');
  }

  void _editProduct(Map<String, dynamic> product) {
    // Navigate to edit product screen (assuming route exists)
    Navigator.pushNamed(
      context,
      '/edit-product',
      arguments: product,
    ).then((result) {
      if (result == true) {
        // Product was updated, refresh the list
        _loadProducts();
      }
    });
  }

  bool get _branchesSync => LiveSyncService.instance.running;
  bool get _canRemoveFromBranch => StaffRole.allows('products') && _branchesSync;
  bool get _canDeleteEverywhere => StaffRole.isOwner || (StaffRole.allows('products') && !_branchesSync);

  Future<void> _removeFromBranch(Map<String, dynamic> product) async {
    final productId = product["id"] as int?;
    if (productId == null) return;
    try {
      await _productService.removeFromBranch(productId);
      await _loadProducts();
      if (mounted) _toast('${product["name"]} removed from this branch. Other branches keep it.');
    } catch (e) {
      if (mounted) _toast('Failed to remove product: $e', color: AppTheme.errorLight);
    }
  }

  void _deleteProduct(Map<String, dynamic> product) {
    // Delete from database
    final productId = product["id"] as int?;
    if (productId != null) {
      _productService.deleteProduct(productId).then((_) {
        _loadProducts(); // Refresh the list
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('${product["name"]} deleted'),
            action: SnackBarAction(
              label: 'Undo',
              onPressed: () {
                // Note: Undo functionality would require more complex implementation
                // For now, just show a message
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content:
                        Text('Undo not implemented for database operations'),
                  ),
                );
              },
            ),
          ),
        );
      }).catchError((e) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed to delete product: $e'),
            backgroundColor: Colors.red,
          ),
        );
      });
    }
  }

  void _updateStock(Map<String, dynamic> product) {
    final controller = TextEditingController(text: '${product["stock"] ?? 0}');
    Future<void> save(BuildContext dialogContext) async {
      final newStock = int.tryParse(controller.text.trim());
      final productId = product["id"] as int?;
      if (newStock == null || newStock < 0 || productId == null) {
        _toast('Enter a whole number, 0 or more', color: AppTheme.warningLight);
        return;
      }
      try {
        await _productService.adjustStock(productId, newStock, 'Manual Adjustment');
        if (dialogContext.mounted) Navigator.of(dialogContext).pop();
        await _loadProducts();
        if (mounted) _toast('Stock updated for ${product["name"]}');
      } catch (e) {
        if (mounted) _toast('Failed to update stock: $e', color: AppTheme.errorLight);
      }
    }

    showDialog(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('Update Stock - ${product["name"]}'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('Current stock: ${product["stock"]} items'),
            const SizedBox(height: 10),
            TextField(
              controller: controller,
              autofocus: true,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'New stock quantity'),
              onSubmitted: (_) => save(dialogContext),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () => save(dialogContext),
            child: const Text('Update'),
          ),
        ],
      ),
    );
  }

}
