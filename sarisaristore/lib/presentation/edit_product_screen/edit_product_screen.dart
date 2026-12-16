import '../../core/staff_role.dart';
import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/app_export.dart';
import '../../data/models/product_model.dart';
import '../../services/live/live_sync_service.dart';
import '../../services/product_service.dart';
import '../add_product_screen/widgets/barcode_scanner_widget.dart';
import '../add_product_screen/widgets/category_picker_widget.dart';
import '../add_product_screen/widgets/pricing_calculator_widget.dart';
import '../add_product_screen/widgets/product_image_picker_widget.dart';
import '../add_product_screen/widgets/stock_quantity_picker_widget.dart';

class EditProductScreen extends StatefulWidget {
  final Map<String, dynamic> product;

  const EditProductScreen({
    super.key,
    required this.product,
  });

  @override
  State<EditProductScreen> createState() => _EditProductScreenState();
}

class _EditProductScreenState extends State<EditProductScreen> {
  final _formKey = GlobalKey<FormState>();
  final _scrollController = ScrollController();

  // Form controllers
  final _nameController = TextEditingController();
  final _descriptionController = TextEditingController();
  final _barcodeController = TextEditingController();
  final _costController = TextEditingController();
  final _priceController = TextEditingController();
  final _quantityController = TextEditingController();

  // Form state
  String? _selectedCategory;
  XFile? _selectedImage;
  bool _isSaving = false;
  // Errors show only after the first Save, not while the form is still empty.
  bool _triedSave = false;
  bool _hasUnsavedChanges = false;

  // Branch prices, for a store whose phones sync with the other branches.
  final bool _syncs = LiveSyncService.instance.running;
  double? _originalPrice;
  /// The store's price when this branch sells at its own price, else null.
  double? _branchStorePrice;
  /// Where a changed price applies: 'branch' or 'store'. Asked, never guessed.
  String? _priceScope;

  bool get _priceChanged {
    final now = double.tryParse(_priceController.text.trim());
    return now != null && _originalPrice != null && (now - _originalPrice!).abs() >= 0.005;
  }

  @override
  void initState() {
    super.initState();
    _initializeFormData();
    _addFormListeners();
    _originalPrice = double.tryParse(_priceController.text.trim());
    final id = widget.product["id"] as int?;
    if (_syncs && id != null) {
      ProductService().storePriceIfBranchPriced(id).then((store) {
        if (mounted) setState(() => _branchStorePrice = store);
      });
    }
  }

