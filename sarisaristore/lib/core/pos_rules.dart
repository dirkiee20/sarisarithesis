import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

class Offer {
  final String name, type;
  final double value;
  final String barcode;
  const Offer(this.name, this.type, this.value, {this.barcode = ''});
  bool applies(PriceLine line) =>
      (barcode.isEmpty || barcode == line.barcode) &&
      (!benefit || line.eligible) &&
      (type != 'bogo' || line.quantity >= 2);
  String get description => type == 'bogo'
      ? 'Buy 1 Take 1'
      : type == 'fixed'
          ? '₱${value.toStringAsFixed(2)}'
          : '$value%';
  bool get benefit => type == 'senior' || type == 'pwd';
  String get label =>
      '$name · $description${barcode.isEmpty ? "" : " · $barcode"}';
}

class PosRules {
  static Map settings = {};
  static final revision = ValueNotifier(0);
  static void load(SharedPreferences prefs) {
    final key = 'pos_${prefs.getString('auth_tenant_id')}';
    final next = jsonDecode(prefs.getString(key) ?? '{}') as Map;
    if (!mapEquals(settings, next) &&
        jsonEncode(settings) != jsonEncode(next)) {
      settings = next;
      revision.value++;
    }
  }

  static Future<void> save(
      SharedPreferences prefs, String tenant, Map config) async {
    final key = 'pos_$tenant';
    final encoded = jsonEncode(config);
    if (prefs.getString(key) != encoded) await prefs.setString(key, encoded);
    if (prefs.getString('auth_tenant_id') == tenant) load(prefs);
  }

  static bool get autoPrint => settings['autoPrint'] == true;
  static int get width => settings['paper'] == 58 ? 58 : 80;
  static double get vat => settings['taxType'] == 'vat'
      ? (settings['vatRate'] as num).toDouble()
      : 0;
  static List<Offer> get offers => [
        for (final r in settings['discounts'] ?? [])
          if (r['enabled'] == true &&
              (!['senior', 'pwd'].contains(r['type']) || r['value'] == 20))
            Offer(r['name'], r['type'], (r['value'] as num).toDouble(),
                barcode: r['barcode'] ?? '')
      ];
}

class PriceLine {
  final int cents, quantity;
  final String? barcode;
  final bool eligible, standard;
  const PriceLine(this.cents,
      {this.quantity = 1,
      this.barcode,
      this.eligible = false,
      this.standard = true});
  factory PriceLine.fromRow(Map row, int quantity) =>
      PriceLine(((row['selling_price'] as num) * 100).round() * quantity,
          quantity: quantity,
          barcode: row['barcode'],
          eligible: row['benefit_eligible'] == 1,
          standard: (row['tax_mode'] ?? 'standard') == 'standard');
}

/// Use cumulative rounding so line discounts add up to the exact ticket discount.
class Ticket {
  final List<int> amounts = [];
  int discount = 0, relief = 0, vat = 0, excluded = 0, total = 0;
  Ticket(List<PriceLine> lines, Offer? offer, double rate) {
    final base = lines
        .where((line) => offer?.applies(line) == true)
        .fold<int>(0, (s, l) => s + l.cents);
    int seen = 0, taxableDue = 0, exemptGross = 0;
    for (final line in lines) {
      final taxable = line.standard && rate > 0;
      final special = offer?.benefit == true && offer!.applies(line);
      if (special && taxable) exemptGross += line.cents;
      final removed = (exemptGross * rate / (100 + rate)).round() - relief;
      final net = line.cents - removed;
      var off = 0;
      if (offer?.type == 'bogo' && offer!.applies(line)) {
        // Cart rows represent one SKU, so different products cannot form a pair.
        off = (line.cents ~/ line.quantity) * (line.quantity ~/ 2);
      } else if (offer != null && offer.applies(line)) {
        seen += net;
        final target = offer.type == 'fixed'
            ? (offer.value * 100).round().clamp(0, base)
            : 0;
        off = offer.type == 'fixed'
            ? (base == 0 ? 0 : (target * seen / base).round() - discount)
            : (seen * offer.value / 100).round() - discount;
      }
      final due = net - off;
      if (!taxable || special) {
        excluded += due;
      } else {
        taxableDue += due;
        vat = (taxableDue * rate / (100 + rate)).round();
      }
      relief += removed;
      discount += off;
      total += due;
      amounts.add(due);
    }
  }
}
