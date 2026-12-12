import 'cashier_assistant.dart';
import 'utang_lookup.dart';

/// Where a question is answered. The phone always goes first; the store
/// assistant on the server (the online AI model) is asked only when the
/// phone can't answer.
enum AssistantRoute {
  /// Sales, stock, prices, expenses and reports: answered on the phone.
  phone,

  /// Utang: answered from the phone's own utang data, and sent to the server
  /// only when the phone doesn't have the customer.
  phoneUtang,

  /// Questions the phone doesn't understand or can't answer from its data.
  server,
}

final _otherTime = RegExp(
  r"\b(yesterday|kahapon|last|week|weeks|month|months|year|linggo|buwan|taon|since|between|ago|nakaraan|noong|"
  r'jan|january|feb|february|march|april|june|july|august|sept|september|october|november|december|'
  r'monday|tuesday|wednesday|thursday|friday|saturday|sunday|lunes|martes|miyerkules|huwebes|biyernes|sabado)\b',
  caseSensitive: false,
);

/// True when the question asks about a day other than today.
bool mentionsOtherDay(String question) =>
    _otherTime.hasMatch(question) || RegExp(r'\d{1,2}/\d{1,2}').hasMatch(question);

AssistantRoute routeFor(String question, CashierAssistantIntent intent) {
  switch (intent) {
    case CashierAssistantIntent.createSale:
    case CashierAssistantIntent.addStock:
    case CashierAssistantIntent.addExpense:
    case CashierAssistantIntent.generateReport:
    case CashierAssistantIntent.greeting:
    case CashierAssistantIntent.help:
      return AssistantRoute.phone;
    case CashierAssistantIntent.todaySales:
      if (mentionsOtherDay(question)) return AssistantRoute.server;
      break;
    case CashierAssistantIntent.unknown:
      return isUtangQuestion(question) ? AssistantRoute.phoneUtang : AssistantRoute.server;
    default:
      break;
  }
  return isUtangQuestion(question) ? AssistantRoute.phoneUtang : AssistantRoute.phone;
}
