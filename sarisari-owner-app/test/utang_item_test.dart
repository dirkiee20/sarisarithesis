import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_owner/core/live_service.dart';

// Each product in a customer's utang history carries what the owner app
// needs to show it: name, quantity, price, and the picture to load.
void main() {
  test('an utang entry reads its products and their picture versions', () {
    final entry = UtangEntry({
      'id': 'c1',
      'entry_type': 'credit',
      'amount': 120,
      'unpaid': 120,
      'items': [
        {
          'product_id': 'p-canton',
          'product_name': 'Pancit Canton',
          'quantity': 3,
          'unit_price': 15,
          'subtotal': 45,
          'price_estimated': false,
          'image_updated_at': '2026-12-10T02:00:00.000Z',
        },
        {'product_id': null, 'product_name': 'Ice', 'quantity': 1, 'unit_price': 75, 'subtotal': 75, 'price_estimated': true},
      ],
    });
    expect(entry.items.length, 2);
    expect(entry.items.first.productId, 'p-canton');
    expect(entry.items.first.imageVersion, '2026-12-10T02:00:00.000Z');
    expect(entry.items.first.quantity, 3);
    expect(entry.items.last.productId, '');
    expect(entry.items.last.imageVersion, '');
    expect(entry.items.last.priceEstimated, isTrue);
  });
}