  @override
  void dispose() {
    _removeFormListeners();
    _nameController.dispose();
    _descriptionController.dispose();
    _barcodeController.dispose();
    _costController.dispose();
    _priceController.dispose();
    _quantityController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  void _initializeFormData() {
    final product = widget.product;

    _nameController.text = product["name"] as String? ?? "";
    _descriptionController.text = product["description"] as String? ?? "";
    _barcodeController.text = product["barcode"] as String? ?? "";
    _costController.text =
        (product["costPrice"] as num?)?.toStringAsFixed(2) ?? "";
    _priceController.text =
        (product["sellingPrice"] as String?)?.replaceAll('₱', '') ?? "";
    _quantityController.text = (product["stock"] as int?)?.toString() ?? "0";
    _selectedCategory = product["category"] as String?;
  }

  void _addFormListeners() {
    _nameController.addListener(_onFormChanged);
    _descriptionController.addListener(_onFormChanged);
    _barcodeController.addListener(_onFormChanged);
    _costController.addListener(_onFormChanged);
    _priceController.addListener(_onFormChanged);
    _quantityController.addListener(_onFormChanged);
  }

  void _removeFormListeners() {
    _nameController.removeListener(_onFormChanged);
    _descriptionController.removeListener(_onFormChanged);
    _barcodeController.removeListener(_onFormChanged);
    _costController.removeListener(_onFormChanged);
    _priceController.removeListener(_onFormChanged);
    _quantityController.removeListener(_onFormChanged);
  }

  void _onFormChanged() {
    setState(() {
      _hasUnsavedChanges = true;
    });
  }

  String? _validateProductName(String? value) {
    if (value == null || value.trim().isEmpty) {
      return 'Product name is required';
    }
    if (value.trim().length < 2) {
      return 'Product name must be at least 2 characters';
    }
    return null;
  }

  String? _validateCategory(String? value) {
    if (value == null || value.isEmpty) {
      return 'Please select a category';
    }
    return null;
  }

  String? _validateCostPrice(String? value) {
    if (value == null || value.trim().isEmpty) {
      return 'Cost price is required';
    }
    final cost = double.tryParse(value);
    if (cost == null || cost <= 0) {
      return 'Enter a valid cost price';
    }
    return null;
  }

  String? _validateSellingPrice(String? value) {
    if (value == null || value.trim().isEmpty) {
      return 'Selling price is required';
    }
    final price = double.tryParse(value);
    if (price == null || price <= 0) {
      return 'Enter a valid selling price';
    }
    final cost = double.tryParse(_costController.text) ?? 0;
    if (cost > 0 && price < cost) {
      return 'Selling price should be higher than cost';
    }
    return null;
  }

  String? _validateQuantity(String? value) {
    if (value == null || value.trim().isEmpty) {
      return 'Stock quantity is required';
    }
    final quantity = int.tryParse(value);
    if (quantity == null || quantity < 0) {
      return 'Enter a valid quantity';
    }
    return null;
  }

  Future<void> _updateProduct() async {
    setState(() => _triedSave = true);
    if (!_formKey.currentState!.validate() || _validateCategory(_selectedCategory) != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Fill in the fields marked in red.')),
      );
      return;
    }

    if (_syncs && _priceChanged && _priceScope == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Choose where the new price applies: this branch only or all branches.')),
      );
      return;
    }

    setState(() {
      _isSaving = true;
    });

