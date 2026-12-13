import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_owner/core/owner_assistant.dart';

void main() {
  const assistant = OwnerAssistant();
  final snapshot = BusinessSnapshot.sample(
    ownerName: 'Maria',
    storeName: 'Maria Store',
  );

  test('detects sales intent from common owner question', () {
    expect(
      assistant.detectIntentForTesting('How much sales today?'),
      AssistantIntent.salesToday,
    );
  });

  test('answers low stock questions with affected products', () {
    final reply = assistant.answer('What products are low stock?', snapshot);

    expect(reply.intent, AssistantIntent.lowStock);
    expect(reply.message, contains('Chippy BBQ'));
    expect(reply.message, contains('Marlboro Red'));
    expect(reply.message, contains('Skyflakes Crackers'));
  });

  test('builds introductory health message with owner and store name', () {
    final reply = assistant.buildIntro(snapshot);

    expect(reply.message, contains('Maria'));
    expect(reply.message, contains('Maria Store'));
    expect(reply.message, contains('pretty healthy'));
  });

  test('health answer compares expenses against profit and margin', () {
    const tightSnapshot = BusinessSnapshot(
      ownerName: 'Maria',
      storeName: 'Maria Store',
      todayRevenue: 3000,
      todayProfit: 1000,
      todayExpenses: 1400,
      todayTransactions: 20,
      weeklyRevenue: 12000,
      weeklyProfit: 4200,
      weeklyExpenses: 5200,
      pendingOrders: 0,
      products: [],
      topProducts: [],
    );

    final reply = assistant.answer('Is my business healthy?', tightSnapshot);

    expect(reply.intent, AssistantIntent.businessHealth);
    expect(reply.message, contains('needs attention'));
    expect(reply.message, contains('net income'));
    expect(reply.message, contains('Expenses are higher than gross profit'));
  });

  test('expense answer explains expense ratio', () {
    final reply = assistant.answer('Are my expenses okay?', snapshot);

    expect(reply.intent, AssistantIntent.expenses);
    expect(reply.message, contains('of today revenue'));
    expect(reply.message, contains('Expenses are not eating too much'));
  });

  test('with no products, stock answers say so instead of "stable"', () {
    const empty = BusinessSnapshot(
      ownerName: 'Maria',
      storeName: 'Maria Store',
      todayRevenue: 0,
      todayProfit: 0,
      todayExpenses: 0,
      todayTransactions: 0,
      weeklyRevenue: 0,
      weeklyProfit: 0,
      weeklyExpenses: 0,
      pendingOrders: 0,
      products: [],
      topProducts: [],
    );

    expect(assistant.answer('What products are low stock?', empty).message,
        contains('No products are synced'));
    expect(assistant.answer('What should I restock?', empty).message,
        contains('No products are synced'));
    expect(assistant.buildIntro(empty).message,
        isNot(contains('Inventory looks stable')));
  });

  test('restock advice names only a best seller the store still has', () {
    const snapshot = BusinessSnapshot(
      ownerName: 'Maria',
      storeName: 'Maria Store',
      todayRevenue: 500,
      todayProfit: 150,
      todayExpenses: 0,
      todayTransactions: 5,
      weeklyRevenue: 500,
      weeklyProfit: 150,
      weeklyExpenses: 0,
      pendingOrders: 0,
      products: [
        ProductStock(name: 'Piattos Cheese', category: 'Snacks', price: 22, stock: 40, status: 'In Stock'),
      ],
      topProducts: [
        TopProduct(name: 'Coke 1.5L', revenue: 300, quantitySold: 4),
        TopProduct(name: 'Piattos Cheese', revenue: 200, quantitySold: 9),
      ],
    );

    final reply = assistant.answer('What should I restock?', snapshot);
    expect(reply.message, contains('Piattos Cheese'));
    expect(reply.message, isNot(contains('Coke')));
  });
}
