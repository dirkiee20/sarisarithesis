import '../../widgets/product_barcode.dart';
import 'product_tax.dart';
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

  /// Every active branch (0 where the product was never stocked; marked
  /// removed where it was taken off that branch only), limited to the
  /// selected branch when the owner picked one.
  List<BranchStockLine> get _branchLines {
    final scope = BranchScope.instance;
    final p = _product;
    final known = {
      for (final b in p?.removedBranches ?? const <BranchStockLine>[]) b.branchId: b,
      for (final b in p?.branches ?? const <BranchStockLine>[]) b.branchId: b,
    };
    final lines = <BranchStockLine>[];
    for (final b in scope.activeBranches) {
      if (scope.selectedId != null && scope.selectedId != b.id) continue;
      lines.add(known[b.id] ??
          BranchStockLine({'branchId': b.id, 'branchName': b.name, 'stock': 0}));
    }
    if (lines.isEmpty && p != null) return p.branches;
    return lines;
  }

  /// The branch picked in the branch switcher, when the product is sold there.
  BranchStockLine? get _scopedLine {
    final id = BranchScope.instance.selectedId;
    if (id == null) return null;
    return _product?.branches.where((b) => b.branchId == id).firstOrNull;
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

  /// Delete asks where: one branch only, or every branch.
  Future<void> _delete() async {
    final p = _product;
    if (p == null) return;
    final carried = _branchLines.where((l) => !l.removed && p.branches.any((b) => b.branchId == l.branchId)).toList();
    final multiBranch = BranchScope.instance.activeBranches.length > 1;
    if (multiBranch && carried.isNotEmpty) {
      final choice = await showModalBottomSheet<String>(
        context: context,
        backgroundColor: Colors.white,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(16))),
        builder: (ctx) => _RemoveChoiceSheet(productName: p.name, branches: carried),
      );
      if (choice == null || !mounted) return;
      if (choice != _RemoveChoiceSheet.everyBranch) {
        await _removeFromBranch(carried.firstWhere((l) => l.branchId == choice), confirmed: true);
        return;
      }
    }
    if (!mounted) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete from every branch?'),
        content: Text(
            '${p.name} will be removed from every branch. Past sales stay in your reports.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: TextButton.styleFrom(foregroundColor: OwnerTheme.error),
            child: const Text('Delete everywhere'),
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

  /// Stops selling the product in one branch; the others keep it.
  Future<void> _removeFromBranch(BranchStockLine line, {bool confirmed = false}) async {
    final p = _product;
    if (p == null) return;
    if (!confirmed) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('Remove from ${line.branchName} only?'),
          content: Text(_removeExplanation(p, line)),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              style: TextButton.styleFrom(foregroundColor: OwnerTheme.error),
              child: const Text('Remove'),
            ),
          ],
        ),
      );
      if (ok != true || !mounted) return;
    }
    try {
      await _live.removeFromBranch(p.id, line.branchId);
      if (!mounted) return;
      _changed = true;
      _toast('${p.name} removed from ${line.branchName}. Other branches still sell it.');
      _load();
    } catch (e) {
      _toast(OwnerDataService.errorMessage(e, fallback: 'Could not remove the product from this branch.'));
    }
  }

  static String _removeExplanation(LiveProduct p, BranchStockLine line) =>
      '${line.branchName}\'s cashiers stop selling ${p.name}'
      '${line.stock > 0 ? ' and its ${line.stock} in stock there are set to 0' : ''}. '
      'Other branches keep selling it, and past sales stay in your reports. '
      'To sell it there again, add stock there.';

  /// The price in one branch only, or back to the store price.
  Future<void> _setBranchPrice(BranchStockLine line) async {
    final p = _product;
    if (p == null) return;
    final result = await showDialog<_PriceChoice>(
      context: context,
      builder: (_) => _BranchPriceDialog(product: p, line: line),
    );
    if (result == null || !mounted) return;
    try {
      await _live.setBranchPrice(p.id, line.branchId, result.price);
      if (!mounted) return;
      _changed = true;
      _toast(result.price == null
          ? '${line.branchName} sells it at the store price again.'
          : '${line.branchName} now sells it at ${peso(result.price!)}. Other branches keep their price.');
      _load();
    } catch (e) {
      _toast(OwnerDataService.errorMessage(e, fallback: 'Could not change the price.'));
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

  static String _profitLine(double price, double cost) {
    final margin = price <= 0 ? 0 : (price - cost) / price * 100;
    return 'Profit ₱${(price - cost).toStringAsFixed(2)} per item · ${margin.toStringAsFixed(0)}% margin';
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
    final scoped = _scopedLine;
    final shownPrice = p == null ? null : (scoped?.priceFor(p) ?? p.sellingPrice);
    final price = shownPrice != null ? '₱${shownPrice.toStringAsFixed(2)}' : (widget.product['price'] ?? '').toString();
    final priceLabel = scoped != null && scoped.hasOwnPrice ? 'Price in ${scoped.branchName}' : 'Selling price';
    final ownPriced = p?.ownPriceBranches ?? const <BranchStockLine>[];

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
                tooltip: 'Remove or delete',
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
                        _category,
                        style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted),
                      ),
                    ]),
                  ),
                ]),
              ),
              const SizedBox(height: 12),

              if (p != null && p.barcode.isNotEmpty) ...[
                ProductBarcode(p.barcode),
                const SizedBox(height: 12),
              ],
              // Numbers
              Row(children: [
                Expanded(child: _Stat(label: priceLabel, value: price)),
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
                  _profitLine(shownPrice ?? p.sellingPrice, p.costPrice),
                  style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
                ),
                ProductTax(price:shownPrice??p.sellingPrice,mode:p.taxMode),
                if(p.benefitEligible) const Text('Senior and PWD discounts eligible'),
                if (scoped != null && scoped.hasOwnPrice)
                  Text('Store price ${peso(p.sellingPrice)}. ${scoped.branchName} has its own price.',
                      style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted))
                else if (scoped == null && ownPriced.isNotEmpty)
                  Text(
                    'Own price in ${ownPriced.map((b) => '${b.branchName} (${peso(b.ownPrice!)})').join(', ')}. '
                    'Every other branch sells at ${peso(p.sellingPrice)}.',
                    style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted),
                  ),
              ],
              if (p != null && p.description.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(p.description, style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted)),
              ],

              if (canManage) ...[
                const _SectionTitle('Price and stock per branch'),
                _Card(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
                  child: p == null
                      ? const _Muted('Loading…')
                      : Column(
                          children: [
                            for (final (i, line) in _branchLines.indexed) ...[
                              if (i > 0) const Divider(height: 1, color: OwnerTheme.border),
                              _BranchRow(
                                product: p,
                                line: line,
                                onAdjust: () => _adjust(line),
                                onPrice: () => _setBranchPrice(line),
                                onRemove: () => _removeFromBranch(line),
                              ),
                            ],
                          ],
                        ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(2, 6, 2, 0),
                  child: Text(
                    'Use ⋮ on a branch to give it its own price or stop selling there. '
                    'Edit (pencil) changes the product for every branch.',
                    style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted),
                  ),
                ),
                if (p != null && p.branchChanges.isNotEmpty) ...[
                  const _SectionTitle('Branch-only changes'),
                  _Card(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                    child: Column(
                      children: p.branchChanges.take(20).map((c) {
                        final detail = [whenLabel(c.at), if (c.userName.isNotEmpty) c.userName].join(' · ');
                        return Padding(
                          padding: const EdgeInsets.symmetric(vertical: 7),
                          child: Row(children: [
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(c.title,
                                    style: GoogleFonts.inter(
                                        fontSize: 13, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
                                Text(detail, style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted)),
                              ]),
                            ),
                          ]),
                        );
                      }).toList(),
                    ),
                  ),
                ],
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

