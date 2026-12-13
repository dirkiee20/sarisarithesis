import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Choices the cashier makes in Account > App Settings. They belong to this
/// device, not to the account, so they are kept when someone signs out.
class AppSettings extends ChangeNotifier {
  AppSettings._();
  static final AppSettings instance = AppSettings._();

  /// Every key starts with this, so sign-out can keep them.
  static const String keyPrefix = 'settings_';

  static const _lowStockKey = '${keyPrefix}alert_low_stock';
  static const _utangKey = '${keyPrefix}alert_utang';
  static const _syncKey = '${keyPrefix}alert_sync';
  static const _vibrateKey = '${keyPrefix}alert_vibrate';
  static const _textScaleKey = '${keyPrefix}text_scale';
  static const _boldTextKey = '${keyPrefix}bold_text';

  /// Text sizes offered in Appearance, smallest first.
  static const List<TextSizeOption> textSizes = [
    TextSizeOption('Small', 0.9),
    TextSizeOption('Default', 1.0),
    TextSizeOption('Large', 1.1),
    TextSizeOption('Extra large', 1.2),
  ];

  /// A product with this many items or fewer is low on stock. The same
  /// level the Stock and Products tabs use.
  static const int lowStockLevel = 10;

  bool lowStockAlerts = true;
  bool utangReminders = true;
  bool syncAlerts = true;
  bool vibrate = false;
  double textScale = 1.0;
  bool boldText = false;

  Future<void> load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      lowStockAlerts = prefs.getBool(_lowStockKey) ?? true;
      utangReminders = prefs.getBool(_utangKey) ?? true;
      syncAlerts = prefs.getBool(_syncKey) ?? true;
      vibrate = prefs.getBool(_vibrateKey) ?? false;
      textScale = _validScale(prefs.getDouble(_textScaleKey));
      boldText = prefs.getBool(_boldTextKey) ?? false;
    } catch (e) {
      debugPrint('Could not load app settings: $e');
    }
    notifyListeners();
  }

  Future<void> setLowStockAlerts(bool value) => _setBool(_lowStockKey, value, () => lowStockAlerts = value);
  Future<void> setUtangReminders(bool value) => _setBool(_utangKey, value, () => utangReminders = value);
  Future<void> setSyncAlerts(bool value) => _setBool(_syncKey, value, () => syncAlerts = value);
  Future<void> setVibrate(bool value) => _setBool(_vibrateKey, value, () => vibrate = value);
  Future<void> setBoldText(bool value) => _setBool(_boldTextKey, value, () => boldText = value);

  Future<void> setTextScale(double value) async {
    textScale = _validScale(value);
    notifyListeners();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setDouble(_textScaleKey, textScale);
  }

  String get textSizeLabel =>
      textSizes.firstWhere((o) => o.scale == textScale, orElse: () => textSizes[1]).label;

  Future<void> _setBool(String key, bool value, void Function() apply) async {
    apply();
    notifyListeners();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(key, value);
  }

  static double _validScale(double? value) {
    for (final option in textSizes) {
      if (value != null && (option.scale - value).abs() < 0.001) return option.scale;
    }
    return 1.0;
  }

  /// Signs out: forgets the session but keeps this device's settings.
  static Future<void> clearSessionKeepSettings(SharedPreferences prefs) async {
    for (final key in prefs.getKeys().toList()) {
      if (!key.startsWith(keyPrefix)) await prefs.remove(key);
    }
  }

  @visibleForTesting
  void resetForTesting() {
    lowStockAlerts = true;
    utangReminders = true;
    syncAlerts = true;
    vibrate = false;
    textScale = 1.0;
    boldText = false;
  }
}

class TextSizeOption {
  const TextSizeOption(this.label, this.scale);
  final String label;
  final double scale;
}