    try {
      final productId = widget.product["id"] as int?;
      if (productId == null) {
        throw Exception('Product ID is missing');
      }

      final updatedProduct = ProductModel(
        id: productId,
        name: _nameController.text.trim(),
        description: _descriptionController.text.trim().isEmpty
            ? null
            : _descriptionController.text.trim(),
        category: _selectedCategory!,
        barcode: _barcodeController.text.trim().isEmpty
            ? null
            : _barcodeController.text.trim(),
        costPrice: double.parse(_costController.text),
        sellingPrice: double.parse(_priceController.text),
        stock: int.parse(_quantityController.text),
        imagePath: _selectedImage?.path ?? widget.product["image"] as String?,
      );

      final productService = ProductService();
      await productService.updateProduct(updatedProduct, priceScope: _syncs ? _priceScope : null);

      if (mounted) {
        HapticFeedback.mediumImpact();

        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Row(
              children: [
                CustomIconWidget(
                  iconName: 'check_circle',
                  color: Colors.white,
                  size: 18,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'Product "${_nameController.text.trim()}" updated successfully!',
                    style: const TextStyle(color: Colors.white),
                  ),
                ),
              ],
            ),
            backgroundColor: AppTheme.successLight,
            duration: const Duration(seconds: 3),
            behavior: SnackBarBehavior.floating,
          ),
        );

        // Navigate back with success result
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed to update product: $e'),
            backgroundColor: Colors.red,
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _isSaving = false;
        });
      }
    }
  }

  Future<bool> _onWillPop() async {
    if (!_hasUnsavedChanges) {
      return true;
    }

    final shouldDiscard = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Discard Changes?'),
        content: const Text(
            'You have unsaved changes. Are you sure you want to leave?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            style: TextButton.styleFrom(
              foregroundColor: AppTheme.lightTheme.colorScheme.error,
            ),
            child: const Text('Discard'),
          ),
        ],
      ),
    );

    return shouldDiscard ?? false;
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !_hasUnsavedChanges,
      onPopInvokedWithResult: (didPop, result) async {
        if (!didPop && _hasUnsavedChanges) {
          final shouldPop = await _onWillPop();
          if (shouldPop && mounted) {
            Navigator.pop(context);
          }
        }
      },
      child: Scaffold(
        backgroundColor: AppTheme.lightTheme.scaffoldBackgroundColor,
        appBar: AppBar(
          title: const Text('Edit Product'),
          backgroundColor: AppTheme.lightTheme.colorScheme.surface,
          foregroundColor: AppTheme.lightTheme.colorScheme.onSurface,
          elevation: 0,
          leading: IconButton(
            onPressed: () async {
              if (await _onWillPop()) {
                if (mounted) {
                  Navigator.pop(context);
                }
              }
            },
            icon: CustomIconWidget(
              iconName: 'close',
              color: AppTheme.lightTheme.colorScheme.onSurface,
              size: 22,
            ),
          ),
          actions: [
            TextButton(
              onPressed: _isSaving ? null : _updateProduct,
              child: _isSaving
                  ? SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        valueColor: AlwaysStoppedAnimation<Color>(
                          AppTheme.lightTheme.colorScheme.primary,
                        ),
                      ),
                    )
                  : Text(
                      'Update',
                      style: TextStyle(
                        color: AppTheme.lightTheme.colorScheme.primary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
            ),
            const SizedBox(width: 8),
          ],
        ),
        body: Form(
          key: _formKey,
          autovalidateMode: _triedSave
              ? AutovalidateMode.onUserInteraction
              : AutovalidateMode.disabled,
          child: ListView(
            controller: _scrollController,
            padding: AppTheme.formCardPadding,
            children: [
              // Product Image Section
              ProductImagePickerWidget(
                onImageSelected: (image) {
                  setState(() {
                    _selectedImage = image;
                  });
                  _onFormChanged();
                },
                initialImage: _selectedImage,
              ),

              const SizedBox(height: 12),

              // Basic Information Card
              Container(
                padding: AppTheme.formCardPadding,
                decoration: BoxDecoration(
                  color: AppTheme.lightTheme.colorScheme.surface,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.lightTheme.colorScheme.outlineVariant),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Basic Information',
                      style:
                          AppTheme.formSectionTitle,
                    ),
                    const SizedBox(height: 12),

                    // Product Name
                    Text(
                      'Product Name *',
                      style: AppTheme.formLabel,
                    ),
                    const SizedBox(height: 6),
                    TextFormField(
                      controller: _nameController,
                      validator: _validateProductName,
                      textCapitalization: TextCapitalization.words,
                      decoration: const InputDecoration(
                        hintText: 'Enter product name',
                      ),
                    ),

                    const SizedBox(height: 12),

                    // Description
                    Text(
                      'Description',
                      style: AppTheme.formLabel,
                    ),
                    const SizedBox(height: 6),
                    TextFormField(
                      controller: _descriptionController,
                      maxLines: 2,
                      textCapitalization: TextCapitalization.sentences,
                      decoration: const InputDecoration(
                        hintText: 'Enter product description (optional)',
                      ),
                    ),

                    const SizedBox(height: 12),

                    // Category Picker
                    CategoryPickerWidget(
                      selectedCategory: _selectedCategory,
                      onCategorySelected: (category) {
                        setState(() {
                          _selectedCategory = category;
                        });
                        _onFormChanged();
                      },
                      validator: _triedSave ? _validateCategory : null,
                    ),
                  ],
                ),
              ),

              const SizedBox(height: 12),

              // Barcode Section
              Container(
                padding: AppTheme.formCardPadding,
                decoration: BoxDecoration(
                  color: AppTheme.lightTheme.colorScheme.surface,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.lightTheme.colorScheme.outlineVariant),
                ),
                child: BarcodeScannerWidget(
                  controller: _barcodeController,
                ),
              ),

              const SizedBox(height: 12),

              // Pricing Calculator
              PricingCalculatorWidget(
                costController: _costController,
                priceController: _priceController,
                costValidator: _validateCostPrice,
                priceValidator: _validateSellingPrice,
              ),

              if (_syncs && (_priceChanged || _branchStorePrice != null)) ...[
                const SizedBox(height: 10),
                _PriceScopeCard(
                  branchStorePrice: _branchStorePrice,
                  priceChanged: _priceChanged,
                  newPrice: double.tryParse(_priceController.text.trim()),
                  scope: _priceScope,
                  onScope: (v) => setState(() => _priceScope = v),
                  onUseStorePrice: () => setState(() {
                    _priceController.text = _branchStorePrice!.toStringAsFixed(2);
                    _priceScope = 'branch';
                  }),
                ),
              ],

              const SizedBox(height: 12),

              // Stock Quantity
              if(StaffRole.allows('stock')) StockQuantityPickerWidget(
                controller: _quantityController,
                validator: _validateQuantity,
              ),

              const SizedBox(height: 16),

              // Update Button
              ElevatedButton(
                onPressed: _isSaving ? null : _updateProduct,
                style: ElevatedButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
                child: _isSaving
                    ? Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          SizedBox(
                            width: 18,
                            height: 18,
                            child: const CircularProgressIndicator(
                              strokeWidth: 2,
                              valueColor:
                                  AlwaysStoppedAnimation<Color>(Colors.white),
                            ),
                          ),
                          const SizedBox(width: 10),
                          const Text('Updating Product...'),
                        ],
                      )
                    : Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          CustomIconWidget(
                            iconName: 'save',
                            color: Colors.white,
                            size: 18,
                          ),
                          const SizedBox(width: 8),
                          const Text('Update Product'),
                        ],
                      ),
              ),

              const SizedBox(height: 8),
            ],
          ),
        ),
      ),
    );
  }
}

