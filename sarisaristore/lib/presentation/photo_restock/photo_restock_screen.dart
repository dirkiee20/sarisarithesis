import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:sizer/sizer.dart';

import '../../core/app_export.dart';
import '../../core/device_platform.dart';
import '../../services/plan_service.dart';
import '../../services/product_service.dart';
import '../../services/on_device/on_device_stock_recognizer.dart';
import '../../services/stock_recognition_service.dart';
import '../add_product_screen/add_product_screen.dart';
import 'photo_viewer_screen.dart';

enum _Stage { capturing, processing, review, error, saving }

/// Restock by photo: the cashier photographs the delivered products, the
/// server identifies and counts them, and the cashier confirms the counts
/// before they are added to stock.
///
/// Pops with `true` when stock was added.
class PhotoRestockScreen extends StatefulWidget {
  /// Optional overrides, used by tests. Defaults use the real camera,
  /// local database and backend.
  final Future<XFile?> Function(ImageSource source)? pickImage;
  final Future<bool> Function()? requestCameraPermission;
  final ProductService? productService;
  final StockRecognizer? recognitionService;

  const PhotoRestockScreen({
    super.key,
    this.pickImage,
    this.requestCameraPermission,
    this.productService,
    this.recognitionService,
  });

  @override
  State<PhotoRestockScreen> createState() => _PhotoRestockScreenState();
}

class _ReviewLine {
  final RecognizedStockItem item;
  final int currentStock;
  int quantity;
  bool selected;

  _ReviewLine(this.item, this.currentStock)
      : quantity = item.quantity,
        selected = true;
}

class _PhotoRestockScreenState extends State<PhotoRestockScreen> {
  final ImagePicker _picker = ImagePicker();
  late final ProductService _productService =
      widget.productService ?? ProductService();
  StockRecognizer? _recognizer;

  _Stage _stage = _Stage.capturing;
  Uint8List? _photo;
  XFile? _photoFile;

