import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';

import '../../../core/app_export.dart';

/// "Scan product" at the top of Add product: photograph the product and the
/// form is filled in from its packaging.
class ProductScanCard extends StatelessWidget {
  final bool scanning;

  /// Shown after a scan: what was filled in and what still needs checking.
  final List<String> notes;

  /// Shown in orange after a scan that needs attention.
  final String? warning;
  final VoidCallback? onTakePhoto;
  final VoidCallback? onChooseFromGallery;

  const ProductScanCard({
    super.key,
    required this.scanning,
    this.notes = const [],
    this.warning,
    this.onTakePhoto,
    this.onChooseFromGallery,
  });

  @override
  Widget build(BuildContext context) {
    final theme = AppTheme.lightTheme;
    final primary = theme.colorScheme.primary;

    return Container(
      padding: EdgeInsets.all(4.w),
      decoration: BoxDecoration(
        color: primary.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: primary.withValues(alpha: 0.25)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.document_scanner_outlined, color: primary, size: 6.w),
              SizedBox(width: 3.w),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Scan product',
                      style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
                    ),
                    SizedBox(height: 0.3.h),
                    Text(
                      'Take a photo of the product. The name, category, barcode and count are filled in for you; you add the prices.',
                      style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
            ],
          ),
          SizedBox(height: 1.5.h),
          if (scanning)
            Row(
              children: [
                SizedBox(
                  width: 5.w,
                  height: 5.w,
                  child: CircularProgressIndicator(strokeWidth: 2, color: primary),
                ),
                SizedBox(width: 3.w),
                Expanded(
                  child: Text('Reading the packaging...', style: theme.textTheme.bodyMedium),
                ),
              ],
            )
          else
            Row(
              children: [
                Expanded(
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      padding: EdgeInsets.symmetric(horizontal: 2.w, vertical: 1.4.h),
                    ),
                    onPressed: onTakePhoto,
                    icon: const Icon(Icons.photo_camera, size: 18),
                    label: const Text('Take photo'),
                  ),
                ),
                SizedBox(width: 2.w),
                Expanded(
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      padding: EdgeInsets.symmetric(horizontal: 2.w, vertical: 1.4.h),
                    ),
                    onPressed: onChooseFromGallery,
                    icon: const Icon(Icons.photo_library_outlined, size: 18),
                    label: const Text('Gallery'),
                  ),
                ),
              ],
            ),
          if (!scanning && notes.isNotEmpty) ...[
            SizedBox(height: 1.5.h),
            for (final note in notes)
              Padding(
                padding: EdgeInsets.only(bottom: 0.5.h),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.check_circle, color: AppTheme.successLight, size: 4.5.w),
                    SizedBox(width: 2.w),
                    Expanded(child: Text(note, style: theme.textTheme.bodySmall)),
                  ],
                ),
              ),
          ],
          if (!scanning && warning != null) ...[
            SizedBox(height: 1.5.h),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.info_outline, color: AppTheme.warningLight, size: 5.w),
                SizedBox(width: 2.w),
                Expanded(child: Text(warning!, style: theme.textTheme.bodySmall)),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