/// Where a changed selling price applies, for a store with branches that
/// sync: this branch only, or every branch. Also says when this branch
/// already sells at its own price.
class _PriceScopeCard extends StatelessWidget {
  const _PriceScopeCard({
    required this.branchStorePrice,
    required this.priceChanged,
    required this.newPrice,
    required this.scope,
    required this.onScope,
    required this.onUseStorePrice,
  });

  final double? branchStorePrice;
  final bool priceChanged;
  final double? newPrice;
  final String? scope;
  final ValueChanged<String> onScope;
  final VoidCallback onUseStorePrice;

  String _peso(double v) => '₱${v.toStringAsFixed(2)}';

  @override
  Widget build(BuildContext context) {
    final theme = AppTheme.lightTheme;
    final store = branchStorePrice;
    Widget option(String value, String title, String subtitle) {
      final selected = scope == value;
      return InkWell(
        key: Key('price-scope-$value'),
        borderRadius: BorderRadius.circular(10),
        onTap: () => onScope(value),
        child: Container(
          margin: const EdgeInsets.only(top: 8),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              color: selected ? theme.colorScheme.primary : theme.dividerColor,
              width: selected ? 1.6 : 1,
            ),
            color: selected ? theme.colorScheme.primary.withValues(alpha: 0.06) : null,
          ),
          child: Row(children: [
            Icon(selected ? Icons.radio_button_checked : Icons.radio_button_unchecked,
                size: 20, color: selected ? theme.colorScheme.primary : theme.hintColor),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
                Text(subtitle, style: TextStyle(fontSize: 12, color: theme.hintColor)),
              ]),
            ),
          ]),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: theme.colorScheme.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: theme.dividerColor),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (store != null) ...[
          Text('This branch sells it at its own price. The store price is ${_peso(store)}.',
              style: TextStyle(fontSize: 12.5, color: theme.colorScheme.onSurface)),
          if (!priceChanged)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: onUseStorePrice,
                child: Text('Use the store price (${_peso(store)}) here'),
              ),
            ),
        ],
        if (priceChanged) ...[
          const Text('Where does the new price apply?', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
          option('branch', 'This branch only', 'Other branches keep their price.'),
          option(
            'store',
            'All branches',
            'Every branch sells it at ${newPrice == null ? 'this price' : _peso(newPrice!)}'
                '${store != null ? ', this one included' : ''}. Branch prices are replaced.',
          ),
        ],
      ]),
    );
  }
}
