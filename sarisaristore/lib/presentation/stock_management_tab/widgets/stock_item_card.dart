import 'package:flutter/material.dart';
import 'package:flutter_slidable/flutter_slidable.dart';
import 'package:sizer/sizer.dart';

import '../../../core/app_export.dart';
import '../../../data/models/product_model.dart';

class StockItemCard extends StatelessWidget {
  final ProductModel product;
  final VoidCallback? onStockAdjustment;
  final VoidCallback? onReorder;
  final VoidCallback? onTap;
  final bool isSelected;

  const StockItemCard({
    super.key,
    required this.product,
    this.onStockAdjustment,
    this.onReorder,
    this.onTap,
    this.isSelected = false,
  });

  @override
  Widget build(BuildContext context) {
    final currentStock = product.stock;
    final reorderLevel = 10; // Using default reorder level
    final stockStatus = _getStockStatus(currentStock, reorderLevel);
    final statusColor = _getStatusColor(stockStatus);
    final isLowStock =
        stockStatus == 'Low Stock' || stockStatus == 'Out of Stock';

    return Container(
      margin: EdgeInsets.fromLTRB(4.w, 0, 4.w, 8),
      child: Slidable(
        key: ValueKey(product.id),
        startActionPane: onStockAdjustment == null ? null : ActionPane(
          motion: const ScrollMotion(),
          children: [
            SlidableAction(
              onPressed: (_) => onStockAdjustment?.call(),
              backgroundColor: AppTheme.lightTheme.colorScheme.secondary,
              foregroundColor: Colors.white,
              icon: Icons.edit,
              label: 'Adjust',
              borderRadius: BorderRadius.circular(8),
            ),
          ],
        ),
        endActionPane: onReorder == null ? null : ActionPane(
          motion: const ScrollMotion(),
          children: [
            SlidableAction(
              onPressed: (_) => onReorder?.call(),
              backgroundColor: AppTheme.lightTheme.colorScheme.tertiary,
              foregroundColor: Colors.white,
              icon: Icons.shopping_cart,
              label: 'Reorder',
              borderRadius: BorderRadius.circular(8),
            ),
          ],
        ),
        child: GestureDetector(
          onTap: onTap,
          onLongPress: onTap == null ? null : () => onTap?.call(),
          child: Container(
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
            decoration: BoxDecoration(
              color: isSelected
                  ? AppTheme.lightTheme.colorScheme.secondary
                      .withValues(alpha: 0.08)
                  : Colors.white,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: isSelected
                    ? AppTheme.lightTheme.colorScheme.secondary
                    : const Color(0xFFE2E8F0),
                width: isSelected ? 1.5 : 1,
              ),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        product.name,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                          color: AppTheme.textPrimaryLight,
                        ),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        '${product.category} · ₱${product.sellingPrice.toStringAsFixed(2)}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(
                          fontSize: 12,
                          color: AppTheme.textSecondaryLight,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      '$currentStock',
                      style: GoogleFonts.inter(
                        fontSize: 17,
                        fontWeight: FontWeight.w700,
                        color: isLowStock
                            ? statusColor
                            : AppTheme.textPrimaryLight,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 7, vertical: 2),
                      decoration: BoxDecoration(
                        color: statusColor.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        stockStatus,
                        style: GoogleFonts.inter(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w600,
                          color: statusColor,
                        ),
                      ),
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

  String _getStockStatus(int currentStock, int reorderLevel) {
    if (currentStock == 0) return 'Out of Stock';
    if (currentStock <= reorderLevel) return 'Low Stock';
    return 'In Stock';
  }

  Color _getStatusColor(String status) {
    switch (status) {
      case 'Out of Stock':
        return AppTheme.errorLight;
      case 'Low Stock':
        return AppTheme.warningLight;
      case 'In Stock':
        return AppTheme.successLight;
      default:
        return AppTheme.textSecondaryLight;
    }
  }
}
