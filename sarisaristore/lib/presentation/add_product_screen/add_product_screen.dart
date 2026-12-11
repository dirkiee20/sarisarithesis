import 'package:camera/camera.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart' as picker;
import 'package:permission_handler/permission_handler.dart';
import 'package:sizer/sizer.dart';

import '../../core/app_export.dart';
import '../../core/feature_flags.dart';
import '../../data/models/product_model.dart';
import '../../services/plan_service.dart';
import '../../services/product_scan_service.dart';
import '../../services/product_service.dart';
import '../../services/stock_recognition_service.dart';
import './widgets/barcode_scanner_widget.dart';
import './widgets/category_picker_widget.dart';
import './widgets/pricing_calculator_widget.dart';
import './widgets/product_image_picker_widget.dart';
import './widgets/product_scan_card.dart';
import './widgets/stock_quantity_picker_widget.dart';

class AddProductScreen extends StatefulWidget {
  /// Optional overrides, used by tests. Defaults use the real camera,
  /// local database and backend.
  final Future<XFile?> Function(picker.ImageSource source)? pickImage;
  final Future<bool> Function()? requestCameraPermission;
  final ProductScanner? productScanner;
  final ProductService? productService;
  final Future<StorePlan?> Function()? loadPlan;

  const AddProductScreen({
    super.key,
    this.pickImage,
    this.requestCameraPermission,
    this.productScanner,
    this.productService,
    this.loadPlan,
  });

  @override
  State<AddProductScreen> createState() => _AddProductScreenState();
}

class _AddProductScreenState extends State<AddProductScreen> {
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

  // Scan product
  bool _isScanning = false;
  List<String> _scanNotes = const [];
  String? _scanWarning;
  late final ProductService _productService =
      widget.productService ?? ProductService();

