import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/branch_scope.dart';
import '../../core/live_service.dart';
import '../../core/owner_data_service.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/product_photo.dart';
import 'product_form_screen.dart';

/// One product: prices, stock at each branch, and why the stock moved.
/// Pops with `true` when the product was changed or deleted.
class ProductDetailsScreen extends StatefulWidget {
  const ProductDetailsScreen({super.key, required this.product, this.categories = const []});

  /// The row from the products list (see OwnerDataService.loadProducts).
  final Map<String, dynamic> product;
  final List<String> categories;

  @override
  State<ProductDetailsScreen> createState() => _ProductDetailsScreenState();
}

class _ProductDetailsScreenState extends State<ProductDetailsScreen> {
  final _live = const LiveService();
  LiveProduct? _product;
  List<StockMovement>? _movements;
  bool _movementsFailed = false;
  bool _changed = false;

  String? get _liveId => widget.product['liveId'] as String?;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = _liveId;
    if (id == null) return;
    await BranchScope.instance.ensureLoaded();
    await Future.wait([
      _live.product(id).then((p) {
        if (mounted) setState(() => _product = p);
      }).catchError((_) {}),
      _live.movements(id).then((list) {
        if (mounted) setState(() => _movements = list);
      }).catchError((_) {
        if (mounted) setState(() => _movementsFailed = true);
      }),
    ]);
  }

  // ── What to show, from the live product when loaded or the list row ──────

  String get _name => _product?.name ?? (widget.product['name'] ?? '').toString();
  String get _category => _product?.category ?? (widget.product['category'] ?? '').toString();
  int get _totalStock => _product?.stock ?? (widget.product['stock'] as int? ?? 0);
  String get _imageVersion => _product?.imageUpdatedAt ?? (widget.product['imageUpdatedAt'] ?? '').toString();

  void _showPhoto() {
    showDialog<void>(
      context: context,
      builder: (ctx) => Dialog(
        insetPadding: const EdgeInsets.all(24),
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        child: GestureDetector(
          onTap: () => Navigator.pop(ctx),
          child: LayoutBuilder(
            builder: (_, c) => ProductPhoto(
              productId: _liveId,
              version: _imageVersion,
              size: c.maxWidth,
              radius: 0,
              iconSize: 40,
            ),
          ),
        ),
      ),
    );
  }

  /// Stock at every active branch (0 where the product was never stocked),
  /// limited to the selected branch when the owner picked one.
  List<BranchStockLine> get _branchLines {
    final scope = BranchScope.instance;
    final known = {for (final b in _product?.branches ?? const <BranchStockLine>[]) b.branchId: b};
    final lines = <BranchStockLine>[];
    for (final b in scope.activeBranches) {
      if (scope.selectedId != null && scope.selectedId != b.id) continue;
      lines.add(known[b.id] ??
          BranchStockLine({'branchId': b.id, 'branchName': b.name, 'stock': 0}));
    }
    if (lines.isEmpty && _product != null) return _product!.branches;
    return lines;
  }

  // ── Actions ─────────────────────────────────────────────────────────────

  Future<void> _edit() async {
    final p = _product;
    if (p == null) return;
    final saved = await Navigator.push<LiveProduct>(
      context,
      MaterialPageRoute(builder: (_) => ProductFormScreen(product: p, categories: widget.categories)),
    );
    if (saved == null || !mounted) return;
    _changed = true;
    _toast('Product updated.');
    _load();
  }

  Future<void> _delete() async {
    final p = _product;
    if (p == null) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete product?'),
        content: Text(
            '${p.name} will be removed from every branch. Past sales stay in your reports.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: TextButton.styleFrom(foregroundColor: OwnerTheme.error),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await _live.deleteProduct(p.id);
      if (!mounted) return;
      _toast('${p.name} deleted.');
      Navigator.pop(context, true);
    } catch (e) {
      _toast(OwnerDataService.errorMessage(e, fallback: 'Could not delete the product.'));
    }
  }

  Future<void> _adjust(BranchStockLine line) async {
    final p = _product;
    if (p == null) return;
    final result = await showModalBottomSheet<_StockChange>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
      builder: (_) => _AdjustSheet(line: line, productName: p.name),
    );
    if (result == null || !mounted) return;
    try {
      final stock = await _live.changeStock(p.id, line.branchId,
          delta: result.delta, count: result.count, reason: result.reason);
      if (!mounted) return;
      _changed = true;
      _toast('${line.branchName}: $stock in stock.');
      _load();
    } catch (e) {
      _toast(OwnerDataService.errorMessage(e, fallback: 'Could not change the stock.'));
    }
  }

  void _toast(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  // ── UI ──────────────────────────────────────────────────────────────────

  Color _stockColor(int stock) {
    if (stock <= 0) return OwnerTheme.error;
    if (stock <= 10) return OwnerTheme.warning;
    return OwnerTheme.success;
  }

  @override
  Widget build(BuildContext context) {
    final canManage = _liveId != null;
    final p = _product;
    final price = p != null ? '₱${p.sellingPrice.toStringAsFixed(2)}' : (widget.product['price'] ?? '').toString();

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.pop(context, _changed);
      },
      child: Scaffold(
        backgroundColor: OwnerTheme.background,
        appBar: AppBar(
          title: const Text('Product'),
          backgroundColor: Colors.white,
          surfaceTintColor: Colors.transparent,
          actions: [
            if (canManage) ...[
              IconButton(
                tooltip: 'Edit',
                onPressed: p == null ? null : _edit,
                icon: const Icon(Icons.edit_outlined, size: 21),
              ),
              IconButton(
                tooltip: 'Delete',
                onPressed: p == null ? null : _delete,
                icon: const Icon(Icons.delete_outline_rounded, size: 22),
              ),
              const SizedBox(width: 4),
            ],
          ],
          bottom: PreferredSize(
            preferredSize: const Size.fromHeight(1),
            child: Container(height: 1, color: OwnerTheme.border),
          ),
        ),
        body: RefreshIndicator(
          onRefresh: _load,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
            children: [
              // Header
              _Card(
                child: Row(children: [
                  GestureDetector(
                    onTap: _imageVersion.isEmpty ? null : _showPhoto,
                    child: ProductPhoto(
                      productId: _liveId,
                      version: _imageVersion,
                      size: 56,
                      radius: 12,
                      iconSize: 24,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(_name,
                          style: GoogleFonts.inter(
                              fontSize: 16, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
                      const SizedBox(height: 2),
                      Text(
                        [_category, if (p != null && p.barcode.isNotEmpty) p.barcode].join(' · '),
                        style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted),
                      ),
                    ]),
                  ),
                ]),
              ),
              const SizedBox(height: 12),

              // Numbers
              Row(children: [
                Expanded(child: _Stat(label: 'Selling price', value: price)),
                const SizedBox(width: 10),
                Expanded(
                    child: _Stat(
                        label: 'Cost',
                        value: p == null ? '—' : '₱${p.costPrice.toStringAsFixed(2)}')),
                const SizedBox(width: 10),
                Expanded(
                  child: _Stat(
                    label: 'In stock',
                    value: '$_totalStock',
                    valueColor: _stockColor(_totalStock),
                  ),
                ),
              ]),
              if (p != null) ...[
                const SizedBox(height: 8),
                Text(
                  'Profit ₱${(p.sellingPrice - p.costPrice).toStringAsFixed(2)} per item · ${p.margin.toStringAsFixed(0)}% margin',
                  style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
                ),
              ],
              if (p != null && p.description.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(p.description, style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted)),
              ],

              if (canManage) ...[
                const _SectionTitle('Stock per branch'),
                _Card(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
                  child: p == null
                      ? const _Muted('Loading…')
                      : Column(
                          children: [
                            for (final (i, line) in _branchLines.indexed) ...[
                              if (i > 0) const Divider(height: 1, color: OwnerTheme.border),
                              Padding(
                                padding: const EdgeInsets.symmetric(vertical: 8),
                                child: Row(children: [
                                  const Icon(Icons.storefront_outlined, size: 18, color: OwnerTheme.textMuted),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text(line.branchName,
                                        style: GoogleFonts.inter(fontSize: 13.5, color: OwnerTheme.textPrimary)),
                                  ),
                                  Text('${line.stock}',
                                      style: GoogleFonts.inter(
                                          fontSize: 14,
                                          fontWeight: FontWeight.w700,
                                          color: line.stock <= 0
                                              ? OwnerTheme.error
                                              : line.stock <= 10
                                                  ? OwnerTheme.warning
                                                  : OwnerTheme.textPrimary)),
                                  const SizedBox(width: 10),
                                  OutlinedButton(
                                    onPressed: () => _adjust(line),
                                    style: OutlinedButton.styleFrom(
                                      minimumSize: const Size(0, 32),
                                      padding: const EdgeInsets.symmetric(horizontal: 12),
                                      side: const BorderSide(color: OwnerTheme.border),
                                      foregroundColor: OwnerTheme.textPrimary,
                                      textStyle: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w600),
                                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                                    ),
                                    child: const Text('Adjust'),
                                  ),
                                ]),
                              ),
                            ],
                          ],
                        ),
                ),
                const _SectionTitle('Stock history'),
                _Card(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                  child: _movementsView(),
                ),
              ] else ...[
                const SizedBox(height: 16),
                const _Muted('Stock here is from the last sync of the cashier app.'),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _movementsView() {
    final list = _movements;
    if (list == null) return _Muted(_movementsFailed ? 'Could not load stock history.' : 'Loading…');
    if (list.isEmpty) return const _Muted('No stock changes yet.');
    final showBranch = BranchScope.instance.selectedId == null && BranchScope.instance.activeBranches.length > 1;
    return Column(
      children: list.take(30).map((m) {
        final up = m.delta > 0;
        final detail = [
          whenLabel(m.occurredAt),
          if (m.userName.isNotEmpty) m.userName,
          if (showBranch && m.branchName.isNotEmpty) m.branchName,
        ].join(' · ');
        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(m.reasonLabel,
                    style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
                Text(detail, style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted)),
              ]),
            ),
            Text('${up ? '+' : ''}${m.delta}',
                style: GoogleFonts.inter(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: up ? OwnerTheme.success : OwnerTheme.textSecondary)),
          ]),
        );
      }).toList(),
    );
  }
}

