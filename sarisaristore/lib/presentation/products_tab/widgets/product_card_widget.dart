import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:sizer/sizer.dart';

import '../../../core/app_export.dart';

class ProductCardWidget extends StatelessWidget {
  final Map<String, dynamic> product;
  final VoidCallback? onTap;
  final VoidCallback? onEdit;
  final VoidCallback? onDelete;

  /// Stops selling the product at this branch only; the other branches keep
  /// it. Set for the owner and managers when the store's phones sync.
  final VoidCallback? onRemoveFromBranch;
  final VoidCallback? onStockUpdate;
  final VoidCallback? onAddToCart;
  final VoidCallback? onRemoveFromCart;
  final bool isInCart;
  final int cartQuantity;

  /// Shows the profit margin; off for cashiers, who don't see cost prices.
  final bool showMargin;

  const ProductCardWidget({
    super.key,
    required this.product,
    this.onTap,
    this.onEdit,
    this.onDelete,
    this.onRemoveFromBranch,
    this.onStockUpdate,
    this.onAddToCart,
    this.onRemoveFromCart,
    this.isInCart = false,
    this.cartQuantity = 0,
    this.showMargin = true,
  });

  /// Only show actions enabled for the current account.
  bool get _hasMenu =>
      onEdit != null || onStockUpdate != null || onDelete != null || onRemoveFromBranch != null;

  /// With a branch-only choice beside it, delete says it reaches every branch.
  String get _deleteLabel => onRemoveFromBranch != null ? 'Delete from every branch' : 'Delete Product';

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;

    final stockLevel = (product["stock"] as int?) ?? 0;
    final profitMargin = (product["profitMargin"] as double?) ?? 0.0;
    final isLowStock = stockLevel <= 10;
    final hasGoodMargin = profitMargin >= 20.0;

    final canAdd = stockLevel > cartQuantity;

