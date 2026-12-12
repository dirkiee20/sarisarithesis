import 'owner_assistant.dart';

/// Decides whether the phone answers a question itself or asks the store
/// assistant on the server (the online AI model).
///
/// The phone always goes first. The server is asked only when the phone
/// can't answer: questions it doesn't understand, and questions about data
/// the phone's summary doesn't hold, such as utang, a named customer, or a
/// day other than today.
bool phoneCanAnswer(String question, AssistantIntent intent) {
  if (intent == AssistantIntent.unknown) return false;
  // The phone's greeting check matches parts of words ("which" has "hi"),
  // so only a short message counts as a greeting.
  if (intent == AssistantIntent.greeting) {
    return question.trim().split(RegExp(r'\s+')).length <= 4 && !needsStoreLookup(question);
  }
  if (intent == AssistantIntent.help) return true;
  return !needsStoreLookup(question);
}

final _utangWords = RegExp(
  r'\b(utang|owe|owes|owed|owing|debt|credit|balance|listahan|pautang|inutang|customer|customers|suki)\b',
  caseSensitive: false,
);

final _otherTime = RegExp(
  r"\b(yesterday|kahapon|last|week|weeks|weekly|month|months|monthly|year|yearly|linggo|buwan|taon|"
  r'since|between|from|ago|nakaraan|noong|day|days|araw|when|kailan|average|'
  r'jan|january|feb|february|mar|march|apr|april|jun|june|jul|july|aug|august|'
  r'sep|sept|september|oct|october|nov|november|dec|december|'
  r'monday|tuesday|wednesday|thursday|friday|saturday|sunday|lunes|martes|miyerkules|huwebes|biyernes|sabado|linggo)\b',
  caseSensitive: false,
);

final _otherScope = RegExp(r'\b(branch|branches|sangay|compare|vs|versus|trend|why|bakit)\b', caseSensitive: false);

/// True when the question needs data the phone's summary doesn't have.
bool needsStoreLookup(String question) =>
    _utangWords.hasMatch(question) ||
    _otherTime.hasMatch(question) ||
    _otherScope.hasMatch(question) ||
    RegExp(r'\d{1,2}/\d{1,2}').hasMatch(question);