  /// Unmatched items saved as new products from this screen.
  final Set<int> _addedUnmatched = {};
  String? _errorMessage;
  bool _upgradeRequired = false;
  StockRecognitionResult? _result;
  List<_ReviewLine> _lines = [];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _start());
  }

  Future<void> _start() async {
    final plan = await PlanService().cached();
    if (plan != null && !plan.photoRestock) {
      _showError(
        'Restock by photo is not included in the ${plan.name} plan. '
        'Upgrade to Pro to add stock by taking a picture.',
        upgradeRequired: true,
      );
      return;
    }
    await _capture(ImageSource.camera);
  }

  Future<void> _capture(ImageSource source) async {
    // The Windows app has no camera: choose a photo file instead.
    if (!takesPhotosWithCamera) source = ImageSource.gallery;
    setState(() {
      _stage = _Stage.capturing;
      _errorMessage = null;
      _upgradeRequired = false;
    });

    if (source == ImageSource.camera && !kIsWeb) {
      final granted = await (widget.requestCameraPermission?.call() ??
          Permission.camera.request().then((status) => status.isGranted));
      if (!granted) {
        _showError(
          'Camera access is needed to take a restock photo. '
          'Allow it in your phone settings, or choose a photo from the gallery.',
        );
        return;
      }
    }

    XFile? file;
    try {
      file = widget.pickImage != null
          ? await widget.pickImage!(source)
          : await _picker.pickImage(
              source: source,
              maxWidth: 1600,
              maxHeight: 1600,
              imageQuality: 80,
            );
    } catch (e) {
      _showError('Could not open the ${source == ImageSource.camera ? 'camera' : 'gallery'}: $e');
      return;
    }

    if (file == null) {
      // Cancelled before any photo was taken: leave the screen.
      if (_photo == null && mounted) {
        Navigator.of(context).pop(false);
      } else if (mounted) {
        setState(() => _stage = _result == null ? _Stage.error : _Stage.review);
      }
      return;
    }

    final bytes = await file.readAsBytes();
    setState(() {
      _photo = bytes;
      _photoFile = file;
      _addedUnmatched.clear();
      _stage = _Stage.processing;
    });
    await _recognize(bytes, _mediaTypeFor(file));
  }

  String _mediaTypeFor(XFile file) {
    final mime = file.mimeType;
    if (mime != null && mime.startsWith('image/')) return mime;
    final name = file.name.toLowerCase();
    if (name.endsWith('.png')) return 'image/png';
    if (name.endsWith('.webp')) return 'image/webp';
    return 'image/jpeg';
  }

  Future<void> _recognize(Uint8List bytes, String mediaType) async {
    try {
      final products = await _productService.getAllProducts();
      // On-phone model when bundled (free, offline), otherwise the cloud.
      final recognizer = _recognizer ??=
          widget.recognitionService ?? await resolveStockRecognizer();
      final result = await recognizer.recognize(
        imageBytes: bytes,
        mediaType: mediaType,
        catalog: products,
      );
      final stockById = {for (final p in products) p.id!: p.stock};
      if (!mounted) return;
      setState(() {
        _result = result;
        _lines = result.items
            .map((item) => _ReviewLine(item, stockById[item.productId] ?? 0))
            .toList();
        _stage = _Stage.review;
      });
    } on StockRecognitionException catch (e) {
      _showError(e.message, upgradeRequired: e.upgradeRequired);
    } catch (e) {
      _showError('Could not read the photo: $e');
    }
  }

  void _showError(String message, {bool upgradeRequired = false}) {
    if (!mounted) return;
    setState(() {
      _errorMessage = message;
      _upgradeRequired = upgradeRequired;
      _stage = _Stage.error;
    });
  }

  int get _selectedUnits => _lines
      .where((l) => l.selected)
      .fold(0, (sum, l) => sum + l.quantity);

  int get _selectedProducts =>
      _lines.where((l) => l.selected && l.quantity > 0).length;

  Future<void> _addToStock() async {
    final quantities = {
      for (final line in _lines)
        if (line.selected && line.quantity > 0) line.item.productId: line.quantity,
    };
    if (quantities.isEmpty) return;

    setState(() => _stage = _Stage.saving);
    try {
      final units = await _productService.addStockBatch(
        quantities,
        reason: 'Restock (photo scan)',
        notes: 'Counted from a photo; confirmed by cashier.',
      );
      HapticFeedback.mediumImpact();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Added $units unit${units == 1 ? '' : 's'} across '
            '${quantities.length} product${quantities.length == 1 ? '' : 's'}.',
          ),
          backgroundColor: AppTheme.successLight,
        ),
      );
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _stage = _Stage.review);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Could not update stock: $e'),
          backgroundColor: AppTheme.errorLight,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(
        backgroundColor: AppTheme.lightTheme.colorScheme.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        title: Text(
          'Restock by photo',
          style: AppTheme.lightTheme.textTheme.titleLarge?.copyWith(
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
      body: SafeArea(child: _buildBody()),
      bottomNavigationBar: _stage == _Stage.review || _stage == _Stage.saving
          ? _buildBottomBar()
          : null,
    );
  }

  Widget _buildBody() {
    switch (_stage) {
      case _Stage.capturing:
        return _centered(
          icon: takesPhotosWithCamera ? Icons.photo_camera_outlined : Icons.photo_library_outlined,
          title: takesPhotosWithCamera ? 'Opening the camera...' : 'Choose a photo...',
          body: takesPhotosWithCamera
              ? 'Lay the products out so each one is visible, then take the photo.'
              : 'Pick a photo of the products, with each one visible.',
        );
      case _Stage.processing:
        return ListView(
          padding: const EdgeInsets.all(12),
          children: [
            if (_photo != null) _photoPreview(),
            const SizedBox(height: 14),
            const Center(child: CircularProgressIndicator()),
            const SizedBox(height: 10),
            Center(
              child: Text(
                'Recognizing and counting products...',
                style: AppTheme.lightTheme.textTheme.titleMedium,
              ),
            ),
            const SizedBox(height: 4),
            Center(
              child: Text(
                'This usually takes a few seconds.',
                style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                  color: AppTheme.textSecondaryLight,
                ),
              ),
            ),
          ],
        );
      case _Stage.error:
        return ListView(
          padding: const EdgeInsets.all(12),
          children: [
            if (_photo != null) _photoPreview(),
            const SizedBox(height: 10),
            _banner(
              icon: _upgradeRequired ? Icons.workspace_premium_outlined : Icons.error_outline,
              color: _upgradeRequired ? AppTheme.primaryLight : AppTheme.errorLight,
              text: _errorMessage ?? 'Something went wrong.',
            ),
            const SizedBox(height: 10),
            if (!_upgradeRequired) ...[
              if (takesPhotosWithCamera) ...[
                ElevatedButton.icon(
                  onPressed: () => _capture(ImageSource.camera),
                  icon: const Icon(Icons.photo_camera),
                  label: const Text('Take another photo'),
                ),
                const SizedBox(height: 6),
              ],
              OutlinedButton.icon(
                onPressed: () => _capture(ImageSource.gallery),
                icon: const Icon(Icons.photo_library_outlined),
                label: Text(takesPhotosWithCamera ? 'Choose from gallery' : 'Choose another photo'),
              ),
              const SizedBox(height: 6),
            ],
            if (_upgradeRequired) ...[
              Text(
                'The store owner can upgrade in the Owner app: Account → Plan & Upgrade.',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 6),
            ],
            TextButton(
              onPressed: () => Navigator.of(context).pop(false),
              child: const Text('Add stock manually instead'),
            ),
          ],
        );
      case _Stage.review:
      case _Stage.saving:
        return _buildReview();
    }
  }

  Widget _buildReview() {
    final result = _result!;
    final totalUnits = _lines.fold<int>(0, (sum, l) => sum + l.item.quantity);

    return ListView(
      padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 2.h),
      children: [
        _photoPreview(),
        const SizedBox(height: 10),
        Text(
          _lines.isEmpty
              ? 'No products from your list were found'
              : 'Found ${_lines.length} product${_lines.length == 1 ? '' : 's'} · $totalUnits unit${totalUnits == 1 ? '' : 's'}',
          style: AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          'Check the counts, then add them to stock.'
          '${result.onDevice ? ' Counted on this phone, no internet needed.' : ''}'
          '${result.scanLimit != null ? ' Scan ${result.scansUsed} of ${result.scanLimit} this month.' : ''}',
          style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
            color: AppTheme.textSecondaryLight,
          ),
        ),
        if (result.photoIssue != null) ...[
          const SizedBox(height: 8),
          _banner(
            icon: Icons.warning_amber_rounded,
            color: AppTheme.warningLight,
            text: result.photoIssue!,
          ),
        ],
        const SizedBox(height: 8),
        ..._lines.map(_buildLine),
        if (_lines.isEmpty && result.unmatched.isEmpty)
          _banner(
            icon: Icons.search_off,
            color: AppTheme.textSecondaryLight,
            text: 'No products were recognized. Try a closer, well-lit photo with the labels facing the camera.',
          ),
        if (result.unmatched.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(
            'Not in your products',
            style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            'Add each one as a new product. Its name, photo and count are filled in for you.',
            style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
              color: AppTheme.textSecondaryLight,
            ),
          ),
          const SizedBox(height: 6),
          for (var i = 0; i < result.unmatched.length; i++)
            _buildUnmatched(i, result.unmatched[i]),
        ],
      ],
    );
  }

  Widget _buildUnmatched(int index, UnmatchedStockItem item) {
    final added = _addedUnmatched.contains(index);
    return Card(
      key: Key('unmatched-$index'),
      margin: EdgeInsets.only(bottom: 1.h),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Icon(
                    added ? Icons.check_circle : Icons.help_outline,
                    color: added ? AppTheme.successLight : AppTheme.textSecondaryLight,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        item.label,
                        style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (item.note != null) ...[
                        const SizedBox(height: 2),
                        Text(
                          item.note!,
                          style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                            color: AppTheme.textSecondaryLight,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  '× ${item.quantity}',
                  style: AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            if (added)
              Text(
                'Added to your products with ${item.quantity} in stock.',
                style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                  color: AppTheme.successLight,
                  fontWeight: FontWeight.w600,
                ),
              )
            else
              OutlinedButton.icon(
                key: Key('add-unmatched-$index'),
                onPressed: _stage == _Stage.saving ? null : () => _addAsNewProduct(index, item),
                icon: const Icon(Icons.add),
                label: const Text('Add as new product'),
              ),
          ],
        ),
      ),
    );
  }

  /// Opens Add product filled in with what the photo showed.
  Future<void> _addAsNewProduct(int index, UnmatchedStockItem item) async {
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => AddProductScreen(
          productService: widget.productService,
          prefill: RestockPrefill(
            name: item.label,
            photo: _photoFile,
            quantity: item.quantity,
            note: item.note,
          ),
        ),
      ),
    );
    if (saved == true && mounted) {
      setState(() => _addedUnmatched.add(index));
    }
  }

  Future<void> _openFullScreen() async {
    final photo = _photo;
    if (photo == null) return;
    final retake = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => PhotoViewerScreen(
          photo: photo,
          retakeLabel: takesPhotosWithCamera ? 'Retake' : 'Choose again',
          retakeIcon: takesPhotosWithCamera ? Icons.photo_camera_outlined : Icons.photo_library_outlined,
        ),
      ),
    );
    if (retake == true && mounted && _stage != _Stage.saving) {
      await _capture(ImageSource.camera);
    }
  }

  Widget _buildLine(_ReviewLine line) {
    final needsCheck = line.item.confidence != 'high';
    final newStock = line.currentStock + (line.selected ? line.quantity : 0);

    return Card(
      margin: EdgeInsets.only(bottom: 1.2.h),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(
          color: needsCheck && line.selected
              ? AppTheme.warningLight.withValues(alpha: 0.6)
              : AppTheme.dividerLight,
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Checkbox(
              value: line.selected,
              onChanged: _stage == _Stage.saving
                  ? null
                  : (v) => setState(() => line.selected = v ?? false),
            ),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    line.item.productName,
                    style: AppTheme.lightTheme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    'Stock ${line.currentStock} → $newStock',
                    style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                      color: AppTheme.textSecondaryLight,
                    ),
                  ),
                  if (needsCheck) ...[
                    const SizedBox(height: 4),
                    Row(
                      children: [
                        Icon(Icons.visibility_outlined,
                            size: 14, color: AppTheme.warningLight),
                        const SizedBox(width: 4),
                        Flexible(
                          child: Text(
                            line.item.note ?? 'Please check this count',
                            style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                              color: AppTheme.warningLight,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ] else if (line.item.note != null) ...[
                    const SizedBox(height: 4),
                    Text(
                      line.item.note!,
                      style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                        color: AppTheme.textSecondaryLight,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            _stepper(line),
          ],
        ),
      ),
    );
  }

  Widget _stepper(_ReviewLine line) {
    final disabled = _stage == _Stage.saving || !line.selected;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          tooltip: 'One less',
          onPressed: disabled || line.quantity <= 1
              ? null
              : () => setState(() => line.quantity--),
          icon: const Icon(Icons.remove_circle_outline),
        ),
        SizedBox(
          width: 9.w,
          child: Text(
            '+${line.quantity}',
            textAlign: TextAlign.center,
            style: AppTheme.lightTheme.textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w700,
              color: line.selected ? AppTheme.successLight : AppTheme.textSecondaryLight,
            ),
          ),
        ),
        IconButton(
          tooltip: 'One more',
          onPressed: disabled || line.quantity >= 999
              ? null
              : () => setState(() => line.quantity++),
          icon: const Icon(Icons.add_circle_outline),
        ),
      ],
    );
  }

  Widget _buildBottomBar() {
    final saving = _stage == _Stage.saving;
    final units = _selectedUnits;
    return SafeArea(
      child: Container(
        padding: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 1.5.h),
        decoration: BoxDecoration(
          color: AppTheme.lightTheme.colorScheme.surface,
          border: Border(top: BorderSide(color: AppTheme.dividerLight)),
        ),
        child: Row(
          children: [
            OutlinedButton.icon(
              onPressed: saving ? null : () => _capture(ImageSource.camera),
              icon: Icon(takesPhotosWithCamera ? Icons.photo_camera_outlined : Icons.photo_library_outlined),
              label: Text(takesPhotosWithCamera ? 'Retake' : 'Choose again'),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: ElevatedButton(
                onPressed: saving || units == 0 ? null : _addToStock,
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppTheme.primaryLight,
                  foregroundColor: Colors.white,
                  padding: EdgeInsets.symmetric(vertical: 1.6.h),
                ),
                child: saving
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : Text(
                        units == 0
                            ? 'Nothing selected'
                            : 'Add $units to stock ($_selectedProducts item${_selectedProducts == 1 ? '' : 's'})',
                      ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// The whole photo, never cropped: it keeps its own shape (a phone photo
  /// is 3:4 portrait) on a dark panel, up to 42% of the screen height. Tap
  /// it for full screen.
  Widget _photoPreview() {
    final canOpen = _stage == _Stage.review || _stage == _Stage.error;
    return ClipRRect(
      borderRadius: BorderRadius.circular(14),
      child: Material(
        color: const Color(0xFF111418),
        child: InkWell(
          key: const Key('restock-photo'),
          onTap: canOpen ? _openFullScreen : null,
          child: Stack(
            children: [
              ConstrainedBox(
                constraints: BoxConstraints(maxHeight: 42.h),
                child: Image.memory(
                  _photo!,
                  width: double.infinity,
                  fit: BoxFit.contain,
                  gaplessPlayback: true,
                  semanticLabel: 'Restock photo',
                ),
              ),
              if (canOpen)
                Positioned(
                  right: 10,
                  bottom: 10,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.7),
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.fullscreen, size: 18, color: Colors.white),
                        const SizedBox(width: 4),
                        Text(
                          'Full screen',
                          style: AppTheme.lightTheme.textTheme.labelMedium?.copyWith(
                            color: Colors.white,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _banner({required IconData icon, required Color color, required String text}) {
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
              style: AppTheme.lightTheme.textTheme.bodyMedium?.copyWith(
                color: AppTheme.textPrimaryLight,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _centered({required IconData icon, required String title, required String body}) {
    return Center(
      child: Padding(
        padding: EdgeInsets.all(8.w),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 48, color: AppTheme.primaryLight),
            const SizedBox(height: 10),
            Text(title, style: AppTheme.lightTheme.textTheme.titleMedium),
            const SizedBox(height: 6),
            Text(
              body,
              textAlign: TextAlign.center,
              style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
                color: AppTheme.textSecondaryLight,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Exposed for the stock tab so it can be opened with a single call.
Future<bool> openPhotoRestock(BuildContext context) async {
  final added = await Navigator.of(context).push<bool>(
    MaterialPageRoute(builder: (_) => const PhotoRestockScreen()),
  );
  return added == true;
}
