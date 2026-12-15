import 'package:flutter/material.dart';

import '../../../core/app_export.dart';
import '../../../core/device_platform.dart';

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

  /// Heading and line under it; default to Scan product's.
  final String? title;
  final String? subtitle;

  /// False when the form was already filled from a photo elsewhere
  /// (Restock by photo), so there is nothing to take.
  final bool showButtons;

  const ProductScanCard({
    super.key,
    required this.scanning,
    this.notes = const [],
    this.warning,
    this.onTakePhoto,
    this.onChooseFromGallery,
    this.title,
    this.subtitle,
    this.showButtons = true,
  });

  @override
  Widget build(BuildContext context) {
    final theme = AppTheme.lightTheme;
    final primary = theme.colorScheme.primary;

    return Container(
      padding: AppTheme.formCardPadding,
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
              Icon(Icons.document_scanner_outlined, color: primary, size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title ?? 'Scan product',
                      style: AppTheme.formSectionTitle,
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle ??
                          'Take a photo of the product. The name, category, barcode and count are filled in for you; you add the prices.',
                      style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (showButtons || scanning) const SizedBox(height: 10),
          if (scanning)
            Row(
              children: [
                SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2, color: primary),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text('Reading the packaging...', style: theme.textTheme.bodyMedium),
                ),
              ],
            )
          else if (showButtons)
            Row(
              children: [
                Expanded(
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
                    ),
                    onPressed: takesPhotosWithCamera ? onTakePhoto : onChooseFromGallery,
                    icon: Icon(takesPhotosWithCamera ? Icons.photo_camera : Icons.photo_library_outlined, size: 18),
                    label: Text(takesPhotosWithCamera ? 'Take photo' : 'Choose photo'),
                  ),
                ),
                // The Windows app has no camera, so one button picks a file.
                if (takesPhotosWithCamera) const SizedBox(width: 8),
                if (takesPhotosWithCamera)
                Expanded(
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
                    ),
                    onPressed: onChooseFromGallery,
                    icon: const Icon(Icons.photo_library_outlined, size: 18),
                    label: const Text('Gallery'),
                  ),
                ),
              ],
            ),
          if (!scanning && notes.isNotEmpty) ...[
            const SizedBox(height: 8),
            for (final note in notes)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.check_circle, color: AppTheme.successLight, size: 16),
                    const SizedBox(width: 8),
                    Expanded(child: Text(note, style: theme.textTheme.bodySmall)),
                  ],
                ),
              ),
          ],
          if (!scanning && warning != null) ...[
            const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.info_outline, color: AppTheme.warningLight, size: 18),
                const SizedBox(width: 8),
                Expanded(child: Text(warning!, style: theme.textTheme.bodySmall)),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
