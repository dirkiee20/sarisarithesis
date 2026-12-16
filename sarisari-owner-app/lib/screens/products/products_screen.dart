import 'pos_settings.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';
import 'package:google_fonts/google_fonts.dart';
import '../../core/owner_data_service.dart';
import '../../core/responsive.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/product_photo.dart';
import '../../widgets/branch_switcher.dart';
import '../../widgets/owner_assistant_bubble.dart';
import '../../widgets/owner_bottom_bar.dart';
import 'product_details_screen.dart';
import 'photo_restock_screen.dart';
import 'product_form_screen.dart';

class ProductsScreen extends StatefulWidget {
  const ProductsScreen({super.key});
  @override
  State<ProductsScreen> createState() => _ProductsScreenState();
}

class _ProductsScreenState extends State<ProductsScreen> {
  String _search = '';
  String _filter = 'All';
  final _filters = ['All', 'In Stock', 'Low Stock', 'Out of Stock'];
  final _dataService = const OwnerDataService();
  List<Map<String, dynamic>> _products = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadProducts();
    // Stock is shared live by the branch's cashiers; keep the list current.
    _timer = Timer.periodic(const Duration(seconds: 20), (_) => _loadProducts(quiet: true));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Timer? _timer;
  int _request = 0;

  bool get _hasLiveStock => _products.any((p) => p['liveId'] != null);

  Future<void> _loadProducts({bool quiet = false}) async {
    final request = ++_request;
    if (!quiet) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }

