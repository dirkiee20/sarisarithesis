// Customers list, usual items and "Buy again" (the logic behind the
// Customers screen and the customer's page).
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/data/models/product_model.dart';
import 'package:sarisari_pro/data/models/transaction_item_model.dart';
import 'package:sarisari_pro/data/models/transaction_model.dart';
import 'package:sarisari_pro/services/customer_service.dart';
import 'package:sarisari_pro/services/utang_service.dart';

CustomerSaleRef sale(int id, String? name, {String? contact, String? customerId, int day = 1, double total = 50}) =>
    CustomerSaleRef(
      id: id,
      name: name,
      contact: contact,
      customerId: customerId,
      total: total,
      at: DateTime(2026, 12, day, 10),
    );

TransactionItemModel item(int saleId, int productId, String name, int qty, double price) => TransactionItemModel(
      transactionId: saleId,
      productId: productId,
      productName: name,
      unitPrice: price,
      costPrice: 0,
      quantity: qty,
      subtotal: price * qty,
      profit: 0,
    );

CustomerPurchase purchase(int id, List<TransactionItemModel> items, {int day = 1}) => CustomerPurchase(
      sale: TransactionModel(
        id: id,
        totalAmount: items.fold<double>(0, (s, i) => s + i.subtotal),
        totalProfit: 0,
        transactionDate: DateTime(2026, 12, day, 10),
      ),
      items: items,
    );

ProductModel product(int id, String name, {double price = 10, int stock = 20}) =>
    ProductModel(id: id, name: name, category: 'General', costPrice: 0, sellingPrice: price, stock: stock);

void main() {
  group('groupCustomers', () {
    const nena = Customer(id: 'u1', name: 'Aling Nena', contact: '0917 123 4567', balance: 120);

    test('puts credit sales and cash sales of the same person together', () {
      final list = groupCustomers([nena], [
        sale(1, 'Aling Nena', customerId: 'u1', day: 3),
        sale(2, 'aling  nena', contact: '+63 917 123 4567', day: 5),
        sale(3, 'Aling Nena', day: 1),
        sale(4, 'Mang Jose', contact: '0918 000 1111', day: 4),
      ]);
      expect(list.map((c) => c.name), ['Aling Nena', 'Mang Jose']);
      expect(list.first.visits, 3);
      expect(list.first.utang?.id, 'u1');
      expect(list.first.owes, isTrue);
    });

    test('keeps two people with the same name and different numbers apart', () {
      final list = groupCustomers([], [
        sale(1, 'Ben', contact: '0917 111 1111'),
        sale(2, 'Ben', contact: '0917 222 2222'),
      ]);
      expect(list.length, 2);
    });

    test('a sale with no name is not a customer', () {
      expect(groupCustomers([], [sale(1, null), sale(2, '  ')]), isEmpty);
    });

    test('an utang customer with no sales on this phone is still listed', () {
      final list = groupCustomers([nena], []);
      expect(list.single.visits, 0);
    });
  });

  test('filterCustomers finds by name or phone number', () {
    final list = groupCustomers([], [
      sale(1, 'Aling Nena', contact: '+63 917 123 4567'),
      sale(2, 'Mang Jose', contact: '0918 000 1111'),
    ]);
    expect(filterCustomers(list, 'nena').single.name, 'Aling Nena');
    expect(filterCustomers(list, '0917 123').single.name, 'Aling Nena');
    expect(filterCustomers(list, '1111').single.name, 'Mang Jose');
    expect(filterCustomers(list, 'pedro'), isEmpty);
    expect(filterCustomers(list, '').length, 2);
  });

  test('usualItems lists what they bought at least twice, with their usual quantity', () {
    final items = usualItems([
      purchase(3, [item(3, 1, 'Bear Brand 33g', 2, 12), item(3, 2, 'Lucky Me Pancit Canton', 1, 15)], day: 3),
      purchase(2, [item(2, 1, 'Bear Brand 33g', 2, 11), item(2, 3, 'Coke Mismo', 1, 20)], day: 2),
      purchase(1, [item(1, 1, 'Bear Brand 33g', 3, 11), item(1, 2, 'Lucky Me Pancit Canton', 2, 15)], day: 1),
    ]);
    expect(items.map((i) => i.name), ['Bear Brand 33g', 'Lucky Me Pancit Canton']);
    expect(items.first.times, 3);
    expect(items.first.quantity, 2);
    expect(items.first.lastPrice, 12);
    // A tie: the quantity from the latest purchase.
    expect(items[1].quantity, 1);
  });

  group('planRebuy', () {
    test('uses today\'s price and stock and notes what changed', () {
      final plan = planRebuy([
        const RebuyLine(productId: 1, name: 'Bear Brand 33g', quantity: 2, lastPrice: 11),
        const RebuyLine(productId: 2, name: 'Coke Mismo', quantity: 3, lastPrice: 20),
        const RebuyLine(productId: 3, name: 'Old Biscuit', quantity: 1, lastPrice: 5),
        const RebuyLine(productId: 4, name: 'Safeguard', quantity: 1, lastPrice: 30),
      ], [
        product(1, 'Bear Brand 33g', price: 12),
        product(2, 'Coke Mismo', price: 20, stock: 1),
        product(4, 'Safeguard', price: 30, stock: 0),
      ]);
      expect(plan.cartItems.map((i) => i['productId']), [1, 2]);
      expect(plan.cartItems[1]['quantity'], 1);
      expect(plan.total, 12 * 2 + 20);
      final notes = plan.notes.map((n) => n.toString()).toList();
      expect(notes, contains('Bear Brand 33g: now ₱12.00 (was ₱11.00)'));
      expect(notes, contains('Coke Mismo: only 1 left, adding 1 instead of 3'));
      expect(notes, contains('Old Biscuit: no longer sold, left out'));
      expect(notes, contains('Safeguard: out of stock, left out'));
    });

    test('finds a product added again under a new id by its name', () {
      final plan = planRebuy(
        [const RebuyLine(productId: 9, name: 'Coke Mismo', quantity: 1, lastPrice: 20)],
        [product(5, 'coke mismo', price: 20)],
      );
      expect(plan.cartItems.single['productId'], 5);
      expect(plan.notes, isEmpty);
    });
  });
}
