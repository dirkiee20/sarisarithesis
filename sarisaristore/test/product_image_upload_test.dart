// A picture picked in the cashier app (phone or web) is sent to the server
// as a data: URL, so the owner app sees it too.
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/services/product_service.dart';

void main() {
  test('JPG, PNG and WebP pictures become data URLs', () {
    expect(productImageDataUrl([0xFF, 0xD8, 0xFF, 0xE0, 1, 2]), startsWith('data:image/jpeg;base64,'));
    expect(productImageDataUrl([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A]), startsWith('data:image/png;base64,'));
    expect(
      productImageDataUrl([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
      startsWith('data:image/webp;base64,'),
    );
  });

  test('other files and pictures over 2 MB are not sent', () {
    expect(productImageDataUrl([0x47, 0x49, 0x46, 0x38]), isNull); // GIF
    expect(productImageDataUrl([]), isNull);
    expect(productImageDataUrl([0xFF, 0xD8, 0xFF, ...List.filled(2 * 1024 * 1024, 0)]), isNull);
  });
}
