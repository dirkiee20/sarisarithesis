import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/branch_scope.dart';
import '../../core/device_platform.dart';
import '../../core/live_service.dart';
import '../../core/owner_data_service.dart';
import '../../core/restock_recognition_service.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/photo_viewer_screen.dart';
import 'product_form_screen.dart';

enum _Stage { capturing, processing, review, error, saving }

/// Restock by photo, from the Owner app: photograph the delivered products,
/// the server finds and counts the store's products in it, and the owner
/// confirms the counts before they are added to one branch's stock.
///
/// Pops with `true` when stock was added or a product was added.
class OwnerPhotoRestockScreen extends StatefulWidget {
  const OwnerPhotoRestockScreen({
    super.key,
    this.categories = const [],
    this.pickImage,
    this.recognizer = const RestockRecognitionService(),
    this.loadProducts,
    this.addStock,
    this.branches,
    this.initialBranchId,
  });

  /// Categories already used in the store, passed on to Add product.
  final List<String> categories;

  /// Test overrides. Defaults use the camera and the live catalog.
  final Future<XFile?> Function(ImageSource source)? pickImage;
  final RestockRecognitionService recognizer;
  final Future<List<LiveStockItem>> Function()? loadProducts;
  final Future<void> Function(String productId, String branchId, int quantity)? addStock;
  final List<OwnerBranch>? branches;
  final String? initialBranchId;

  @override
  State<OwnerPhotoRestockScreen> createState() => _OwnerPhotoRestockScreenState();
}

class _Line {
  _Line(this.item, this.product) : quantity = item.quantity;
  final RestockItem item;
  final LiveStockItem? product;
  int quantity;
  bool selected = true;
}

class _OwnerPhotoRestockScreenState extends State<OwnerPhotoRestockScreen> {
  final _live = const LiveService();

  _Stage _stage = _Stage.capturing;
  Uint8List? _photo;
  String? _error;
  bool _upgradeRequired = false;
  RestockResult? _result;
  List<_Line> _lines = [];
  final Set<int> _addedUnmatched = {};
  bool _changed = false;