// ── One branch's price and stock ─────────────────────────────────────────

class _BranchRow extends StatelessWidget {
  const _BranchRow({
    required this.product,
    required this.line,
    required this.onAdjust,
    required this.onPrice,
    required this.onRemove,
  });

  final LiveProduct product;
  final BranchStockLine line;
  final VoidCallback onAdjust;
  final VoidCallback onPrice;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final buttonStyle = OutlinedButton.styleFrom(
      minimumSize: const Size(0, 32),
      padding: const EdgeInsets.symmetric(horizontal: 12),
      side: const BorderSide(color: OwnerTheme.border),
      foregroundColor: OwnerTheme.textPrimary,
      textStyle: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w600),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
    );
    final name = Text(line.branchName, style: GoogleFonts.inter(fontSize: 13.5, color: OwnerTheme.textPrimary));
    if (line.removed) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(children: [
          const Icon(Icons.storefront_outlined, size: 18, color: OwnerTheme.textMuted),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              name,
              Text('Not sold here (removed from this branch)',
                  style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted)),
            ]),
          ),
          OutlinedButton(onPressed: onAdjust, style: buttonStyle, child: const Text('Add back')),
        ]),
      );
    }
    final price = line.priceFor(product);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Row(children: [
        const Icon(Icons.storefront_outlined, size: 18, color: OwnerTheme.textMuted),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            name,
            Text.rich(
              TextSpan(children: [
                TextSpan(text: peso(price)),
                if (line.hasOwnPrice)
                  TextSpan(
                    text: '  · own price',
                    style: GoogleFonts.inter(fontWeight: FontWeight.w700, color: OwnerTheme.primary),
                  ),
              ]),
              style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted),
            ),
          ]),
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
        OutlinedButton(onPressed: onAdjust, style: buttonStyle, child: const Text('Adjust')),
        PopupMenuButton<String>(
          tooltip: 'More for ${line.branchName}',
          icon: const Icon(Icons.more_vert_rounded, size: 20, color: OwnerTheme.textSecondary),
          onSelected: (v) {
            if (v == 'price') onPrice();
            if (v == 'remove') onRemove();
          },
          itemBuilder: (_) => [
            PopupMenuItem(
              value: 'price',
              child: Text(line.hasOwnPrice ? 'Change price in ${line.branchName} only' : 'Set a price for ${line.branchName} only'),
            ),
            PopupMenuItem(
              value: 'remove',
              child: Text('Remove from ${line.branchName} only', style: const TextStyle(color: OwnerTheme.error)),
            ),
          ],
        ),
      ]),
    );
  }
}