// ── Stock adjustment sheet ───────────────────────────────────────────────

class _StockChange {
  const _StockChange({this.delta, this.count, this.reason});
  final int? delta;
  final int? count;
  final String? reason;
}

enum _Mode { add, remove, count }

class _AdjustSheet extends StatefulWidget {
  const _AdjustSheet({required this.line, required this.productName});
  final BranchStockLine line;
  final String productName;

  @override
  State<_AdjustSheet> createState() => _AdjustSheetState();
}

class _AdjustSheetState extends State<_AdjustSheet> {
  _Mode _mode = _Mode.add;
  String _reason = 'damaged';
  final _qty = TextEditingController();

  static const _removeReasons = {
    'damaged': 'Damaged',
    'expired': 'Expired',
    'adjustment': 'Other',
  };

  @override
  void dispose() {
    _qty.dispose();
    super.dispose();
  }

  int? get _value => int.tryParse(_qty.text.trim());

  int? get _after {
    final v = _value;
    if (v == null) return null;
    switch (_mode) {
      case _Mode.add:
        return widget.line.stock + v;
      case _Mode.remove:
        return widget.line.stock - v;
      case _Mode.count:
        return v;
    }
  }

  bool get _valid {
    final v = _value;
    if (v == null) return false;
    if (_mode == _Mode.count) return v >= 0 && v != widget.line.stock;
    return v > 0;
  }

