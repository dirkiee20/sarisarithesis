/// Answers "how much is X's utang and for what" from data on this phone,
/// so the cashier gets an answer even with no signal.
///
/// The matching rules are the same as the server's:
/// - a void payment (method 'void', reference = the sale's number) cancels
///   its own credit first;
/// - every other payment pays the oldest utang first.
library;

class UtangItemLine {
  const UtangItemLine({required this.name, required this.quantity, required this.subtotal});
  final String name;
  final double quantity;
  final double subtotal;
}

class UtangEntryInput {
  const UtangEntryInput({
    required this.id,
    required this.type,
    required this.amount,
    required this.occurredAt,
    this.reference,
    this.paymentMethod,
  });

  final String id;
  final String type; // 'credit' | 'payment'
  final double amount;
  final DateTime occurredAt;
  final String? reference;
  final String? paymentMethod;
}

class OpenCredit {
  const OpenCredit(this.entry, this.remaining);
  final UtangEntryInput entry;
  final double remaining;
}

/// Credits that are still unpaid, oldest first.
List<OpenCredit> openCredits(List<UtangEntryInput> entries) {
  final sorted = [...entries]..sort((a, b) => a.occurredAt.compareTo(b.occurredAt));
  final credits = sorted.where((e) => e.type == 'credit').toList();
  final left = {for (final c in credits) c.id: c.amount};
  var pool = 0.0;
  for (final p in sorted.where((e) => e.type == 'payment')) {
    var amount = p.amount;
    if (p.paymentMethod == 'void' && p.reference != null) {
      for (final c in credits) {
        if (c.reference != p.reference) continue;
        final take = amount < left[c.id]! ? amount : left[c.id]!;
        left[c.id] = left[c.id]! - take;
        amount -= take;
        if (amount <= 0.004) break;
      }
    }
    pool += amount;
  }
  for (final c in credits) {
    if (pool <= 0.004) break;
    final take = pool < left[c.id]! ? pool : left[c.id]!;
    left[c.id] = left[c.id]! - take;
    pool -= take;
  }
  return [
    for (final c in credits)
      if (left[c.id]! > 0.004) OpenCredit(c, left[c.id]!),
  ];
}

const _honorifics = {
  'aling', 'mang', 'ate', 'kuya', 'si', 'ni', 'kay', 'sina', 'nina', 'tita', 'tito',
  'lola', 'lolo', 'manang', 'manong', 'mr', 'mrs', 'ms', 'miss', 'sir', 'maam', 'ma',
};

String normalizeName(String s) => s
    .toLowerCase()
    .replaceAll(RegExp(r"[^a-z0-9ñ\s]"), ' ')
    .split(RegExp(r'\s+'))
    .where((w) => w.isNotEmpty && !_honorifics.contains(w))
    .join(' ');

int _distance(String a, String b) {
  if (a == b) return 0;
  if (a.isEmpty) return b.length;
  if (b.isEmpty) return a.length;
  var prev = List<int>.generate(b.length + 1, (i) => i);
  for (var i = 1; i <= a.length; i++) {
    final cur = List<int>.filled(b.length + 1, 0)..[0] = i;
    for (var j = 1; j <= b.length; j++) {
      final cost = a[i - 1] == b[j - 1] ? 0 : 1;
      cur[j] = [prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost].reduce((x, y) => x < y ? x : y);
    }
    prev = cur;
  }
  return prev[b.length];
}

// Same scoring as the server's nameScore.
double _wordScore(String q, String w) {
  if (w == q) return 1;
  final shorter = q.length < w.length ? q.length : w.length;
  final longer = q.length > w.length ? q.length : w.length;
  if (w.startsWith(q) || q.startsWith(w)) return 0.85 * shorter / longer + 0.1;
  final sim = 1 - _distance(q, w) / longer;
  return sim >= 0.6 ? sim * 0.85 : 0;
}

