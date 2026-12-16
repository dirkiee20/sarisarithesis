import '../../../widgets/product_barcode.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/app_export.dart';
import '../../../core/staff_role.dart';

/// What the cashier chose in the product details.
class ProductDetailsResult {
  /// How many of this product the cart should hold (0 takes it out).
  final int? cartQuantity;
  final bool edit;
  final bool updateStock;

  const ProductDetailsResult.cart(int quantity)
      : cartQuantity = quantity,
        edit = false,
        updateStock = false;
  const ProductDetailsResult.edit()
      : cartQuantity = null,
        edit = true,
        updateStock = false;
  const ProductDetailsResult.updateStock()
      : cartQuantity = null,
        edit = false,
        updateStock = true;
}

/// Screens at least this wide get a centred dialog instead of a sheet.
const double _dialogFromWidth = 600;

/// Opens the details of [product] when the cashier taps it. Nothing goes in
/// the cart until they press the button, so a stray tap changes nothing.
Future<ProductDetailsResult?> showProductDetails(
  BuildContext context, {
  required Map<String, dynamic> product,
  required int inCart,
}) {
  final content = ProductDetailsContent(product: product, inCart: inCart);
  if (MediaQuery.sizeOf(context).width >= _dialogFromWidth) {
    return showDialog<ProductDetailsResult>(
      context: context,
      builder: (context) => Dialog(
        insetPadding: const EdgeInsets.all(24),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: content,
        ),
      ),
    );
  }
  return showModalBottomSheet<ProductDetailsResult>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
    ),
    builder: (context) => SafeArea(child: content),
  );
}

class ProductDetailsContent extends StatefulWidget {
  final Map<String, dynamic> product;
  final int inCart;

  const ProductDetailsContent({
    super.key,
    required this.product,
    required this.inCart,
  });

  @override
  State<ProductDetailsContent> createState() => _ProductDetailsContentState();
}

class _ProductDetailsContentState extends State<ProductDetailsContent> {
  late int _quantity;

  int get _stock => (widget.product["stock"] as int?) ?? 0;
  bool get _isInCart => widget.inCart > 0;

  /// One to start with, or what the cart already holds.
  @override
  void initState() {
    super.initState();
    _quantity = _isInCart ? widget.inCart : (_stock > 0 ? 1 : 0);
  }

  double get _unitPrice {
    final price = widget.product["sellingPriceValue"];
    if (price is num) return price.toDouble();
    final text = (widget.product["sellingPrice"] as String?) ?? '';
    return double.tryParse(text.replaceAll(RegExp(r'[^0-9.]'), '')) ?? 0;
  }

  int get _min => _isInCart ? 0 : 1;

