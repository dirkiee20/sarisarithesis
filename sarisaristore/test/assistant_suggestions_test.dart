import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/core/cashier_assistant.dart';
import 'package:sarisari_pro/data/models/product_model.dart';

/// The assistant's suggestion chips and examples must only name products
/// the store actually has.
void main() {
  const parser = CashierAssistantParser();

  ProductModel product(int id, String name, double price, int stock) =>
      ProductModel(
        id: id,
        name: name,
        category: 'General',
        costPrice: price * 0.8,
        sellingPrice: price,
        stock: stock,
      );

  // A store with no Coke at all.
  final store = [
    product(1, 'Lucky Me Pancit Canton', 15, 40),
    product(2, 'Bear Brand Swak 33g', 12, 25),
    product(3, 'Piattos Cheese 40g', 22, 3),
    product(4, 'Safeguard Bar Soap', 30, 0),
  ];

  bool namesOnlyStoreProducts(String prompt) {
    for (final word in ['coke', 'cola', 'skyflakes', 'coffee']) {
      if (prompt.contains(word)) return false;
    }
    return true;
  }

  test('chips name only the store\'s own products', () {
    final chips = parser.suggestionsFor(store);

    expect(chips, contains('who owes utang?'));
    expect(chips.every(namesOnlyStoreProducts), isTrue, reason: '$chips');
    // The sale uses the product with the most stock, at its real price:
    // 2 x PHP 15 = PHP 30, so the cash amount is the next round note, 50.
    expect(chips, contains('sell 2 lucky cash 50'));
    expect(chips, contains('draft only sell 2 lucky'));
    // Stock goes to the product with the least left.
    expect(chips, contains('add stock 10 safeguard'));
  });

  test('every product chip works with the parser', () {
    final chips = parser.suggestionsFor(store);

    final sale = parser.answer('sell 2 lucky cash 50', store);
    expect(sale.canCompleteSale, isTrue);
    expect(sale.saleLines.single.product.name, 'Lucky Me Pancit Canton');
    expect(sale.paymentAmount! >= sale.saleTotal, isTrue);

    final price = chips.firstWhere((c) => c.startsWith('price '));
    final priceReply = parser.answer(price, store);
    expect(priceReply.intent, CashierAssistantIntent.priceCheck);
    expect(store.any((p) => priceReply.message.startsWith(p.name)), isTrue);
  });

  test('never suggests selling an out-of-stock product', () {
    final onlyOneInStock = [
      product(1, 'Safeguard Bar Soap', 30, 0),
      product(2, 'Piattos Cheese 40g', 22, 1),
    ];
    final chips = parser.suggestionsFor(onlyOneInStock);

    expect(chips, contains('sell 1 piattos cash 50'));
    expect(chips.where((c) => c.contains('sell') && c.contains('safeguard')),
        isEmpty);
  });

  test('with nothing in stock, no sale chips', () {
    final chips = parser.suggestionsFor([
      product(1, 'Safeguard Bar Soap', 30, 0),
    ]);

    expect(chips.where((c) => c.contains('sell')), isEmpty);
    expect(chips, contains('add stock 10 safeguard'));
  });

  test('with no products, only chips that name no product', () {
    final chips = parser.suggestionsFor(const []);

    expect(chips, [
      'who owes utang?',
      'add expense utilities 250',
      'generate sales report today',
    ]);
    final help = parser.answer('help', const []);
    expect(help.message, contains('no products yet'));
  });

  test('uses a longer name when the short one matches two products', () {
    final similar = [
      product(1, 'Nissin Cup Noodles Beef', 30, 20),
      product(2, 'Nissin Cup Noodles Seafood', 30, 10),
    ];
    final chips = parser.suggestionsFor(similar);

    final sale = chips.firstWhere((c) => c.startsWith('sell '));
    expect(parser.answer(sale, similar).saleLines, hasLength(1));
  });

  test('help and hints use the store\'s products, not Coke', () {
    final help = parser.answer('help', store).message;
    expect(help, contains('"sell 2 lucky cash 50"'));
    expect(namesOnlyStoreProducts(help), isTrue, reason: help);

    final draft = parser.answer('sell 3 piattos', store);
    expect(draft.message, contains('"sell 3 piattos cash 100"'));

    final unknownStock = parser.answer('add stock 10 kopiko', store);
    expect(unknownStock.message, contains('"add stock 10 safeguard"'));
  });

  test('a product named like a command does not loop', () {
    final chips = parser.suggestionsFor([
      product(1, 'Help Detergent', 10, 5),
    ]);
    expect(chips, isNotEmpty);
  });
}
