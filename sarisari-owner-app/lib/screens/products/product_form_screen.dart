import '../../core/category_fill.dart';
import '../../core/product_defaults.dart';
import 'product_tax.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/branch_scope.dart';
import '../../core/device_platform.dart';
import '../../core/live_service.dart';
import '../../core/owner_data_service.dart';
import '../../core/photo_resize.dart';
import '../../core/product_scan_service.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/product_photo.dart';

/// What Restock by photo found for a product that is not in the store's
/// list yet. Add product opens with it filled in.
class RestockPrefill {
  const RestockPrefill({
    required this.name,
    this.photo,
    this.quantity = 0,
    this.branchId,
    this.note,
  });

  /// The name read from the packaging, with its size when one was read.
  final String name;

  /// The restock photo, used as the product picture.
  final Uint8List? photo;

  /// Units counted in the photo: the starting stock at [branchId].
  final int quantity;

  /// The branch being restocked; null means the one picked in the branch
  /// switcher, else the main branch.
  final String? branchId;

  /// What the scan said to check, if anything.
  final String? note;
}

/// Add a product to the shared catalog, or edit one. Cashier phones pick the
/// change up on their next sync.
class ProductFormScreen extends StatefulWidget {
  const ProductFormScreen({
    super.key,
    this.product,
    this.categories = const [],
    this.pickImage,
    this.scanService = const ProductScanService(),
    this.loadProducts,
    this.prefill,
  });

  /// Filled in from Restock by photo (adding only).
  final RestockPrefill? prefill;

  /// The product to edit; null adds a new one.
  final LiveProduct? product;

  /// Categories already used in the store, offered as quick picks.
  final List<String> categories;

  /// Test override for the camera / gallery.
  final Future<XFile?> Function(ImageSource source)? pickImage;
  final ProductScanService scanService;

  /// Test override for the store's product list that Scan product matches
  /// against.
  final Future<List<LiveStockItem>> Function()? loadProducts;

  @override
  State<ProductFormScreen> createState() => _ProductFormScreenState();
}

class _ProductFormScreenState extends State<ProductFormScreen> {
  final _formKey = GlobalKey<FormState>();
  String? _recognizedDuplicate;
  bool _manualCategory = false;
  late final _fill = CategoryFill((value) {
    if (mounted && !_manualCategory) setState(() => _category.text = value);
  });
  String _previousName = '';
  void _suggest() {
    if (!_manualCategory && _previousName != _name.text) {
      _previousName = _name.text;
      _fill.change(_name.text, () => widget.categories);
      final next = suggestCategory(_name.text, [...widget.categories, ...defaultCategories]);
      if (_category.text != next) _category.text = next;
    }
  }
  late final TextEditingController _name;
  late final TextEditingController _category;
  late final TextEditingController _barcode;
  late final TextEditingController _description;
  late final TextEditingController _cost;
  late final TextEditingController _price;
  final Map<String, TextEditingController> _stock = {};
  final _live = const LiveService();
  bool _saving = false;
  String? _error;

  // Scan product
  bool _scanning = false;
  List<String> _scanNotes = const [];
  String? _scanWarning;

  // Prices filled in by Scan product, and where they came from. The note
  // shows under the field until the owner changes the amount.
  String? _costFilled;
  String? _costNote;
  String? _priceFilled;
  String? _priceNote;

  // Product picture
  ProductPicture? _photo;
  bool _removePhoto = false;
  bool _pickingPhoto = false;
  String? _photoError;

  /// Set when a new product was saved but its photo did not upload, so a
  /// retry updates it instead of adding it twice.
  String? _savedId;
  late String _taxMode = widget.product?.taxMode ?? 'standard';
  late bool _eligible = widget.product?.benefitEligible ?? false;

  bool get _editing => widget.product != null;
  bool get _hasSavedPhoto => (widget.product?.hasImage ?? false) && !_removePhoto;
  bool get _hasPhoto => _photo != null || _hasSavedPhoto;