    try {
      final products = await _dataService.loadProducts();
      if (!mounted || request != _request) return;
      setState(() {
        _products = products;
        _error = null;
        _loading = false;
      });
    } catch (_) {
      if (!mounted || request != _request) return;
      if (quiet && !_loading && _products.isNotEmpty) return;
      setState(() {
        _error = 'Unable to load products.';
        _loading = false;
      });
    }
  }

  List<String> get _categories {
    final seen = <String>{};
    return _products
        .map((p) => (p['category'] ?? '').toString().trim())
        .where((c) => c.isNotEmpty && c != 'Uncategorized' && seen.add(c.toLowerCase()))
        .toList();
  }

  Future<void> _addProduct() async {
    final saved = await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => ProductFormScreen(categories: _categories)),
    );
    if (saved == null || !mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Product added. Cashier phones get it on their next sync.')),
    );
    _loadProducts(quiet: true);
  }

  Future<void> _restockByPhoto() async {
    final changed = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => OwnerPhotoRestockScreen(categories: _categories)),
    );
    if (changed == true && mounted) _loadProducts(quiet: true);
  }

  Future<void> _openProduct(Map<String, dynamic> p) async {
    final changed = await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => ProductDetailsScreen(product: p, categories: _categories)),
    );
    if (changed == true && mounted) _loadProducts(quiet: true);
  }

  Color _statusColor(String s) {
    switch (s) {
      case 'In Stock':
        return OwnerTheme.accent;
      case 'Low Stock':
        return OwnerTheme.warning;
      default:
        return OwnerTheme.error;
    }
  }

  List<Map<String, dynamic>> get _filtered {
    return _products.where((p) {
      final matchSearch = _search.isEmpty ||
          (p['name'] as String).toLowerCase().contains(_search.toLowerCase());
      final matchFilter = _filter == 'All' || p['status'] == _filter;
      return matchSearch && matchFilter;
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: Text('Products (${_products.length})'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        actions: [
          IconButton(tooltip:'Discounts & receipts',icon:const Icon(Icons.local_offer_outlined),
            onPressed:()=>Navigator.push(context,MaterialPageRoute(builder:(_)=>const PosSettingsScreen()))),
          IconButton(
            tooltip: 'Refresh products',
            icon: const Icon(Icons.refresh),
            onPressed: _loading ? null : () => _loadProducts(),
          ),
          BranchSwitcher(onChanged: _loadProducts),
          const SizedBox(width: 12),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: Column(
        children: [
          // Search + filter
          Container(
            color: Colors.white,
            padding: EdgeInsets.fromLTRB(4.w, 12, 4.w, 0),
            child: Column(
              children: [
                TextField(
                  onChanged: (v) => setState(() => _search = v),
                  style: GoogleFonts.inter(fontSize: 14),
                  decoration: InputDecoration(
                    hintText: 'Search products...',
                    hintStyle: GoogleFonts.inter(
                        color: OwnerTheme.textMuted, fontSize: 14),
                    prefixIcon: const Icon(Icons.search_rounded,
                        color: Color(0xFF94A3B8), size: 20),
                    contentPadding: const EdgeInsets.symmetric(vertical: 10),
                  ),
                ),
                const SizedBox(height: 10),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: _filters.map((f) {
                      final sel = f == _filter;
                      return GestureDetector(
                        onTap: () => setState(() => _filter = f),
                        child: AnimatedContainer(
                          duration: const Duration(milliseconds: 200),
                          margin: const EdgeInsets.only(right: 8, bottom: 10),
                          padding: const EdgeInsets.symmetric(
                              horizontal: 14, vertical: 6),
                          decoration: BoxDecoration(
                            color: sel
                                ? OwnerTheme.primary
                                : OwnerTheme.surfaceVariant,
                            borderRadius: BorderRadius.circular(99),
                          ),
                          child: Text(f,
                              style: GoogleFonts.inter(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: sel
                                      ? Colors.white
                                      : OwnerTheme.textSecondary)),
                        ),
                      );
                    }).toList(),
                  ),
                ),
                if (_hasLiveStock)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: Row(children: [
                      Container(
                        width: 8,
                        height: 8,
                        decoration: const BoxDecoration(
                            color: OwnerTheme.success, shape: BoxShape.circle),
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          'Live stock from the cashiers. Updates as they sell.',
                          style: GoogleFonts.inter(
                              fontSize: 11.5, color: OwnerTheme.textSecondary),
                        ),
                      ),
                    ]),
                  ),
              ],
            ),
          ),

          // Product list
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                    ? _MessageState(message: _error!, onRetry: _loadProducts)
                    : _filtered.isEmpty
                        ? _MessageState(
                            message: _products.isEmpty
                                ? 'No products yet. Tap Add product to start your catalog.'
                                : 'No matching products.',
                          )
                        // Two or three across on wide screens (web).
                        : ResponsiveListView.builder(
              padding: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 12.h),
              itemCount: _filtered.length,
              itemBuilder: (_, i) {
                final p = _filtered[i];
                final statusColor = _statusColor(p['status'] as String);
                return GestureDetector(
                    onTap: () => _openProduct(p),
                    child: Container(
                      margin: const EdgeInsets.only(bottom: 10),
                      padding: const EdgeInsets.symmetric(
                          horizontal: 14, vertical: 14),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: OwnerTheme.border),
                      ),
                      child: Row(
                        children: [
                          ProductPhoto(
                            productId: p['liveId'] as String?,
                            version: (p['imageUpdatedAt'] ?? '').toString(),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(p['name'] as String,
                                    style: GoogleFonts.inter(
                                        fontSize: 13,
                                        fontWeight: FontWeight.w700,
                                        color: OwnerTheme.textPrimary)),
                                Text(p['category'] as String,
                                    style: GoogleFonts.inter(
                                        fontSize: 11,
                                        color: OwnerTheme.textMuted)),
                              ],
                            ),
                          ),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Text(p['price'] as String,
                                  style: GoogleFonts.inter(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w700,
                                      color: OwnerTheme.textPrimary)),
                              const SizedBox(height: 4),
                              Container(
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 8, vertical: 3),
                                decoration: BoxDecoration(
                                  color: statusColor.withValues(alpha: 0.1),
                                  borderRadius: BorderRadius.circular(99),
                                ),
                                child: Text('Stock: ${p['stock']}',
                                    style: GoogleFonts.inter(
                                        fontSize: 10,
                                        fontWeight: FontWeight.w700,
                                        color: statusColor)),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ));
              },
            ),
          ),
        ],
      ),
      floatingActionButton: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                FloatingActionButton.extended(
                  heroTag: 'add-product',
                  onPressed: _addProduct,
                  backgroundColor: OwnerTheme.textPrimary,
                  foregroundColor: Colors.white,
                  elevation: 3,
                  icon: const Icon(Icons.add_rounded, size: 20),
                  label: Text('Add product',
                      style: GoogleFonts.inter(fontSize: 13.5, fontWeight: FontWeight.w600)),
                ),
                const SizedBox(width: 8),
                // A narrow phone has no room for the label next to Add
                // product and the assistant; the icon keeps its tooltip.
                if (MediaQuery.sizeOf(context).width >= 400)
                  FloatingActionButton.extended(
                    key: const Key('restock-by-photo'),
                    heroTag: 'restock-by-photo',
                    tooltip: 'Restock by photo',
                    onPressed: _restockByPhoto,
                    backgroundColor: Colors.white,
                    foregroundColor: OwnerTheme.textPrimary,
                    elevation: 3,
                    icon: const Icon(Icons.add_a_photo_outlined, size: 20),
                    label: Text('Restock',
                        style: GoogleFonts.inter(fontSize: 13.5, fontWeight: FontWeight.w600)),
                  )
                else
                  FloatingActionButton(
                    key: const Key('restock-by-photo'),
                    heroTag: 'restock-by-photo',
                    tooltip: 'Restock by photo',
                    onPressed: _restockByPhoto,
                    backgroundColor: Colors.white,
                    foregroundColor: OwnerTheme.textPrimary,
                    elevation: 3,
                    child: const Icon(Icons.add_a_photo_outlined, size: 22),
                  ),
              ],
            ),
            const OwnerAssistantBubble(),
          ],
        ),
      ),
      floatingActionButtonLocation: FloatingActionButtonLocation.centerFloat,
      bottomNavigationBar: const OwnerBottomBar(currentIndex: 2),
    );
  }
}

class _MessageState extends StatelessWidget {
  final String message;
  final VoidCallback? onRetry;

  const _MessageState({
    required this.message,
    this.onRetry,
  });

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: EdgeInsets.all(6.w),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              message,
              textAlign: TextAlign.center,
              style:
                  GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textMuted),
            ),
            if (onRetry != null) ...[
              const SizedBox(height: 12),
              ElevatedButton(onPressed: onRetry, child: const Text('Retry')),
            ],
          ],
        ),
      ),
    );
  }
}