  @override
  void initState() {
    super.initState();
    _quantityController.text = '0';
    _addFormListeners();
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
      // Rebuild to update button enabled state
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

  // ── Scan product ─────────────────────────────────────────────────────────

  Future<void> _scanProduct(picker.ImageSource source) async {
    final plan = await (widget.loadPlan?.call() ?? PlanService().cached());
    if (plan != null && !plan.photoRestock) {
      _showScanUpgrade(
        'Scan product is not included in the ${plan.name} plan. '
        'Upgrade to Pro to fill in products from a photo.',
      );
      return;
    }

    if (source == picker.ImageSource.camera && !kIsWeb) {
      final granted = await (widget.requestCameraPermission?.call() ??
          Permission.camera.request().then((status) => status.isGranted));
      if (!granted) {
        _showScanError(
          'Camera access is needed to scan a product. '
          'Allow it in your phone settings, or choose a photo from the gallery.',
        );
        return;
      }
    }

    XFile? file;
    try {
      file = widget.pickImage != null
          ? await widget.pickImage!(source)
          : await picker.ImagePicker().pickImage(
              source: source,
              maxWidth: 1600,
              maxHeight: 1600,
              imageQuality: 80,
            );
    } catch (e) {
      _showScanError('Could not open the '
          '${source == picker.ImageSource.camera ? 'camera' : 'gallery'}: $e');
      return;
    }
    if (file == null || !mounted) return;

    setState(() {
      _isScanning = true;
      _scanNotes = const [];
      _scanWarning = null;
    });

    try {
      final bytes = await file.readAsBytes();
      final products = await _productService.getAllProducts();
      final scanner = widget.productScanner ?? await resolveProductScanner();
      final result = await scanner.scan(
        imageBytes: bytes,
        mediaType: _mediaTypeFor(file),
        categories: CategoryPickerWidget.categoryNames,
        catalog: products,
      );
      if (!mounted) return;
      setState(() => _isScanning = false);

      final product = result.product;
      if (product == null) {
        setState(() => _scanWarning = result.photoIssue ??
            'No product could be recognized. Retake the photo with the label facing the camera.');
        return;
      }

      if (result.existing != null) {
        final handled = await _offerExistingProduct(result.existing!, product);
        if (handled || !mounted) return;
      }
      _fillFromScan(product, file, result);
    } on StockRecognitionException catch (e) {
      if (!mounted) return;
      setState(() => _isScanning = false);
      if (e.upgradeRequired) {
        _showScanUpgrade(e.message);
      } else {
        _showScanError(e.message);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _isScanning = false);
      _showScanError('Could not read the photo: $e');
    }
  }

  String _mediaTypeFor(XFile file) {
    final mime = file.mimeType;
    if (mime != null && mime.startsWith('image/')) return mime;
    final name = file.name.toLowerCase();
    if (name.endsWith('.png')) return 'image/png';
    if (name.endsWith('.webp')) return 'image/webp';
    return 'image/jpeg';
  }

  void _fillFromScan(ScannedProduct product, XFile photo, ProductScanResult result) {
    final notes = <String>['Name: ${product.name}'];
    _nameController.text = product.name;

    if (product.description != null && product.description!.isNotEmpty) {
      _descriptionController.text = product.description!;
    }
    if (product.category != null) {
      _selectedCategory = product.category;
      notes.add('Category: ${product.category}');
    }
    if (product.barcode != null) {
      _barcodeController.text = product.barcode!;
      notes.add('Barcode: ${product.barcode}');
    }
    if (product.quantity > 0) {
      _quantityController.text = product.quantity.toString();
      notes.add('Starting stock: ${product.quantity} '
          'unit${product.quantity == 1 ? '' : 's'} counted in the photo');
    }
    if (_selectedImage == null && photo.path.isNotEmpty) {
      _selectedImage = photo;
      notes.add('Photo used as the product picture');
    }

    final checks = <String>[];
    if (product.confidence == 'low') {
      checks.add('Some details were hard to read. Check them before saving.');
    }
    if (product.category == null) {
      checks.add(product.suggestedCategory != null
          ? 'Pick a category below (it looks like ${product.suggestedCategory}).'
          : 'Pick a category below.');
    }
    if (result.photoIssue != null) checks.add(result.photoIssue!);
    checks.add(result.onDevice
        ? 'Enter the cost and selling price. Read on this phone by your trained model: no internet needed, no scan used.'
        : 'Enter the cost and selling price.');
    if (result.scanLimit != null) {
      checks.add('${result.scansUsed} of ${result.scanLimit} photo scans used this month.');
    }

    setState(() {
      _scanNotes = notes;
      _scanWarning = checks.join(' ');
      _hasUnsavedChanges = true;
    });
    HapticFeedback.lightImpact();
  }

  /// The scanned product looks like one the store already has. Offers to add
  /// the counted units to its stock instead. Returns true when that was done.
  Future<bool> _offerExistingProduct(ProductModel existing, ScannedProduct scanned) async {
    final units = scanned.quantity;
    final choice = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Already in your products'),
        content: Text(
          'This looks like "${existing.name}", which you already sell '
          '(${existing.stock} in stock).'
          '${units > 0 ? ' Add the $units unit${units == 1 ? '' : 's'} in the photo to its stock instead?' : ''}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, 'new'),
            child: const Text('Add as new product'),
          ),
          if (units > 0 && existing.id != null)
            ElevatedButton(
              onPressed: () => Navigator.pop(context, 'stock'),
              child: Text('Add $units to stock'),
            ),
        ],
      ),
    );

    if (choice != 'stock' || existing.id == null) return false;
    try {
      await _productService.addStockBatch(
        {existing.id!: units},
        reason: 'Restock (photo scan)',
        notes: 'Counted from a photo on Add product; confirmed by cashier.',
      );
      if (!mounted) return true;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Added $units to ${existing.name}.'),
          backgroundColor: AppTheme.successLight,
        ),
      );
      Navigator.pushReplacementNamed(context, '/stock-management-tab');
    } catch (e) {
      _showScanError('Could not update stock: $e');
    }
    return true;
  }

  void _showScanError(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message), backgroundColor: AppTheme.errorLight),
    );
  }

  void _showScanUpgrade(String message) {
    if (!mounted) return;
    showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Scan product'),
        content: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('OK'),
          ),
        ],
      ),
    );
  }

  Future<void> _saveProduct() async {
    setState(() => _triedSave = true);
    if (!_formKey.currentState!.validate() || _validateCategory(_selectedCategory) != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Fill in the fields marked in red.')),
      );
      return;
    }

    setState(() {
      _isSaving = true;
    });

    try {
      final product = ProductModel(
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
        imagePath: _selectedImage?.path,
      );

      await _productService.createProduct(product);

      if (mounted) {
        HapticFeedback.mediumImpact();

        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Row(
              children: [
                CustomIconWidget(
                  iconName: 'check_circle',
                  color: Colors.white,
                  size: 5.w,
                ),
                SizedBox(width: 3.w),
                Expanded(
                  child: Text(
                    'Product "${_nameController.text.trim()}" added successfully!',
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

        // Navigate back to stock management tab
        Navigator.pushReplacementNamed(context, '/stock-management-tab');
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Failed to save product: $e'),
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
          title: const Text('Add Product'),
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
              size: 6.w,
            ),
          ),
          actions: [
            TextButton(
              onPressed: _isSaving ? null : _saveProduct,
              child: _isSaving
                  ? SizedBox(
                      width: 4.w,
                      height: 4.w,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        valueColor: AlwaysStoppedAnimation<Color>(
                          AppTheme.lightTheme.colorScheme.primary,
                        ),
                      ),
                    )
                  : Text(
                      'Save',
                      style: TextStyle(
                        color: AppTheme.lightTheme.colorScheme.primary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
            ),
            SizedBox(width: 2.w),
          ],
        ),
        body: Form(
          key: _formKey,
          autovalidateMode: _triedSave
              ? AutovalidateMode.onUserInteraction
              : AutovalidateMode.disabled,
          child: ListView(
            controller: _scrollController,
            padding: EdgeInsets.all(4.w),
            children: [
              if (FeatureFlags.photoRestock) ...[
                ProductScanCard(
                  scanning: _isScanning,
                  notes: _scanNotes,
                  warning: _scanWarning,
                  onTakePhoto: () => _scanProduct(picker.ImageSource.camera),
                  onChooseFromGallery: () => _scanProduct(picker.ImageSource.gallery),
                ),
                SizedBox(height: 3.h),
              ],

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

              SizedBox(height: 4.h),

              // Basic Information Card
              Container(
                padding: EdgeInsets.all(4.w),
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
                          AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    SizedBox(height: 3.h),

                    // Product Name
                    Text(
                      'Product Name *',
                      style: AppTheme.lightTheme.textTheme.titleSmall,
                    ),
                    SizedBox(height: 1.h),
                    TextFormField(
                      controller: _nameController,
                      validator: _validateProductName,
                      textCapitalization: TextCapitalization.words,
                      decoration: const InputDecoration(
                        hintText: 'Enter product name',
                      ),
                    ),

                    SizedBox(height: 3.h),

                    // Description
                    Text(
                      'Description',
                      style: AppTheme.lightTheme.textTheme.titleSmall,
                    ),
                    SizedBox(height: 1.h),
                    TextFormField(
                      controller: _descriptionController,
                      maxLines: 3,
                      textCapitalization: TextCapitalization.sentences,
                      decoration: const InputDecoration(
                        hintText: 'Enter product description (optional)',
                      ),
                    ),

                    SizedBox(height: 3.h),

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

              SizedBox(height: 3.h),

              // Barcode Section
              Container(
                padding: EdgeInsets.all(4.w),
                decoration: BoxDecoration(
                  color: AppTheme.lightTheme.colorScheme.surface,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: AppTheme.lightTheme.colorScheme.outlineVariant),
                ),
                child: BarcodeScannerWidget(
                  controller: _barcodeController,
                ),
              ),

              SizedBox(height: 3.h),

              // Pricing Calculator
              PricingCalculatorWidget(
                costController: _costController,
                priceController: _priceController,
                costValidator: _validateCostPrice,
                priceValidator: _validateSellingPrice,
              ),

              SizedBox(height: 3.h),

              // Stock Quantity
              StockQuantityPickerWidget(
                controller: _quantityController,
                validator: _validateQuantity,
              ),

              SizedBox(height: 6.h),

              // Save Button
              ElevatedButton(
                onPressed: _isSaving ? null : _saveProduct,
                style: ElevatedButton.styleFrom(
                  padding: EdgeInsets.symmetric(vertical: 3.h),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
                child: _isSaving
                    ? Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          SizedBox(
                            width: 5.w,
                            height: 5.w,
                            child: const CircularProgressIndicator(
                              strokeWidth: 2,
                              valueColor:
                                  AlwaysStoppedAnimation<Color>(Colors.white),
                            ),
                          ),
                          SizedBox(width: 3.w),
                          const Text('Saving Product...'),
                        ],
                      )
                    : Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          CustomIconWidget(
                            iconName: 'add',
                            color: Colors.white,
                            size: 5.w,
                          ),
                          SizedBox(width: 2.w),
                          const Text('Add Product'),
                        ],
                      ),
              ),

              SizedBox(height: 2.h),
            ],
          ),
        ),
      ),
    );
  }
}