  List<OwnerBranch> _branches = const [];
  String? _branchId;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _start());
  }

  Future<void> _start() async {
    var branches = widget.branches;
    if (branches == null) {
      try {
        await BranchScope.instance.ensureLoaded();
      } catch (_) {
        // Still let the owner scan; saving needs a branch and says so.
      }
      branches = BranchScope.instance.activeBranches;
    }
    final preferred = widget.initialBranchId ?? BranchScope.instance.selectedId;
    String? branchId;
    if (branches.any((b) => b.id == preferred)) {
      branchId = preferred;
    } else if (branches.isNotEmpty) {
      branchId = (branches.where((b) => b.isMain).firstOrNull ?? branches.first).id;
    }
    if (!mounted) return;
    setState(() {
      _branches = branches!;
      _branchId = branchId;
    });
    await _capture(takesPhotosWithCamera ? ImageSource.camera : ImageSource.gallery);
  }

  Future<void> _capture(ImageSource source) async {
    // The Windows app has no camera: choose a photo file instead.
    if (!takesPhotosWithCamera) source = ImageSource.gallery;
    setState(() {
      _stage = _Stage.capturing;
      _error = null;
      _upgradeRequired = false;
    });

    XFile? file;
    try {
      file = widget.pickImage != null
          ? await widget.pickImage!(source)
          : await ImagePicker().pickImage(source: source, maxWidth: 1600, maxHeight: 1600, imageQuality: 80);
    } catch (_) {
      _showError('Could not open the ${source == ImageSource.camera ? 'camera' : 'gallery'}. '
          'Check the app\'s permissions.');
      return;
    }
    if (!mounted) return;
    if (file == null) {
      // Cancelled before any photo was taken: leave the screen.
      if (_photo == null) {
        Navigator.of(context).pop(_changed);
      } else {
        setState(() => _stage = _result == null ? _Stage.error : _Stage.review);
      }
      return;
    }

    final bytes = await file.readAsBytes();
    if (!mounted) return;
    setState(() {
      _photo = bytes;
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
      final products = await (widget.loadProducts?.call() ?? _live.stock());
      final result = await widget.recognizer.recognize(
        imageBytes: bytes,
        mediaType: mediaType,
        catalog: products,
      );
      final byId = {for (final p in products) p.id: p};
      if (!mounted) return;
      setState(() {
        _result = result;
        _lines = [for (final item in result.items) _Line(item, byId[item.productId])];
        _stage = _Stage.review;
      });
    } on RestockRecognitionException catch (e) {
      _showError(e.message, upgradeRequired: e.upgradeRequired);
    } catch (e) {
      _showError(OwnerDataService.errorMessage(e, fallback: 'Could not read the photo. Please try again.'));
    }
  }

  void _showError(String message, {bool upgradeRequired = false}) {
    if (!mounted) return;
    setState(() {
      _error = message;
      _upgradeRequired = upgradeRequired;
      _stage = _Stage.error;
    });
  }

  OwnerBranch? get _branch => _branches.where((b) => b.id == _branchId).firstOrNull;

  /// Stock of [product] at the chosen branch, when the list has it.
  int? _branchStock(LiveStockItem? product) {
    if (product == null) return null;
    final branch = _branch;
    if (branch == null) return product.stock;
    for (final entry in product.branches) {
      if (entry.key == branch.name) return entry.value;
    }
    // Scoped to one branch, the list's stock is that branch's.
    return _branches.length == 1 ? product.stock : 0;
  }

  int get _selectedUnits => _lines.where((l) => l.selected).fold(0, (sum, l) => sum + l.quantity);
  int get _selectedProducts => _lines.where((l) => l.selected && l.quantity > 0).length;

  Future<void> _addToStock() async {
    final branchId = _branchId;
    if (branchId == null) {
      _toast('Add a branch first, then try again.');
      return;
    }
    final lines = _lines.where((l) => l.selected && l.quantity > 0).toList();
    if (lines.isEmpty) return;

    setState(() => _stage = _Stage.saving);
    var added = 0;
    final done = <_Line>[];
    try {
      for (final line in lines) {
        if (widget.addStock != null) {
          await widget.addStock!(line.item.productId, branchId, line.quantity);
        } else {
          await _live.changeStock(line.item.productId, branchId,
              delta: line.quantity, reason: 'restock', note: 'Restock (photo scan)');
        }
        added += line.quantity;
        done.add(line);
      }
    } catch (e) {
      if (!mounted) return;
      // Lines already added are unticked so a retry does not add them twice.
      setState(() {
        for (final line in done) {
          line.selected = false;
        }
        _changed = _changed || done.isNotEmpty;
        _stage = _Stage.review;
      });
      final why = OwnerDataService.errorMessage(e, fallback: 'Check your connection.');
      _toast(done.isEmpty
          ? 'Could not update stock. $why'
          : 'Added ${done.length} of ${lines.length} products, then stopped. $why Tap Add again for the rest.');
      return;
    }
    HapticFeedback.mediumImpact();
    if (!mounted) return;
    final branchName = _branch?.name;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text('Added $added unit${added == 1 ? '' : 's'} across ${lines.length} '
          'product${lines.length == 1 ? '' : 's'}${branchName != null ? ' at $branchName' : ''}.'),
    ));
    Navigator.of(context).pop(true);
  }

  Future<void> _addAsNewProduct(int index, RestockUnmatched item) async {
    final saved = await Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => ProductFormScreen(
          categories: widget.categories,
          prefill: RestockPrefill(
            name: item.label,
            photo: _photo,
            quantity: item.quantity,
            branchId: _branchId,
            note: item.note,
          ),
        ),
      ),
    );
    if (saved != null && saved != false && mounted) {
      setState(() {
        _addedUnmatched.add(index);
        _changed = true;
      });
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

  void _toast(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  // ── UI ──────────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.of(context).pop(_changed);
      },
      child: Scaffold(
        backgroundColor: OwnerTheme.background,
        appBar: AppBar(
          title: const Text('Restock by photo'),
          backgroundColor: Colors.white,
          surfaceTintColor: Colors.transparent,
          bottom: PreferredSize(
            preferredSize: const Size.fromHeight(1),
            child: Container(height: 1, color: OwnerTheme.border),
          ),
        ),
        body: SafeArea(child: _body()),
        bottomNavigationBar:
            _stage == _Stage.review || _stage == _Stage.saving ? _bottomBar() : null,
      ),
    );
  }

  Widget _body() {
    switch (_stage) {
      case _Stage.capturing:
        return _centered(
          icon: takesPhotosWithCamera ? Icons.photo_camera_outlined : Icons.photo_library_outlined,
          title: takesPhotosWithCamera ? 'Opening the camera...' : 'Choose a photo...',
          body: 'Lay the delivered products out so each one is visible.',
        );
      case _Stage.processing:
        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (_photo != null) _photoPreview(),
            const SizedBox(height: 16),
            const Center(child: CircularProgressIndicator(color: OwnerTheme.primary)),
            const SizedBox(height: 10),
            Center(child: Text('Recognizing and counting products...', style: _title(15))),
            const SizedBox(height: 4),
            Center(child: Text('This usually takes a few seconds.', style: _muted(12))),
          ],
        );
      case _Stage.error:
        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (_photo != null) _photoPreview(),
            const SizedBox(height: 12),
            _banner(
              icon: _upgradeRequired ? Icons.workspace_premium_outlined : Icons.error_outline,
              color: _upgradeRequired ? OwnerTheme.primary : OwnerTheme.error,
              text: _error ?? 'Something went wrong.',
            ),
            const SizedBox(height: 12),
            if (_upgradeRequired)
              Text('You can upgrade in Account → Plan & Upgrade.',
                  textAlign: TextAlign.center, style: _muted(12))
            else ...[
              if (takesPhotosWithCamera)
                ElevatedButton.icon(
                  onPressed: () => _capture(ImageSource.camera),
                  icon: const Icon(Icons.photo_camera),
                  label: const Text('Take another photo'),
                ),
              const SizedBox(height: 6),
              OutlinedButton.icon(
                onPressed: () => _capture(ImageSource.gallery),
                icon: const Icon(Icons.photo_library_outlined),
                label: Text(takesPhotosWithCamera ? 'Choose from gallery' : 'Choose another photo'),
              ),
            ],
          ],
        );
      case _Stage.review:
      case _Stage.saving:
        return _review();
    }
  }

  Widget _review() {
    final result = _result!;
    final totalUnits = _lines.fold<int>(0, (sum, l) => sum + l.item.quantity);
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
      children: [
        _photoPreview(),
        const SizedBox(height: 12),
        Text(
          _lines.isEmpty
              ? 'No products from your list were found'
              : 'Found ${_lines.length} product${_lines.length == 1 ? '' : 's'} · '
                  '$totalUnits unit${totalUnits == 1 ? '' : 's'}',
          style: _title(17),
        ),
        const SizedBox(height: 4),
        Text(
          'Check the counts, then add them to stock.'
          '${result.scanLimit != null ? ' Scan ${result.scansUsed} of ${result.scanLimit} this month.' : ''}',
          style: _muted(12.5),
        ),
        if (_branches.length > 1) ...[
          const SizedBox(height: 12),
          _branchPicker(),
        ],
        if (result.photoIssue != null) ...[
          const SizedBox(height: 10),
          _banner(icon: Icons.warning_amber_rounded, color: OwnerTheme.warning, text: result.photoIssue!),
        ],
        const SizedBox(height: 10),
        for (final line in _lines) _line(line),
        if (_lines.isEmpty && result.unmatched.isEmpty)
          _banner(
            icon: Icons.search_off,
            color: OwnerTheme.textSecondary,
            text: 'No products were recognized. Try a closer, well-lit photo with the labels facing the camera.',
          ),
        if (result.unmatched.isNotEmpty) ...[
          const SizedBox(height: 12),
          Text('Not in your products', style: _title(15)),
          const SizedBox(height: 4),
          Text('Add each one as a new product. Its name, photo and count are filled in for you.',
              style: _muted(12.5)),
          const SizedBox(height: 8),
          for (var i = 0; i < result.unmatched.length; i++) _unmatched(i, result.unmatched[i]),
        ],
      ],
    );
  }

  Widget _branchPicker() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Row(
        children: [
          const Icon(Icons.storefront_rounded, size: 18, color: OwnerTheme.primary),
          const SizedBox(width: 8),
          Text('Add to', style: _muted(13)),
          const SizedBox(width: 8),
          Expanded(
            child: DropdownButtonHideUnderline(
              child: DropdownButton<String>(
                key: const Key('restock-branch'),
                value: _branchId,
                isExpanded: true,
                style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary),
                items: [
                  for (final b in _branches) DropdownMenuItem(value: b.id, child: Text(b.name)),
                ],
                onChanged: _stage == _Stage.saving ? null : (id) => setState(() => _branchId = id),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _line(_Line line) {
    final needsCheck = line.item.confidence != 'high';
    final current = _branchStock(line.product);
    final disabled = _stage == _Stage.saving;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: needsCheck && line.selected ? OwnerTheme.warning.withValues(alpha: 0.6) : OwnerTheme.border,
        ),
      ),
      child: Row(
        children: [
          Checkbox(
            value: line.selected,
            activeColor: OwnerTheme.primary,
            onChanged: disabled ? null : (v) => setState(() => line.selected = v ?? false),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(line.item.productName, style: _title(14)),
                if (current != null) ...[
                  const SizedBox(height: 2),
                  Text('Stock $current → ${current + (line.selected ? line.quantity : 0)}', style: _muted(12)),
                ],
                if (needsCheck || line.item.note != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    line.item.note ?? 'Please check this count',
                    style: GoogleFonts.inter(
                      fontSize: 12,
                      color: needsCheck ? OwnerTheme.warning : OwnerTheme.textSecondary,
                    ),
                  ),
                ],
              ],
            ),
          ),
          IconButton(
            tooltip: 'One less',
            onPressed: disabled || !line.selected || line.quantity <= 1
                ? null
                : () => setState(() => line.quantity--),
            icon: const Icon(Icons.remove_circle_outline),
          ),
          SizedBox(
            width: 34,
            child: Text(
              '+${line.quantity}',
              textAlign: TextAlign.center,
              style: GoogleFonts.inter(
                fontSize: 15,
                fontWeight: FontWeight.w700,
                color: line.selected ? OwnerTheme.success : OwnerTheme.textSecondary,
              ),
            ),
          ),
          IconButton(
            tooltip: 'One more',
            onPressed: disabled || !line.selected || line.quantity >= 999
                ? null
                : () => setState(() => line.quantity++),
            icon: const Icon(Icons.add_circle_outline),
          ),
        ],
      ),
    );
  }

  Widget _unmatched(int index, RestockUnmatched item) {
    final added = _addedUnmatched.contains(index);
    return Container(
      key: Key('unmatched-$index'),
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(added ? Icons.check_circle : Icons.help_outline,
                  color: added ? OwnerTheme.success : OwnerTheme.textSecondary),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(item.label, style: _title(14)),
                    if (item.note != null) ...[
                      const SizedBox(height: 2),
                      Text(item.note!, style: _muted(12)),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Text('× ${item.quantity}', style: _title(15)),
            ],
          ),
          const SizedBox(height: 10),
          if (added)
            Text(
              'Added to your products with ${item.quantity} in stock.',
              style: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w600, color: OwnerTheme.success),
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
    );
  }

  Widget _bottomBar() {
    final saving = _stage == _Stage.saving;
    final units = _selectedUnits;
    return SafeArea(
      child: Container(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
        decoration: const BoxDecoration(
          color: Colors.white,
          border: Border(top: BorderSide(color: OwnerTheme.border)),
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
                  backgroundColor: OwnerTheme.primary,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
                child: saving
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : Text(units == 0
                        ? 'Nothing selected'
                        : 'Add $units to stock ($_selectedProducts item${_selectedProducts == 1 ? '' : 's'})'),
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
                constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.42),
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
                        Text('Full screen',
                            style: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w600, color: Colors.white)),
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
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color),
          const SizedBox(width: 10),
          Expanded(child: Text(text, style: GoogleFonts.inter(fontSize: 13.5, color: OwnerTheme.textPrimary))),
        ],
      ),
    );
  }

  Widget _centered({required IconData icon, required String title, required String body}) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 48, color: OwnerTheme.primary),
            const SizedBox(height: 10),
            Text(title, style: _title(15)),
            const SizedBox(height: 6),
            Text(body, textAlign: TextAlign.center, style: _muted(12.5)),
          ],
        ),
      ),
    );
  }

  TextStyle _title(double size) =>
      GoogleFonts.inter(fontSize: size, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary);
  TextStyle _muted(double size) => GoogleFonts.inter(fontSize: size, color: OwnerTheme.textSecondary);
}
