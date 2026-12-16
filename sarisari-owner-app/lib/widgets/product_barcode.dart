import 'package:barcode/barcode.dart';
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

/// Show a scannable, high contrast label with quiet zones on both sides.
class ProductBarcode extends StatelessWidget {
  const ProductBarcode(this.code, {super.key});
  final String code;

  @override
  Widget build(BuildContext context) {
    if (code.isEmpty) return const SizedBox.shrink();
    final ean = Barcode.ean13();
    final format =
        code.length == 13 && ean.isValid(code) ? ean : Barcode.code128();
    return Center(
      child: Container(
        color: Colors.white,
        padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 24),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          if (code.length <= 24 && format.isValid(code))
            SvgPicture.string(
              format.toSvg(code, width: 240, height: 54, drawText: false),
              width: 240,
              height: 54,
            ),
          if (Barcode.qrCode().isValid(code))
            Padding(
              padding: const EdgeInsets.all(16),
              child: SvgPicture.string(
                Barcode.qrCode()
                    .toSvg(code, width: 128, height: 128, drawText: false),
                width: 128,
                height: 128,
                semanticsLabel: 'Product QR code',
                key: const Key('product-qr'),
              ),
            ),
          SelectableText(code,
              style: const TextStyle(
                  color: Colors.black, letterSpacing: 1.5, fontSize: 13)),
        ]),
      ),
    );
  }
}