  void _change(int by) {
    final next = (_quantity + by).clamp(_min, _stock);
    if (next == _quantity) return;
    HapticFeedback.selectionClick();
    setState(() => _quantity = next);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final product = widget.product;
    final name = (product["name"] as String?) ?? 'Unknown product';
    final category = (product["category"] as String?) ?? '';
    final margin = (product["profitMargin"] as double?) ?? 0.0;
    final outOfStock = _stock <= 0;
    final isLow = _stock <= 10;

    return Padding(
      padding: EdgeInsets.fromLTRB(
        20,
        MediaQuery.sizeOf(context).width >= _dialogFromWidth ? 20 : 0,
        20,
        16 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: SingleChildScrollView(
        child: Column(
          key: const Key('product-details'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(10),
                  child: CustomImageWidget(
                    imageUrl: (product["image"] as String?) ?? "",
                    width: 72,
                    height: 72,
                    fit: BoxFit.cover,
                    semanticLabel: (product["semanticLabel"] as String?) ??
                        "Product image",
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        name,
                        style: GoogleFonts.inter(
                          fontSize: 17,
                          fontWeight: FontWeight.w700,
                          color: AppTheme.textPrimaryLight,
                        ),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      if (category.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(
                          category,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: AppTheme.textSecondaryLight,
                          ),
                        ),
                      ],
                      const SizedBox(height: 6),
                      Text(
                        '₱${_unitPrice.toStringAsFixed(2)}',
                        style: GoogleFonts.inter(
                          fontSize: 20,
                          fontWeight: FontWeight.w800,
                          color: AppTheme.primaryLight,
                        ),
                      ),
                    ],
                  ),
                ),
                if (MediaQuery.sizeOf(context).width >= _dialogFromWidth)
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close_rounded),
                    tooltip: 'Close',
                    visualDensity: VisualDensity.compact,
                  ),
              ],
            ),
            ProductBarcode(product['barcode'] as String? ?? ''),
            const SizedBox(height: 14),
            Row(
              children: [
                _fact(
                  label: 'In stock',
                  value: outOfStock ? 'Out' : '$_stock',
                  color: isLow ? AppTheme.errorLight : null,
                ),
                // Cashiers don't see cost prices or margins.
                if (StaffRole.allows('reports') || StaffRole.allows('products')) ...[
                  const SizedBox(width: 8),
                  _fact(
                    label: 'Margin',
                    value: '${margin.toStringAsFixed(0)}%',
                    color: margin >= 20
                        ? AppTheme.successLight
                        : AppTheme.warningLight,
                  ),
                ],
                const SizedBox(width: 8),
                if (StaffRole.allows('checkout')) _fact(
                  label: 'In cart',
                  value: '${widget.inCart}',
                  color: _isInCart ? AppTheme.successLight : null,
                ),
              ],
            ),
            const SizedBox(height: 18),
            if (StaffRole.allows('checkout') && !outOfStock) ...[
              Row(
                children: [
                  Text(
                    'Quantity',
                    style: GoogleFonts.inter(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: AppTheme.textPrimaryLight,
                    ),
                  ),
                  const Spacer(),
                  _stepButton(
                    key: const Key('details-minus'),
                    icon: Icons.remove_rounded,
                    onPressed: _quantity > _min ? () => _change(-1) : null,
                    tooltip: 'One less',
                  ),
                  SizedBox(
                    width: 52,
                    child: Text(
                      '$_quantity',
                      key: const Key('details-quantity'),
                      textAlign: TextAlign.center,
                      style: GoogleFonts.inter(
                        fontSize: 20,
                        fontWeight: FontWeight.w700,
                        color: AppTheme.textPrimaryLight,
                      ),
                    ),
                  ),
                  _stepButton(
                    key: const Key('details-plus'),
                    icon: Icons.add_rounded,
                    onPressed: _quantity < _stock ? () => _change(1) : null,
                    tooltip: 'One more',
                  ),
                ],
              ),
              if (_quantity >= _stock)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(
                    'That is all the stock.',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: AppTheme.warningLight,
                    ),
                  ),
                ),
              const SizedBox(height: 16),
            ],
            if (StaffRole.allows('checkout')) SizedBox(
              width: double.infinity,
              child: _mainButton(outOfStock),
            ),
            if (StaffRole.allows('stock') || StaffRole.allows('products')) ...[
            const SizedBox(height: 6),
            Row(
              children: [
                if(StaffRole.allows('products')) TextButton.icon(
                  onPressed: () => Navigator.of(context)
                      .pop(const ProductDetailsResult.edit()),
                  icon: const Icon(Icons.edit_outlined, size: 18),
                  label: const Text('Edit product'),
                ),
                const Spacer(),
                if(StaffRole.allows('stock')) TextButton.icon(
                  onPressed: () => Navigator.of(context)
                      .pop(const ProductDetailsResult.updateStock()),
                  icon: const Icon(Icons.inventory_2_outlined, size: 18),
                  label: const Text('Update stock'),
                ),
              ],
            ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _mainButton(bool outOfStock) {
    final total = '₱${(_unitPrice * _quantity).toStringAsFixed(2)}';
    final String label;
    Color color = AppTheme.primaryLight;
    if (outOfStock) {
      label = 'Out of stock';
    } else if (!_isInCart) {
      label = 'Add $_quantity to cart · $total';
    } else if (_quantity == 0) {
      label = 'Remove from cart';
      color = AppTheme.errorLight;
    } else if (_quantity == widget.inCart) {
      label = 'Keep $_quantity in cart';
    } else {
      label = 'Update cart to $_quantity · $total';
    }

    return ElevatedButton(
      key: const Key('details-add-to-cart'),
      onPressed: outOfStock
          ? null
          : () => Navigator.of(context)
              .pop(ProductDetailsResult.cart(_quantity)),
      style: ElevatedButton.styleFrom(
        backgroundColor: color,
        foregroundColor: Colors.white,
        padding: const EdgeInsets.symmetric(vertical: 14),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        textStyle: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w700),
      ),
      child: Text(label),
    );
  }

  Widget _fact({required String label, required String value, Color? color}) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppTheme.fieldBorderLight),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: GoogleFonts.inter(
                fontSize: 11,
                color: AppTheme.textSecondaryLight,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              value,
              style: GoogleFonts.inter(
                fontSize: 15,
                fontWeight: FontWeight.w700,
                color: color ?? AppTheme.textPrimaryLight,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _stepButton({
    required Key key,
    required IconData icon,
    required VoidCallback? onPressed,
    required String tooltip,
  }) {
    return IconButton.outlined(
      key: key,
      onPressed: onPressed,
      icon: Icon(icon),
      tooltip: tooltip,
      style: IconButton.styleFrom(
        side: const BorderSide(color: AppTheme.fieldBorderLight),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
      ),
    );
  }
}
