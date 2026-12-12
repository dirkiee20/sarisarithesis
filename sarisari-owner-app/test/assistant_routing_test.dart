import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_owner/core/assistant_routing.dart';
import 'package:sarisari_owner/core/owner_assistant.dart';

void main() {
  const assistant = OwnerAssistant();
  bool onPhone(String q) => phoneCanAnswer(q, assistant.detectIntentForTesting(q));

  test('the phone answers what its own summary holds', () {
    expect(onPhone('How much sales today?'), isTrue);
    expect(onPhone('What products are low stock?'), isTrue);
    expect(onPhone('May low stock ba?'), isTrue);
    expect(onPhone('What are my top products?'), isTrue);
    expect(onPhone('hello'), isTrue);
  });

  test('the server is asked only for what the phone cannot answer', () {
    expect(onPhone('How much is the utang of Nena?'), isFalse);
    expect(onPhone('Magkano benta kahapon?'), isFalse);
    expect(onPhone('Sales last week'), isFalse);
    expect(onPhone('How much did I sell on December 3?'), isFalse);
    expect(onPhone('Compare sales across branches'), isFalse);
    expect(onPhone('Which customer pays late?'), isFalse);
    expect(onPhone('Write me a poem'), isFalse);
    expect(onPhone('Which day had the best sales?'), isFalse);
    expect(onPhone('Hi, how much does Ben owe?'), isFalse);
  });
}