/// How well [query] fits [name], 0 to 1. "nina crus" fits "Nena Cruz".
double nameScore(String query, String name) {
  final q = normalizeName(query);
  final n = normalizeName(name);
  if (q.isEmpty || n.isEmpty) return 0;
  if (q == n) return 1;
  final qWords = q.split(' ');
  final nWords = n.split(' ');
  var total = 0.0;
  for (final qw in qWords) {
    var best = 0.0;
    for (final nw in nWords) {
      final s = _wordScore(qw, nw);
      if (s > best) best = s;
    }
    total += best;
  }
  return total / qWords.length;
}

final _utangWords = RegExp(r'\b(utang|owe|owes|owed|owing|debt|credit|balance|listahan|pautang|inutang)\b', caseSensitive: false);

bool isUtangQuestion(String text) => _utangWords.hasMatch(text);

/// "magkano utang ni Aling Nena?" -> "Nena". Returns null when the question
/// names nobody ("who owes the most?").
String? nameInQuestion(String text) {
  const filler = {
    'how', 'much', 'is', 'the', 'of', 'what', 'does', 'do', 'owe', 'owes', 'owed', 'owing', 'utang', 'magkano', 'ang',
    'ng', 'na', 'pa', 'ba', 'po', 'yung', 'credit', 'balance', 'debt', 'still', 'and', 'products', 'items',
    'are', 'for', 'show', 'me', 'check', 'his', 'her', 'their', 'customer', 'listahan', 'inutang', 'pautang', 'sa',
    'anong', 'ano', 'mga', 'produkto', 'kinuha', 'who', 'most', 'please', 'pls', 'today', 'total', 'list', 'with',
    'all', 'customers', 'has', 'have', 'many', 'how\'s', 'whats', "what's", 'to', 'us', 'store', 'a', 'an', 'it',
  };
  final words = text
      .replaceAll(RegExp(r"'s\b"), '')
      .replaceAll(RegExp(r'[^A-Za-zÑñ\s]'), ' ')
      .split(RegExp(r'\s+'))
      .where((w) => w.isNotEmpty)
      .where((w) => !filler.contains(w.toLowerCase()))
      .toList();
  final name = normalizeName(words.join(' '));
  return name.isEmpty ? null : name;
}

String peso(num v) {
  final fixed = v.abs().toStringAsFixed(2);
  final parts = fixed.split('.');
  final whole = parts[0].replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');
  return '${v < 0 ? '-' : ''}₱$whole.${parts[1]}';
}

String _qty(double q) => q == q.roundToDouble() ? q.toInt().toString() : q.toStringAsFixed(2);

String _date(DateTime d) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${months[d.month - 1]} ${d.day}';
}

/// One customer's utang, written out for the chat.
String describeUtang({
  required String name,
  required double balance,
  required List<OpenCredit> open,
  required Map<String, List<UtangItemLine>> itemsByEntry,
}) {
  if (balance <= 0.004) return '$name has no utang right now.';
  final b = StringBuffer('$name owes ${peso(balance)}.');
  if (open.isEmpty) return b.toString();
  b.write('\n\nStill unpaid, oldest first:');
  var missingItems = false;
  for (final o in open) {
    final e = o.entry;
    final part = o.remaining < e.amount - 0.004 ? ' (${peso(o.remaining)} of ${peso(e.amount)} left)' : '';
    b.write('\n• ${_date(e.occurredAt)}: ${peso(o.remaining)}$part');
    final items = itemsByEntry[e.id] ?? const [];
    if (items.isEmpty) {
      missingItems = true;
    } else {
      for (final i in items) {
        b.write('\n   ${_qty(i.quantity)} × ${i.name}');
      }
    }
  }
  b.write('\n\nPayments count against the oldest utang first.');
  if (missingItems) {
    b.write(' Some sales were rung up on another phone, so their items show when you are online.');
  }
  return b.toString();
}
