import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

/// The restock photo on its own, full screen, so the cashier can check the
/// labels. Pinch to zoom. Pops with `true` when the cashier taps Retake.
class PhotoViewerScreen extends StatelessWidget {
  final Uint8List photo;

  /// Label of the retake button ("Retake" on phones, "Choose again" where
  /// there is no camera).
  final String retakeLabel;
  final IconData retakeIcon;

  const PhotoViewerScreen({
    super.key,
    required this.photo,
    this.retakeLabel = 'Retake',
    this.retakeIcon = Icons.photo_camera_outlined,
  });

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        leading: IconButton(
          tooltip: 'Close',
          icon: const Icon(Icons.close),
          onPressed: () => Navigator.of(context).pop(false),
        ),
        title: const Text('Restock photo'),
      ),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: InteractiveViewer(
                key: const Key('restock-photo-zoom'),
                minScale: 1,
                maxScale: 5,
                child: Center(
                  child: Image.memory(
                    photo,
                    fit: BoxFit.contain,
                    gaplessPlayback: true,
                    semanticLabel: 'Restock photo, full screen',
                  ),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(top: 8, bottom: 4),
              child: Text(
                'Pinch to zoom in on a label',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(color: Colors.white70),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
              child: Row(
                children: [
                  OutlinedButton.icon(
                    onPressed: () => Navigator.of(context).pop(true),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: Colors.white,
                      side: const BorderSide(color: Colors.white70),
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                    ),
                    icon: Icon(retakeIcon),
                    label: Text(retakeLabel),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: ElevatedButton(
                      onPressed: () => Navigator.of(context).pop(false),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: Colors.black87,
                        padding: const EdgeInsets.symmetric(vertical: 12),
                      ),
                      child: const Text('Back to results'),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