  @override
  void initState() {
    super.initState();
    final p = widget.product;
    String money(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(2);
    _name = TextEditingController(text: p?.name ?? '');
    _category = TextEditingController(text: p?.category ?? '');
    _barcode = TextEditingController(text: p?.barcode ?? '');
    if (p == null) _name.addListener(_suggest);
    _description = TextEditingController(text: p?.description ?? '');
    _cost = TextEditingController(text: p == null ? '' : money(p.costPrice));
    _price = TextEditingController(text: p == null ? '' : money(p.sellingPrice));
    _cost.addListener(_refresh);
    _price.addListener(_refresh);
    final prefill = _editing ? null : widget.prefill;
    if (prefill != null) {
      _name.text = prefill.name;
      _scanNotes = ['Name: ${prefill.name}'];
      _scanWarning = [
        if (prefill.note != null && prefill.note!.trim().isNotEmpty) prefill.note!.trim(),
        'Check the category and add the prices, then save.',
      ].join(' ');
      if (prefill.photo != null) {
        _pickingPhoto = true;
        _usePhoto(prefill.photo!).then((_) {
          if (mounted && _photo != null) {
            setState(() => _scanNotes = [..._scanNotes, 'Product photo: the restock photo you took']);
          }
        });
      }
    }
    if (!_editing) _loadBranches();
  }

  Future<void> _loadBranches() async {
    await BranchScope.instance.ensureLoaded();
    if (!mounted) return;
    setState(() {
      for (final b in BranchScope.instance.activeBranches) {
        _stock[b.id] = TextEditingController();
      }
      final prefill = widget.prefill;
      if (!_editing && prefill != null && prefill.quantity > 0) {
        final branchId = prefill.branchId != null && _stock.containsKey(prefill.branchId)
            ? prefill.branchId
            : _stockBranchId;
        if (branchId != null) {
          _stock[branchId]!.text = prefill.quantity.toString();
          final branch = BranchScope.instance.activeBranches.firstWhere((b) => b.id == branchId);
          _scanNotes = [
            ..._scanNotes,
            'Starting stock: ${prefill.quantity} at ${branch.name}, counted in the photo',
          ];
        }
      }
    });
  }

  void _refresh() => setState(() {});

  @override
  void dispose() {
    _fill.dispose();
    for (final c in [_name, _category, _barcode, _description, _cost, _price, ..._stock.values]) {
      c.dispose();
    }
    super.dispose();
  }

  double? _amount(TextEditingController c) => double.tryParse(c.text.replaceAll(',', '').trim());

  List<String> get _categoryOptions => categoryOptions(widget.categories);

  Future<XFile?> _pick(ImageSource source) {
    // The Windows app has no camera: choose a photo file instead.
    if (!takesPhotosWithCamera) source = ImageSource.gallery;
    return widget.pickImage != null
        ? widget.pickImage!(source)
        : ImagePicker().pickImage(source: source, maxWidth: 1600, maxHeight: 1600, imageQuality: 80);
  }

  String _openFailed(ImageSource source) =>
      'Could not open the ${source == ImageSource.camera ? 'camera' : 'gallery'}. Check the app\'s permissions.';

  // ── Product picture ──────────────────────────────────────────────────────

  Future<void> _pickPhoto(ImageSource source) async {
    XFile? file;
    try {
      file = await _pick(source);
    } catch (_) {
      setState(() => _photoError = _openFailed(source));
      return;
    }
    if (file == null || !mounted) return;
    setState(() {
      _pickingPhoto = true;
      _photoError = null;
    });
    await _usePhoto(await file.readAsBytes());
  }

  /// Shrinks [bytes] and makes it the product picture.
  Future<void> _usePhoto(Uint8List bytes) async {
    ProductPicture? picture;
    try {
      picture = await shrinkProductPicture(bytes);
    } catch (_) {
      picture = null;
    }
    if (!mounted) return;
    setState(() {
      _pickingPhoto = false;
      if (picture == null) {
        _photoError = 'That file is not a photo the app can read. Try a JPG or PNG.';
      } else {
        _photo = picture;
        _photoError = null;
      }
    });
  }

  void _clearPhoto() => setState(() {
        _photo = null;
        _removePhoto = true;
        _photoError = null;
      });

  Widget _photoCard() {
    final p = widget.product;
    return _Section(children: [
      Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 76,
              height: 76,
              child: _pickingPhoto
                  ? Container(
                      decoration: BoxDecoration(
                        color: OwnerTheme.surfaceVariant,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      alignment: Alignment.center,
                      child: const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2, color: OwnerTheme.primary)),
                    )
                  : ProductPhoto(
                      key: const Key('product-photo-preview'),
                      productId: _hasSavedPhoto ? p?.id : null,
                      version: _hasSavedPhoto ? p!.imageUpdatedAt : '',
                      bytes: _photo?.bytes,
                      size: 76,
                      radius: 12,
                      iconSize: 28,
                    ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text.rich(
                    TextSpan(children: [
                      const TextSpan(text: 'Photo'),
                      TextSpan(
                          text: '  optional',
                          style: GoogleFonts.inter(
                              fontSize: 11, fontWeight: FontWeight.w500, color: OwnerTheme.textMuted)),
                    ]),
                    style: GoogleFonts.inter(
                        fontSize: 12.5, fontWeight: FontWeight.w600, color: OwnerTheme.textSecondary),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    _hasPhoto ? 'Shown in your product list.' : 'Add a picture so the product is easy to spot.',
                    style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted),
                  ),
                  const SizedBox(height: 8),
                  Wrap(spacing: 8, runSpacing: 6, children: [
                    if (takesPhotosWithCamera)
                      _smallButton(
                        key: const Key('photo-camera'),
                        icon: Icons.photo_camera_outlined,
                        label: 'Camera',
                        onTap: _pickingPhoto ? null : () => _pickPhoto(ImageSource.camera),
                      ),
                    _smallButton(
                      key: const Key('photo-gallery'),
                      icon: Icons.photo_library_outlined,
                      label: takesPhotosWithCamera ? 'Gallery' : 'Choose file',
                      onTap: _pickingPhoto ? null : () => _pickPhoto(ImageSource.gallery),
                    ),
                    if (_hasPhoto)
                      _smallButton(
                        key: const Key('photo-remove'),
                        icon: Icons.close_rounded,
                        label: 'Remove',
                        danger: true,
                        onTap: _pickingPhoto ? null : _clearPhoto,
                      ),
                  ]),
                ],
              ),
            ),
          ],
        ),
      ),
      if (_photoError != null)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Text(_photoError!, style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.error)),
        ),
    ]);
  }

  Widget _smallButton({
    Key? key,
    required IconData icon,
    required String label,
    required VoidCallback? onTap,
    bool danger = false,
  }) {
    final color = danger ? OwnerTheme.error : OwnerTheme.primary;
    return OutlinedButton.icon(
      key: key,
      onPressed: onTap,
      icon: Icon(icon, size: 16, color: color),
      label: Text(label, style: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w600, color: color)),
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(0, 34),
        padding: const EdgeInsets.symmetric(horizontal: 10),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        side: BorderSide(color: color.withValues(alpha: 0.4)),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
    );
  }

  // ── Scan product ─────────────────────────────────────────────────────────

  Future<void> _scan(ImageSource source) async {
    XFile? file;
    try {
      file = await _pick(source);
    } catch (e) {
      setState(() => _scanWarning = _openFailed(source));
      return;
    }
    if (file == null || !mounted) return;

    setState(() {
      _scanning = true;
      _scanNotes = const [];
      _scanWarning = null;
    });
    try {
      final bytes = await file.readAsBytes();
      final catalog = <({String id, String name})>[];
      final known = <String, LiveStockItem>{};
      try {
        for (final item in await (widget.loadProducts?.call() ?? _live.stock())) {
          catalog.add((id: item.id, name: item.name));
          known[item.id] = item;
        }
      } catch (_) {
        // Still scan without the product list; only the duplicate check is lost.
      }
      final result = await widget.scanService.scan(
        imageBytes: bytes,
        mediaType: _mediaTypeFor(file),
        categories: _categoryOptions,
        catalog: catalog,
      );
      if (!mounted) return;
      if (!result.found) {
        setState(() {
          _scanning = false;
          _scanWarning = result.photoIssue ??
              'No product could be recognized. Retake the photo with the label facing the camera.';
        });
        return;
      }
      _applyScan(result, known[result.existingId]);
      // The scan photo doubles as the product picture unless one was chosen.
      if (!_hasPhoto) {
        setState(() => _pickingPhoto = true);
        await _usePhoto(bytes);
      }
    } on ProductScanException catch (e) {
      if (!mounted) return;
      setState(() {
        _scanning = false;
        _scanWarning = e.message;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _scanning = false;
        _scanWarning = 'Could not read the photo. Please try again.';
      });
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

  /// The branch that gets the units counted in the photo: the one picked in
  /// the branch switcher, else the main branch.
  String? get _stockBranchId {
    final branches = BranchScope.instance.activeBranches.where((b) => _stock.containsKey(b.id)).toList();
    if (branches.isEmpty) return null;
    final selected = BranchScope.instance.selectedId;
    if (selected != null && _stock.containsKey(selected)) return selected;
    return (branches.where((b) => b.isMain).firstOrNull ?? branches.first).id;
  }

  void _applyScan(ProductScan scan, LiveStockItem? existing) {
    final notes = <String>['Name: ${scan.name}'];
    _name.text = scan.name;
    _recognizedDuplicate = existing != null || scan.existingName != null ? scan.name.trim().toLowerCase() : null;
    if (!_manualCategory && scan.category != null) {
      _fill.cancel();
      _category.text = scan.category!;
      notes.add('Category: ${scan.category}');
    }
    if (scan.barcode != null && _barcode.text.trim().isEmpty) {
      _barcode.text = scan.barcode!;
      notes.add('Barcode: ${scan.barcode}');
    }
    if (scan.description != null) _description.text = scan.description!;
    final branchId = _stockBranchId;
    if (scan.quantity > 0 && branchId != null) {
      _stock[branchId]!.text = scan.quantity.toString();
      final branch = BranchScope.instance.activeBranches.firstWhere((b) => b.id == branchId);
      notes.add('Starting stock: ${scan.quantity} at ${branch.name}, counted in the photo');
    }
    final prices = _fillPrices(scan, existing, notes);

    final checks = <String>[
      if (scan.existingName != null)
        'This looks like "${scan.existingName}", which is already in your products. To add stock to it, open it from Products instead.',
      if (scan.confidence == 'low') 'Some details were hard to read. Check them before saving.',
      if (scan.photoIssue != null) scan.photoIssue!,
      if (scan.onDevice) 'Read by your trained product model on this phone; no photo scan was used.',
      if (scan.category == null) 'Check the suggested category.',
      ...prices,
      if (scan.scanLimit != null) '${scan.scansUsed} of ${scan.scanLimit} photo scans used this month.',
    ];

    setState(() {
      _scanning = false;
      _scanNotes = notes;
      _scanWarning = checks.join(' ');
    });
    HapticFeedback.lightImpact();
  }

  /// Fills the prices the store already knows: the saved cost and selling
  /// price of a matching product in the list, else the SRP printed on the
  /// pack as the selling price. Never makes a price up. Returns what is left
  /// for the owner to check or enter.
  List<String> _fillPrices(ProductScan scan, LiveStockItem? existing, List<String> notes) {
    // Prices filled by an earlier scan, and not changed since, belong to that
    // product; clear them so they are not saved with this one.
    if (_costFilled != null && _cost.text == _costFilled) _cost.clear();
    if (_priceFilled != null && _price.text == _priceFilled) _price.clear();
    _costFilled = _costNote = _priceFilled = _priceNote = null;

    final checks = <String>[];
    var hasCost = false;
    var hasPrice = false;

    if (existing != null && existing.costPrice > 0) {
      _costFilled = existing.costPrice.toStringAsFixed(2);
      _cost.text = _costFilled!;
      _costNote = 'Saved cost of ${existing.name}';
      notes.add('Cost: ₱$_costFilled, saved for ${existing.name}');
      hasCost = true;
    }
    if (existing != null && existing.sellingPrice > 0) {
      _priceFilled = existing.sellingPrice.toStringAsFixed(2);
      _price.text = _priceFilled!;
      _priceNote = 'Saved price of ${existing.name}';
      notes.add('Selling price: ₱$_priceFilled, saved for ${existing.name}');
      hasPrice = true;
      final srp = scan.srp;
      if (srp != null && (srp - existing.sellingPrice).abs() >= 0.005) {
        checks.add('The pack shows an SRP of ₱${srp.toStringAsFixed(2)}.');
      }
    } else if (scan.srp != null) {
      _priceFilled = scan.srp!.toStringAsFixed(2);
      _price.text = _priceFilled!;
      _priceNote = 'SRP printed on the pack';
      notes.add('Selling price: ₱$_priceFilled, the SRP printed on the pack');
      hasPrice = true;
    }

    if (hasCost && hasPrice) {
      checks.add('Check the prices before saving.');
    } else if (hasPrice) {
      checks.add('Enter the cost, and change the selling price if you sell it for a different amount.');
    } else if (hasCost) {
      checks.add('Enter the selling price.');
    } else {
      checks.add('Enter the cost and selling price.');
    }
    return checks;
  }

  Widget _scanCard() {
    final prefilled = widget.prefill != null;
    return Container(
      key: prefilled ? const Key('restock-prefill-card') : null,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: OwnerTheme.primary.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.primary.withValues(alpha: 0.25)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(Icons.document_scanner_outlined, color: OwnerTheme.primary, size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(prefilled ? 'Filled from your restock photo' : 'Scan product',
                        style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
                    const SizedBox(height: 2),
                    Text(
                      prefilled
                          ? 'Check what was filled in before you save.'
                          : 'Take a photo of the product. The name, category, barcode and count are filled in for you; you add the prices.',
                      style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (_scanning || !prefilled) const SizedBox(height: 12),
          if (_scanning)
            Row(children: [
              const SizedBox(
                  width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: OwnerTheme.primary)),
              const SizedBox(width: 10),
              Text('Reading the packaging...', style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textPrimary)),
            ])
          else if (!prefilled)
            Row(children: [
              Expanded(
                child: ElevatedButton.icon(
                  onPressed: () => _scan(takesPhotosWithCamera ? ImageSource.camera : ImageSource.gallery),
                  icon: Icon(takesPhotosWithCamera ? Icons.photo_camera : Icons.photo_library_outlined, size: 18),
                  label: Text(takesPhotosWithCamera ? 'Take photo' : 'Choose photo'),
                ),
              ),
              // The Windows app has no camera, so one button picks a file.
              if (takesPhotosWithCamera) ...[
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => _scan(ImageSource.gallery),
                    icon: const Icon(Icons.photo_library_outlined, size: 18),
                    label: const Text('Gallery'),
                  ),
                ),
              ],
            ]),
          if (!_scanning && _scanNotes.isNotEmpty) ...[
            const SizedBox(height: 10),
            for (final note in _scanNotes)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Icon(Icons.check_circle, size: 16, color: OwnerTheme.success),
                  const SizedBox(width: 6),
                  Expanded(
                      child: Text(note, style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textPrimary))),
                ]),
              ),
          ],
          if (!_scanning && _scanWarning != null) ...[
            const SizedBox(height: 8),
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Icon(Icons.info_outline, size: 16, color: OwnerTheme.warning),
              const SizedBox(width: 6),
              Expanded(
                  child: Text(_scanWarning!,
                      style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary))),
            ]),
          ],
        ],
      ),
    );
  }

  Future<void> _save() async {
    if (_saving || !_formKey.currentState!.validate()) return;
    final requested = _name.text;
      if (_recognizedDuplicate == requested.trim().toLowerCase()) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Product already recognized. Restock the existing item or enter a distinct variant name.')));
        return;
      }
    setState(() => _saving = true);
    await _fill.finish();
    if (!mounted) return;
    if (_name.text != requested || !_formKey.currentState!.validate()) {
      setState(() => _saving = false);
      return;
    }
    if (!_editing && _barcode.text.trim().isEmpty) _barcode.text = internalBarcode();
    final draft = ProductDraft(
      taxMode:_taxMode, benefitEligible:_eligible,
      name: _name.text.trim(),
      category: _category.text.trim(),
      barcode: _barcode.text.trim(),
      description: _description.text.trim(),
      costPrice: _amount(_cost) ?? 0,
      sellingPrice: _amount(_price) ?? 0,
      startingStock: {
        for (final e in _stock.entries)
          if ((int.tryParse(e.value.text.trim()) ?? 0) > 0) e.key: int.parse(e.value.text.trim()),
      },
    );
    setState(() {
      _saving = true;
      _error = null;
    });
    final existingId = widget.product?.id ?? _savedId;
    LiveProduct saved;
    try {
      saved = existingId != null
          ? await _live.updateProduct(existingId, draft)
          : await _live.createProduct(draft);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = OwnerDataService.errorMessage(e, fallback: 'Could not save the product.');
      });
      return;
    }
    try {
      if (_photo != null) {
        saved = await _live.setImage(saved.id, _photo!.bytes, _photo!.mediaType);
      } else if (_removePhoto && saved.hasImage) {
        saved = await _live.removeImage(saved.id);
      }
      ProductPhoto.evict(saved.id);
      if (!mounted) return;
      Navigator.pop(context, saved);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _savedId = saved.id;
        final why = OwnerDataService.errorMessage(e, fallback: 'Check your connection.');
        _error = 'The product was saved, but the photo did not upload. $why Tap save to try again.';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final cost = _amount(_cost);
    final price = _amount(_price);
    final margin = (cost != null && price != null && price > 0) ? (price - cost) / price * 100 : null;
    final branches = BranchScope.instance.activeBranches;

    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: Text(_editing ? 'Edit product' : 'Add product'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 120),
          children: [
            if (!_editing) ...[
              _scanCard(),
              const SizedBox(height: 12),
            ],
            _photoCard(),
            const SizedBox(height: 12),
            _Section(children: [
              _Field(
                label: 'Name',
                child: TextFormField(
                  controller: _name,
                  textCapitalization: TextCapitalization.words,
                  textInputAction: TextInputAction.next,
                  decoration: _input('e.g. Ligo Sardines 155g'),
                  validator: (v) => (v ?? '').trim().isEmpty ? 'Enter the product name' : null,
                ),
              ),
              _Field(
                label: 'Category',
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    TextFormField(
                      controller: _category,
                      onChanged: (value) {
                        _fill.cancel();
                        _manualCategory = value.trim().isNotEmpty;
                        _previousName = '';
                      },
                      textCapitalization: TextCapitalization.words,
                      textInputAction: TextInputAction.next,
                      decoration: _input('e.g. Canned Goods'),
                      validator: (v) => (v ?? '').trim().isEmpty ? 'Enter a category' : null,
                    ),
                    _fill.hint,
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: _categoryOptions.map((c) {
                        final selected = _category.text.trim().toLowerCase() == c.toLowerCase();
                        return GestureDetector(
                          onTap: () => setState(() { _fill.cancel(); _manualCategory = true; _category.text = c; }),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                            decoration: BoxDecoration(
                              color: selected
                                  ? OwnerTheme.primary.withValues(alpha: 0.1)
                                  : OwnerTheme.surfaceVariant,
                              borderRadius: BorderRadius.circular(99),
                              border: Border.all(
                                  color: selected ? OwnerTheme.primary : Colors.transparent),
                            ),
                            child: Text(c,
                                style: GoogleFonts.inter(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w600,
                                    color: selected ? OwnerTheme.primary : OwnerTheme.textSecondary)),
                          ),
                        );
                      }).toList(),
                    ),
                  ],
                ),
              ),
              _Field(
                label: 'Barcode',
                optional: true,
                child: TextFormField(
                  controller: _barcode,
                  keyboardType: TextInputType.number,
                  textInputAction: TextInputAction.next,
                  decoration: _input('Scan or type the number on the pack').copyWith(helperText: _editing ? null : 'Leave blank to generate a store barcode on save.'),
                ),
              ),
            ]),
            const SizedBox(height: 12),
            _Section(children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: _Field(
                      label: 'Cost',
                      child: _moneyField(_cost,
                          required: true,
                          note: _costFilled != null && _cost.text == _costFilled ? _costNote : null),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _Field(
                      label: BranchScope.instance.activeBranches.length > 1 ? 'Selling price (all branches)' : 'Selling price',
                      child: _moneyField(_price,
                          required: true,
                          note: _priceFilled != null && _price.text == _priceFilled ? _priceNote : null,
                          validator: (v) {
                        final p = double.tryParse((v ?? '').trim());
                        final c = _amount(_cost);
                        if (p != null && c != null && p < c) return 'Lower than cost';
                        return null;
                      }),
                    ),
                  ),
                ],
              ),
              ProductTax(price:price??0,mode:_taxMode,onChanged:(v)=>setState(()=>_taxMode=v)),
              Material(color:Colors.transparent,child:SwitchListTile(contentPadding:EdgeInsets.zero,title:const Text('Eligible for senior and PWD discounts'),
                subtitle:const Text('Enable only for qualifying products.'),value:_eligible,onChanged:(v)=>setState(()=>_eligible=v))),
              if (_editing && widget.product!.ownPriceBranches.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Text(
                    'This price is for every branch. '
                    '${widget.product!.ownPriceBranches.map((b) => '${b.branchName} (${peso(b.ownPrice!)})').join(', ')} '
                    '${widget.product!.ownPriceBranches.length == 1 ? 'has its own price' : 'have their own prices'}; '
                    'a new price here replaces ${widget.product!.ownPriceBranches.length == 1 ? 'it' : 'them'}. '
                    'To change one branch only, use ⋮ on the product screen.',
                    style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
                  ),
                ),
              if (margin != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: Text(
                    'Profit ₱${(price! - cost!).toStringAsFixed(2)} per item · ${margin.toStringAsFixed(0)}% margin',
                    style: GoogleFonts.inter(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: margin < 0 ? OwnerTheme.error : OwnerTheme.success,
                    ),
                  ),
                ),
            ]),
            if (!_editing && _stock.isNotEmpty) ...[
              const SizedBox(height: 12),
              _Section(children: [
                Text('Starting stock',
                    style: GoogleFonts.inter(
                        fontSize: 13, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
                const SizedBox(height: 10),
                ...branches.where((b) => _stock.containsKey(b.id)).map((b) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Row(children: [
                        const Icon(Icons.storefront_outlined, size: 18, color: OwnerTheme.textMuted),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(b.isMain && branches.length > 1 ? '${b.name} (main)' : b.name,
                              style: GoogleFonts.inter(fontSize: 13.5, color: OwnerTheme.textPrimary)),
                        ),
                        SizedBox(
                          width: 96,
                          child: TextFormField(
                            controller: _stock[b.id],
                            keyboardType: TextInputType.number,
                            textAlign: TextAlign.right,
                            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                            decoration: _input('0'),
                          ),
                        ),
                      ]),
                    )),
              ]),
            ],
            const SizedBox(height: 12),
            _Section(children: [
              _Field(
                label: 'Notes',
                optional: true,
                child: TextFormField(
                  controller: _description,
                  maxLines: 2,
                  decoration: _input('Size, flavor or supplier'),
                ),
              ),
            ]),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: OwnerTheme.error.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(_error!,
                    style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.error, fontWeight: FontWeight.w600)),
              ),
            ],
          ],
        ),
      ),
      bottomNavigationBar: SafeArea(
        child: Container(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
          decoration: const BoxDecoration(
            color: Colors.white,
            border: Border(top: BorderSide(color: OwnerTheme.border)),
          ),
          child: SizedBox(
            height: 46,
            child: ElevatedButton(
              onPressed: _saving ? null : _save,
              child: _saving
                  ? const SizedBox(
                      width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                  : Text(_editing || _savedId != null ? 'Save changes' : 'Add product'),
            ),
          ),
        ),
      ),
    );
  }

  Widget _moneyField(TextEditingController c,
      {bool required = false, String? note, FormFieldValidator<String>? validator}) {
    return TextFormField(
      controller: c,
      keyboardType: const TextInputType.numberWithOptions(decimal: true),
      inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'^\d*\.?\d{0,2}'))],
      decoration: _input('0.00', prefix: '₱ ').copyWith(
        helperText: note,
        helperMaxLines: 2,
        helperStyle: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.primary),
      ),
      validator: (v) {
        final n = double.tryParse((v ?? '').trim());
        if (required && n == null) return 'Required';
        return validator?.call(v);
      },
    );
  }

  InputDecoration _input(String hint, {String? prefix}) => InputDecoration(
        hintText: hint,
        prefixText: prefix,
        isDense: true,
        hintStyle: GoogleFonts.inter(fontSize: 13.5, color: OwnerTheme.textMuted),
        contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      );
}

class _Section extends StatelessWidget {
  const _Section({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 6),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: children),
    );
  }
}

class _Field extends StatelessWidget {
  const _Field({required this.label, required this.child, this.optional = false});
  final String label;
  final Widget child;
  final bool optional;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text.rich(TextSpan(children: [
            TextSpan(text: label),
            if (optional)
              TextSpan(
                  text: '  optional',
                  style: GoogleFonts.inter(fontSize: 11, fontWeight: FontWeight.w500, color: OwnerTheme.textMuted)),
          ]),
              style: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w600, color: OwnerTheme.textSecondary)),
          const SizedBox(height: 6),
          child,
        ],
      ),
    );
  }
}
