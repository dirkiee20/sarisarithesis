/// Small formatting helpers (the app does not ship package:intl).
String formatPeso(num value) {
  final negative = value < 0;
  final fixed = value.abs().toStringAsFixed(2);
  final whole = fixed.split('.')[0];
  final cents = fixed.split('.')[1];
  final grouped = whole.replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
  return '${negative ? '-' : ''}\u20B1$grouped.$cents';
}

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

String formatTime(DateTime t) {
  final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
  return '$h:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'AM' : 'PM'}';
}

String formatDay(DateTime t) => '${_months[t.month - 1]} ${t.day}';

String formatDayTime(DateTime t) => '${formatDay(t)}, ${formatTime(t)}';