  void _submit() {
    if (!_valid) return;
    final v = _value!;
    Navigator.pop(
      context,
      switch (_mode) {
        _Mode.add => _StockChange(delta: v, reason: 'restock'),
        _Mode.remove => _StockChange(delta: -v, reason: _reason),
        _Mode.count => _StockChange(count: v),
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final after = _after;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 12, 16, 16 + MediaQuery.of(context).viewInsets.bottom),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 36,
                height: 4,
                decoration: BoxDecoration(color: OwnerTheme.border, borderRadius: BorderRadius.circular(2)),
              ),
            ),
            const SizedBox(height: 14),
            Text('Adjust stock',
                style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
            const SizedBox(height: 2),
            Text('${widget.productName} · ${widget.line.branchName} · ${widget.line.stock} in stock',
                style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted)),
            const SizedBox(height: 14),
            SizedBox(
              width: double.infinity,
              child: SegmentedButton<_Mode>(
                segments: const [
                  ButtonSegment(value: _Mode.add, label: Text('Add')),
                  ButtonSegment(value: _Mode.remove, label: Text('Remove')),
                  ButtonSegment(value: _Mode.count, label: Text('Set count')),
                ],
                selected: {_mode},
                showSelectedIcon: false,
                style: SegmentedButton.styleFrom(
                  textStyle: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w600),
                  selectedBackgroundColor: OwnerTheme.primary.withValues(alpha: 0.1),
                  selectedForegroundColor: OwnerTheme.primary,
                  side: const BorderSide(color: OwnerTheme.border),
                ),
                onSelectionChanged: (s) => setState(() => _mode = s.first),
              ),
            ),
            const SizedBox(height: 14),
            TextField(
              controller: _qty,
              autofocus: true,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              onChanged: (_) => setState(() {}),
              onSubmitted: (_) => _submit(),
              decoration: InputDecoration(
                isDense: true,
                labelText: _mode == _Mode.count ? 'Counted on the shelf' : 'Quantity',
                contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
              ),
            ),
            if (_mode == _Mode.remove) ...[
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: _removeReasons.entries
                    .map((e) => ChoiceChip(
                          label: Text(e.value),
                          selected: _reason == e.key,
                          showCheckmark: false,
                          labelStyle: GoogleFonts.inter(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                              color: _reason == e.key ? OwnerTheme.primary : OwnerTheme.textSecondary),
                          selectedColor: OwnerTheme.primary.withValues(alpha: 0.1),
                          side: BorderSide(color: _reason == e.key ? OwnerTheme.primary : OwnerTheme.border),
                          onSelected: (_) => setState(() => _reason = e.key),
                        ))
                    .toList(),
              ),
            ],
            const SizedBox(height: 12),
            Text(
              after == null ? ' ' : 'New stock: $after',
              style: GoogleFonts.inter(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: after != null && after < 0 ? OwnerTheme.error : OwnerTheme.textSecondary,
              ),
            ),
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              height: 46,
              child: ElevatedButton(onPressed: _valid ? _submit : null, child: const Text('Save')),
            ),
          ],
        ),
      ),
    );
  }
}

// ── Small pieces ─────────────────────────────────────────────────────────

class _Card extends StatelessWidget {
  const _Card({required this.child, this.padding = const EdgeInsets.all(14)});
  final Widget child;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) => Container(
        width: double.infinity,
        padding: padding,
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: child,
      );
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value, this.valueColor});
  final String label;
  final String value;
  final Color? valueColor;

  @override
  Widget build(BuildContext context) => _Card(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: GoogleFonts.inter(fontSize: 11, color: OwnerTheme.textMuted)),
          const SizedBox(height: 3),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(value,
                style: GoogleFonts.inter(
                    fontSize: 15, fontWeight: FontWeight.w700, color: valueColor ?? OwnerTheme.textPrimary)),
          ),
        ]),
      );
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(2, 20, 2, 8),
        child: Text(text,
            style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
      );
}

class _Muted extends StatelessWidget {
  const _Muted(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Text(text, style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textMuted)),
      );
}