    // Swipe right adds one to the cart; swipe left takes one out.
    // The card springs back, so nothing disappears from the list.
    return Dismissible(
      key: Key('product_${product["id"]}'),
      direction: onAddToCart == null ? DismissDirection.none : isInCart
          ? DismissDirection.horizontal
          : DismissDirection.startToEnd,
      dismissThresholds: const {
        DismissDirection.startToEnd: 0.25,
        DismissDirection.endToStart: 0.25,
      },
      background: _swipeBackground(
        color: canAdd ? AppTheme.successLight : AppTheme.textDisabledLight,
        icon: Icons.add_shopping_cart_rounded,
        label: canAdd
            ? (isInCart ? 'Add 1 more' : 'Add to cart')
            : (stockLevel == 0 ? 'Out of stock' : 'No more stock'),
        alignment: Alignment.centerLeft,
      ),
      secondaryBackground: _swipeBackground(
        color: AppTheme.warningLight,
        icon: Icons.remove_shopping_cart_outlined,
        label: cartQuantity > 1 ? 'Remove 1' : 'Remove from cart',
        alignment: Alignment.centerRight,
      ),
      confirmDismiss: (direction) async {
        HapticFeedback.selectionClick();
        if (direction == DismissDirection.startToEnd) {
          onAddToCart?.call();
        } else {
          onRemoveFromCart?.call();
        }
        return false;
      },
      child: GestureDetector(
        onTap: onTap,
        onLongPress: _hasMenu ? () => _showContextMenu(context) : null,
        child: Container(
          margin: EdgeInsets.fromLTRB(4.w, 0, 4.w, 8),
          decoration: BoxDecoration(
            color: colorScheme.surface,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: isInCart ? AppTheme.successLight : AppTheme.fieldBorderLight,
              width: isInCart ? 1.5 : 1,
            ),
          ),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 4, 10),
            child: Row(
              children: [
                // Product Image
                Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(8),
                    color: colorScheme.surface,
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: CustomImageWidget(
                      imageUrl: (product["image"] as String?) ?? "",
                      width: 48,
                      height: 48,
                      fit: BoxFit.cover,
                      semanticLabel: (product["semanticLabel"] as String?) ??
                          "Product image",
                    ),
                  ),
                ),
                const SizedBox(width: 12),

                // Product Details
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              (product["name"] as String?) ?? "Unknown Product",
                              style: GoogleFonts.inter(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: colorScheme.onSurface,
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          if (isLowStock)
                            Container(
                              margin: const EdgeInsets.only(left: 6),
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color:
                                    AppTheme.errorLight.withValues(alpha: 0.1),
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: Text(
                                stockLevel == 0 ? 'Out' : 'Low',
                                style: theme.textTheme.labelSmall?.copyWith(
                                  color: AppTheme.errorLight,
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 4),

                      Text.rich(
                        TextSpan(
                          style: GoogleFonts.inter(
                            fontSize: 12,
                            color: AppTheme.textSecondaryLight,
                          ),
                          children: [
                            TextSpan(
                              text: (product["sellingPrice"] as String?) ??
                                  "₱0.00",
                              style: GoogleFonts.inter(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                color: AppTheme.textPrimaryLight,
                              ),
                            ),
                            const TextSpan(text: '  ·  '),
                            TextSpan(
                              text: '$stockLevel in stock',
                              style: isLowStock
                                  ? GoogleFonts.inter(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w600,
                                      color: AppTheme.errorLight,
                                    )
                                  : null,
                            ),
                            if (showMargin) ...[
                              const TextSpan(text: '  ·  '),
                              TextSpan(
                                text: '${profitMargin.toStringAsFixed(0)}% margin',
                                style: GoogleFonts.inter(
                                  fontSize: 12,
                                  color: hasGoodMargin
                                      ? AppTheme.successLight
                                      : AppTheme.warningLight,
                                ),
                              ),
                            ],
                          ],
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),

                // Action Buttons
                Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    // Quick add: its own outlined button, so it reads as a
                    // separate control from the card (a tap on the card only
                    // opens the details).
                    if (onAddToCart != null) Stack(
                      clipBehavior: Clip.none,
                      alignment: Alignment.center,
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(4, 2, 6, 2),
                          child: SizedBox(
                            width: 34,
                            height: 30,
                            child: OutlinedButton(
                              key: Key('quick-add-${product["id"]}'),
                              onPressed: canAdd ? onAddToCart : null,
                              style: OutlinedButton.styleFrom(
                                padding: EdgeInsets.zero,
                                foregroundColor: AppTheme.primaryLight,
                                side: BorderSide(
                                  color: canAdd
                                      ? AppTheme.primaryLight
                                      : AppTheme.fieldBorderLight,
                                ),
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(8),
                                ),
                              ),
                              child: Tooltip(
                                message: canAdd
                                    ? 'Add 1 to cart'
                                    : (stockLevel == 0
                                        ? 'Out of stock'
                                        : 'No more stock'),
                                child: const Icon(Icons.add_rounded, size: 20),
                              ),
                            ),
                          ),
                        ),
                        if (isInCart && cartQuantity > 0)
                          Positioned(
                            top: -4,
                            right: 0,
                            child: Container(
                              key: Key('cart-count-${product["id"]}'),
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 5, vertical: 1),
                              constraints: const BoxConstraints(minWidth: 18),
                              decoration: BoxDecoration(
                                color: AppTheme.successLight,
                                borderRadius: BorderRadius.circular(9),
                              ),
                              child: Text(
                                cartQuantity.toString(),
                                style: AppTheme.lightTheme.textTheme.labelSmall
                                    ?.copyWith(
                                  color: Colors.white,
                                  fontSize: 10,
                                  fontWeight: FontWeight.bold,
                                ),
                                textAlign: TextAlign.center,
                              ),
                            ),
                          ),
                      ],
                    ),
                    // More options: only when there is something to offer.
                    // Cashiers can't change products, so they get no button
                    // (a tap on the card still opens the product's details).
                    if (_hasMenu)
                    IconButton(
                      key: Key('product-menu-${product["id"]}'),
                      onPressed: () => _showContextMenu(context),
                      icon: CustomIconWidget(
                        iconName: 'more_vert',
                        color: AppTheme.textSecondaryLight,
                        size: 16,
                      ),
                      padding: EdgeInsets.zero,
                      visualDensity: VisualDensity.compact,
                      constraints:
                          const BoxConstraints.tightFor(width: 38, height: 30),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _swipeBackground({
    required Color color,
    required IconData icon,
    required String label,
    required Alignment alignment,
  }) {
    return Container(
      margin: EdgeInsets.fromLTRB(4.w, 0, 4.w, 8),
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(12),
      ),
      alignment: alignment,
      padding: const EdgeInsets.symmetric(horizontal: 20),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, color: Colors.white, size: 22),
          const SizedBox(width: 8),
          Text(
            label,
            style: GoogleFonts.inter(
              color: Colors.white,
              fontSize: 13,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }

  Future<bool> _showRemoveConfirmation(BuildContext context) async {
    return await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Remove from this branch?'),
            content: Text(
                '"${product["name"]}" stops selling at this branch only. Other branches keep it, '
                'with their own stock and price. The owner can add it back later.'),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(context).pop(false),
                child: const Text('Cancel'),
              ),
              TextButton(
                onPressed: () => Navigator.of(context).pop(true),
                style: TextButton.styleFrom(
                  foregroundColor: AppTheme.errorLight,
                ),
                child: const Text('Remove here'),
              ),
            ],
          ),
        ) ??
        false;
  }

  Future<bool> _showDeleteConfirmation(BuildContext context) async {
    final everywhere = onRemoveFromBranch != null;
    return await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            title: Text(everywhere ? 'Delete from every branch?' : 'Delete Product'),
            content: Text(everywhere
                ? '"${product["name"]}" is deleted from the store, so no branch can sell it.'
                : 'Are you sure you want to delete "${product["name"]}"?'),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(context).pop(false),
                child: const Text('Cancel'),
              ),
              TextButton(
                onPressed: () => Navigator.of(context).pop(true),
                style: TextButton.styleFrom(
                  foregroundColor: AppTheme.errorLight,
                ),
                child: const Text('Delete'),
              ),
            ],
          ),
        ) ??
        false;
  }

  void _showContextMenu(BuildContext context) {
    showModalBottomSheet(
      context: context,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (context) => Container(
        padding: const EdgeInsets.all(12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 12.w,
              height: 0.5.h,
              decoration: BoxDecoration(
                color: Colors.grey[300],
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            const SizedBox(height: 14),
            if (onEdit != null)
            ListTile(
              leading: CustomIconWidget(
                iconName: 'edit',
                color: AppTheme.primaryLight,
                size: 24,
              ),
              title: const Text('Edit Product'),
              onTap: () {
                Navigator.pop(context);
                onEdit?.call();
              },
            ),
            if (onStockUpdate != null)
            ListTile(
              leading: CustomIconWidget(
                iconName: 'add_box',
                color: AppTheme.successLight,
                size: 24,
              ),
              title: const Text('Update Stock'),
              onTap: () {
                Navigator.pop(context);
                onStockUpdate?.call();
              },
            ),
            if (onDelete != null || onRemoveFromBranch != null) const Divider(),
            if (onRemoveFromBranch != null)
            ListTile(
              key: const Key('product-remove-branch'),
              leading: CustomIconWidget(
                iconName: 'remove_circle_outline',
                color: AppTheme.warningLight,
                size: 24,
              ),
              title: const Text('Remove from this branch'),
              subtitle: const Text('Other branches keep selling it'),
              onTap: () async {
                Navigator.pop(context);
                final confirmed = await _showRemoveConfirmation(context);
                if (confirmed) {
                  onRemoveFromBranch?.call();
                }
              },
            ),
            if (onDelete != null) ...[
            ListTile(
              leading: CustomIconWidget(
                iconName: 'delete',
                color: AppTheme.errorLight,
                size: 24,
              ),
              title: Text(_deleteLabel),
              onTap: () async {
                Navigator.pop(context);
                final confirmed = await _showDeleteConfirmation(context);
                if (confirmed) {
                  onDelete?.call();
                }
              },
            ),
            ],
            const SizedBox(height: 10),
          ],
        ),
      ),
    );
  }
}
