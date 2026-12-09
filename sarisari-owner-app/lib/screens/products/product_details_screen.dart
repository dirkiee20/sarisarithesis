import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';
import 'package:google_fonts/google_fonts.dart';
import '../../core/branch_scope.dart';
import '../../core/live_service.dart';
import '../../theme/owner_theme.dart';

class ProductDetailsScreen extends StatefulWidget {
  final Map<String, dynamic> product;

  const ProductDetailsScreen({
    super.key,
    required this.product,
  });

  @override
  State<ProductDetailsScreen> createState() => _ProductDetailsScreenState();
}

class _ProductDetailsScreenState extends State<ProductDetailsScreen>
    with SingleTickerProviderStateMixin {
  late AnimationController _animCtrl;
  late Animation<double> _fade;
  late Animation<Offset> _slide;

  @override
  void initState() {
    super.initState();
    _animCtrl = AnimationController(
        duration: const Duration(milliseconds: 600), vsync: this);
    _fade = CurvedAnimation(parent: _animCtrl, curve: Curves.easeOut);
    _slide = Tween<Offset>(begin: const Offset(0, 0.1), end: Offset.zero)
        .animate(CurvedAnimation(parent: _animCtrl, curve: Curves.easeOutCubic));
    _animCtrl.forward();
    _loadMovements();
  }

  String? get _liveId => widget.product['liveId'] as String?;
  List<Map<String, dynamic>> get _branchStock =>
      ((widget.product['branchStock'] as List?) ?? const []).cast<Map<String, dynamic>>();

  final _live = const LiveService();
  List<StockMovement>? _movements;
  bool _movementsFailed = false;

  Future<void> _loadMovements() async {
    final id = _liveId;
    if (id == null) return;
    try {
      final list = await _live.movements(id);
      if (mounted) setState(() => _movements = list);
    } catch (_) {
      if (mounted) setState(() => _movementsFailed = true);
    }
  }

  Widget _sectionTitle(String t) => Text(
        t,
        style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary),
      );

  Widget _card(Widget child) => Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: child,
      );

  Widget _movementsView() {
    final list = _movements;
    if (list == null) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Text(_movementsFailed ? 'Could not load stock history.' : 'Loading…',
            style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textMuted)),
      );
    }
    if (list.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Text('No stock changes yet.', style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textMuted)),
      );
    }
    final showBranch = BranchScope.instance.selectedId == null;
    return Column(
      children: list.take(30).map((m) {
        final up = m.delta > 0;
        final color = up ? OwnerTheme.success : OwnerTheme.textSecondary;
        final detail = [
          whenLabel(m.occurredAt),
          if (m.userName.isNotEmpty) m.userName,
          if (showBranch && m.branchName.isNotEmpty) m.branchName,
        ].join(' · ');
        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(m.reasonLabel,
                    style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
                Text(detail, style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted)),
              ]),
            ),
            Text('${up ? '+' : ''}${m.delta}',
                style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w700, color: color)),
          ]),
        );
      }).toList(),
    );
  }

  @override
  void dispose() {
    _animCtrl.dispose();
    super.dispose();
  }

  Color _statusColor(String s) {
    if (s == 'In Stock') return OwnerTheme.accent;
    if (s == 'Low Stock') return OwnerTheme.warning;
    return OwnerTheme.error;
  }


  @override
  Widget build(BuildContext context) {
    final statusColor = _statusColor(widget.product['status'] as String);
    final stock = widget.product['stock'] as int;

    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: Text(
          'Product Details',
          style: GoogleFonts.inter(fontWeight: FontWeight.w700),
        ),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        centerTitle: true,
      ),
      body: SafeArea(
        child: FadeTransition(
          opacity: _fade,
          child: SlideTransition(
            position: _slide,
            child: SingleChildScrollView(
              padding: EdgeInsets.symmetric(horizontal: 5.w, vertical: 3.h),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // ── Hero Card ─────────────────────────────────
                  Container(
                    width: double.infinity,
                    padding: EdgeInsets.all(6.w),
                    decoration: BoxDecoration(
                      gradient: const LinearGradient(
                        colors: [Color(0xFF4F46E5), Color(0xFF6366F1)], // Indigo gradients
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                      ),
                      borderRadius: BorderRadius.circular(20),
                      boxShadow: [
                        BoxShadow(
                          color: const Color(0xFF4F46E5).withValues(alpha: 0.3),
                          blurRadius: 24,
                          offset: const Offset(0, 8),
                        )
                      ],
                    ),
                    child: Column(
                      children: [
                        Container(
                          width: 80,
                          height: 80,
                          decoration: BoxDecoration(
                            color: Colors.white.withValues(alpha: 0.2),
                            shape: BoxShape.circle,
                          ),
                          child: const Icon(
                            Icons.inventory_2_rounded,
                            color: Colors.white,
                            size: 40,
                          ),
                        ),
                        SizedBox(height: 2.h),
                        Text(
                          widget.product['name'] as String,
                          style: GoogleFonts.inter(
                            fontSize: 22,
                            fontWeight: FontWeight.w800,
                            color: Colors.white,
                          ),
                          textAlign: TextAlign.center,
                        ),
                        SizedBox(height: 0.5.h),
                        Text(
                          widget.product['category'] as String,
                          style: GoogleFonts.inter(
                            fontSize: 14,
                            fontWeight: FontWeight.w500,
                            color: Colors.white.withValues(alpha: 0.8),
                          ),
                        ),
                      ],
                    ),
                  ),

                  SizedBox(height: 4.h),

                  // ── Stats Section ─────────────────────────────
                  Row(
                    children: [
                      // Price Stat
                      Expanded(
                        child: _StatCard(
                          icon: Icons.sell_outlined,
                          title: 'Selling Price',
                          value: widget.product['price'] as String,
                          color: const Color(0xFF10B981),
                        ),
                      ),
                      SizedBox(width: 4.w),
                      // Stock Stat
                      Expanded(
                        child: _StatCard(
                          icon: Icons.inventory_outlined,
                          title: 'Current Stock',
                          value: stock.toString(),
                          color: const Color(0xFFF59E0B),
                        ),
                      ),
                    ],
                  ),

                  SizedBox(height: 4.h),

                  // ── Status Banner ──────────────────────────────
                  Text(
                    'Inventory Status',
                    style: GoogleFonts.inter(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: OwnerTheme.textPrimary,
                    ),
                  ),
                  SizedBox(height: 1.5.h),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: OwnerTheme.border),
                    ),
                    child: Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: statusColor.withValues(alpha: 0.1),
                            shape: BoxShape.circle,
                          ),
                          child: Icon(
                            Icons.check_circle_outline,
                            color: statusColor,
                          ),
                        ),
                        const SizedBox(width: 16),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                widget.product['status'] as String,
                                style: GoogleFonts.inter(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w700,
                                  color: statusColor,
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                stock == 0
                                    ? 'Needs immediate restock.'
                                    : (stock <= 10
                                        ? 'Running low, recommend restocking.'
                                        : 'Sufficient stock available.'),
                                style: GoogleFonts.inter(
                                  fontSize: 12,
                                  color: OwnerTheme.textMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),

                  SizedBox(height: 4.h),

                  if (_branchStock.length > 1) ...[
                    _sectionTitle('Stock per branch'),
                    SizedBox(height: 1.5.h),
                    _card(Column(
                      children: _branchStock
                          .map((b) => Padding(
                                padding: const EdgeInsets.symmetric(vertical: 5),
                                child: Row(children: [
                                  const Icon(Icons.storefront_outlined, size: 18, color: OwnerTheme.textMuted),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text('${b['branch']}',
                                        style: GoogleFonts.inter(fontSize: 13.5, color: OwnerTheme.textPrimary)),
                                  ),
                                  Text('${b['stock']}',
                                      style: GoogleFonts.inter(
                                          fontSize: 13.5,
                                          fontWeight: FontWeight.w700,
                                          color: (b['stock'] as int) <= 0
                                              ? OwnerTheme.error
                                              : (b['stock'] as int) <= 10
                                                  ? OwnerTheme.warning
                                                  : OwnerTheme.textPrimary)),
                                ]),
                              ))
                          .toList(),
                    )),
                    SizedBox(height: 4.h),
                  ],
                  if (_liveId != null) ...[
                    _sectionTitle('Stock history'),
                    SizedBox(height: 1.5.h),
                    _card(_movementsView()),
                    SizedBox(height: 1.5.h),
                  ],
                  Text(
                    _liveId != null
                        ? 'Stock changes come from the cashier app: sales, restocks and counts at each branch.'
                        : 'Stock here is from the last sync of the cashier app.',
                    style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted, height: 1.4),
                  ),

                  SizedBox(height: 5.h),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _StatCard extends StatelessWidget {
  final IconData icon;
  final String title;
  final String value;
  final Color color;

  const _StatCard({
    required this.icon,
    required this.title,
    required this.value,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.all(4.w),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(icon, color: color, size: 22),
          ),
          SizedBox(height: 1.5.h),
          Text(
            title,
            style: GoogleFonts.inter(
              fontSize: 12,
              fontWeight: FontWeight.w500,
              color: OwnerTheme.textMuted,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            value,
            style: GoogleFonts.inter(
              fontSize: 18,
              fontWeight: FontWeight.w800,
              color: OwnerTheme.textPrimary,
            ),
          ),
        ],
      ),
    );
  }
}