class _PriceChoice {
  const _PriceChoice(this.price);
  /// Null: back to the store price.
  final double? price;
}

class _BranchPriceDialog extends StatefulWidget {
  const _BranchPriceDialog({required this.product, required this.line});
  final LiveProduct product;
  final BranchStockLine line;

  @override
  State<_BranchPriceDialog> createState() => _BranchPriceDialogState();
}

class _BranchPriceDialogState extends State<_BranchPriceDialog> {
  late final _price = TextEditingController(text: widget.line.priceFor(widget.product).toStringAsFixed(2));

  @override
  void dispose() {
    _price.dispose();
    super.dispose();
  }

  double? get _value => double.tryParse(_price.text.trim());

  String? get _error {
    final v = _value;
    if (v == null || v < 0) return 'Enter a price.';
    if (v < widget.product.costPrice) return 'Below the cost of ${peso(widget.product.costPrice)}.';
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.product;
    final line = widget.line;
    return AlertDialog(
      title: Text('Price in ${line.branchName} only'),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(
          'Only ${line.branchName}\'s cashiers charge this price. Other branches keep theirs. '
          'Store price ${peso(p.sellingPrice)} · cost ${peso(p.costPrice)}.',
          style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _price,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            isDense: true,
            prefixText: '₱ ',
            labelText: 'Selling price in ${line.branchName}',
            errorText: _price.text.isEmpty ? null : _error,
          ),
        ),
      ]),
      actions: [
        if (line.hasOwnPrice)
          TextButton(
            onPressed: () => Navigator.pop(context, const _PriceChoice(null)),
            child: const Text('Use store price'),
          ),
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        TextButton(
          onPressed: _error != null ? null : () => Navigator.pop(context, _PriceChoice(_value)),
          child: const Text('Save'),
        ),
      ],
    );
  }
}

/// Where to take a product off: one branch, or the whole store.
class _RemoveChoiceSheet extends StatelessWidget {
  const _RemoveChoiceSheet({required this.productName, required this.branches});
  final String productName;
  final List<BranchStockLine> branches;

  static const everyBranch = '*';

  @override
  Widget build(BuildContext context) => SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(8, 14, 8, 8),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Text('Remove $productName from…',
                  style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
            ),
            const SizedBox(height: 6),
            for (final b in branches)
              ListTile(
                leading: const Icon(Icons.storefront_outlined),
                title: Text('${b.branchName} only'),
                subtitle: const Text('Other branches keep selling it'),
                onTap: () => Navigator.pop(context, b.branchId),
              ),
            const Divider(height: 1),
            ListTile(
              leading: const Icon(Icons.delete_outline_rounded, color: OwnerTheme.error),
              title: const Text('Every branch', style: TextStyle(color: OwnerTheme.error)),
              subtitle: const Text('Deletes it from the store. Past sales stay.'),
              onTap: () => Navigator.pop(context, everyBranch),
            ),
          ]),
        ),
      );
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
