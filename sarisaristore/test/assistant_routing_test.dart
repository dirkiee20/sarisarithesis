import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/core/assistant_routing.dart';
import 'package:sarisari_pro/core/cashier_assistant.dart';

void main() {
  test('sales, stock and reports stay on the phone', () {
    expect(routeFor('Benta today?', CashierAssistantIntent.todaySales), AssistantRoute.phone);
    expect(routeFor('Low stock?', CashierAssistantIntent.lowStock), AssistantRoute.phone);
    expect(routeFor('2 coke', CashierAssistantIntent.createSale), AssistantRoute.phone);
  });

  test('utang is answered from the phone first', () {
    expect(routeFor('Magkano utang ni Nena?', CashierAssistantIntent.unknown), AssistantRoute.phoneUtang);
    expect(routeFor('How much does Ben owe?', CashierAssistantIntent.priceCheck), AssistantRoute.phoneUtang);
  });

  test('only what the phone cannot answer goes to the server', () {
    expect(routeFor('Magkano benta kahapon?', CashierAssistantIntent.todaySales), AssistantRoute.server);
    expect(routeFor('Sales last week', CashierAssistantIntent.todaySales), AssistantRoute.server);
    expect(routeFor('Which product sells best on weekends?', CashierAssistantIntent.unknown), AssistantRoute.server);
  });
}
