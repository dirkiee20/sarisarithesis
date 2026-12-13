import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:intl/intl.dart';

import 'api_client.dart';

double _num(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
int _int(dynamic v) => v is num ? v.round() : int.tryParse('$v') ?? 0;
String _str(dynamic v, [String fallback = '']) =>
    v == null || '$v'.isEmpty ? fallback : '$v';
Map<String, dynamic> _map(dynamic v) =>
    v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};

final _peso = NumberFormat('#,##0.00');
String peso(num value) => '₱${_peso.format(value)}';

double _round2(double v) => (v * 100).roundToDouble() / 100;

/// How VAT applies to plan prices: 'added' on top, 'included' inside the
/// price, or 'none' when the platform is Non-VAT. Matches the server.
class VatRule {
  const VatRule({this.mode = 'added', this.rate = 12});
  VatRule.fromJson(Map<String, dynamic> json)
      : mode = _str(json['vatMode'], 'added'),
        rate = _num(json['vatRate'] ?? 12);

  final String mode;
  final double rate;

  bool get added => mode == 'added';
  bool get none => mode == 'none' || rate <= 0;

  /// What the store pays for [planPrice] (already times the months).
  PlanPrice price(double planPrice) {
    final p = _round2(planPrice);
    if (none) return PlanPrice(net: p, vat: 0, total: p);
    if (added) {
      final vat = _round2(p * rate / 100);
      return PlanPrice(net: p, vat: vat, total: _round2(p + vat));
    }
    final vat = _round2(p * rate / (100 + rate));
    return PlanPrice(net: _round2(p - vat), vat: vat, total: p);
  }

  /// "+ 12% VAT", "VAT included" or "" for a Non-VAT platform.
  String get label => none
      ? ''
      : added
          ? '+ ${rate.toStringAsFixed(rate % 1 == 0 ? 0 : 2)}% VAT'
          : 'VAT included';
}

class PlanPrice {
  const PlanPrice({required this.net, required this.vat, required this.total});
  final double net;
  final double vat;
  final double total;

  /// "₱299.00 + ₱35.88 VAT = ₱334.88", or just the total when there is no VAT.
  String get breakdown =>
      vat == 0 ? peso(total) : '${peso(net)} + ${peso(vat)} VAT = ${peso(total)}';
}

String prettyDate(dynamic value) {
  final d = DateTime.tryParse('${value ?? ''}');
  return d == null ? '—' : DateFormat('MMM d, y').format(d.toLocal());
}

/// How the platform accepts payments, set by the admin.
class HowToPay {
  const HowToPay(this.raw);
  final Map<String, dynamic> raw;

  String get gcashName => _str(raw['gcashName']);
  String get gcashNumber => _str(raw['gcashNumber']);
  String get bankName => _str(raw['bankName']);
  String get bankAccountName => _str(raw['bankAccountName']);
  String get bankAccountNumber => _str(raw['bankAccountNumber']);
  String get instructions => _str(raw['instructions']);
  List<String> get methods => (raw['methods'] as List? ??
          const ['gcash', 'maya', 'bank transfer', 'cash'])
      .map((e) => '$e')
      .toList();
}

class PaymentSubmission {
  const PaymentSubmission(this.raw);
  final Map<String, dynamic> raw;

  String get status => _str(raw['status'], 'pending');
  String get tier => _str(raw['tier'], 'pro');
  int get months => _int(raw['months']);
  double get amount => _num(raw['amount']);
  String get method => _str(raw['method']);
  String get reference => _str(raw['reference']);
  String get reviewNote => _str(raw['review_note']);
  String get sentOn => prettyDate(raw['created_at']);
}

class SubscriptionPayment {
  const SubscriptionPayment(this.raw);
  final Map<String, dynamic> raw;

  String get tier => _str(raw['tier'], 'pro');
  int get months => _int(raw['months']);
  double get amount => _num(raw['amount']);
  double get vat => _num(raw['vat_amount']);
  String get method => _str(raw['method']);
  String get reference => _str(raw['reference']);
  String get id => _str(raw['id']);
  double get net => _num(raw['net_amount']);
  String get invoiceNumber => _str(raw['invoice_number']);
  String get paidOn => prettyDate(raw['paid_at']);
  String get covers =>
      '${prettyDate(raw['period_start'])} – ${prettyDate(raw['period_end'])}';
}

/// The store's plan and billing standing.
class BillingInfo {
  const BillingInfo(this.raw);
  final Map<String, dynamic> raw;

  Map<String, dynamic> get _plan => _map(raw['plan']);
  Map<String, dynamic> get _billing => _map(raw['billing']);

  String get tier => _str(_plan['tier'], 'free');
  String get planName => _str(_plan['name'], 'Free');
  double get monthlyPrice => _num(_plan['monthlyPrice']);

  /// How VAT applies to plan prices on this platform.
  VatRule get vat => VatRule.fromJson(_map(raw['pricing']));

  /// One month of the current plan with VAT: what the store pays.
  double get monthlyTotal => _plan['monthlyTotal'] == null
      ? vat.price(monthlyPrice).total
      : _num(_plan['monthlyTotal']);

  /// The plan price of one month of [tier], the figure VAT is worked from.
  double planPrice(String tier) {
    final p = _map(_map(_map(raw['pricing'])['plans'])[tier]);
    if (p.isEmpty) return tier == 'enterprise' ? 999 : 299;
    return _num(vat.mode == 'included' ? p['total'] : p['net']);
  }

  String get status => _str(raw['status'], 'active');
  String? get suspensionReason => raw['suspensionReason']?.toString();

  /// Why the store is suspended, in words the owner understands.
  String? get suspensionText {
    switch (suspensionReason) {
      case 'non_payment':
        return 'Your $planName plan payment is $daysOverdue day${daysOverdue == 1 ? '' : 's'} overdue.';
      case 'violation':
        return 'Your store broke the terms of use. Contact support to reopen it.';
      case 'free_ended':
        return 'Your free month has ended.';
      case null:
        return null;
      default:
        return 'Your subscription is on hold.';
    }
  }

  /// Set when an unpaid plan was moved to Free in the last 30 days.
  String? get endedPlanName => raw['planEnded'] is Map
      ? _str(_map(raw['planEnded'])['fromPlanName'], 'Pro')
      : null;
  String? get endedAt =>
      raw['planEnded'] is Map ? _map(raw['planEnded'])['at']?.toString() : null;
  bool get isSuspended => status == 'suspended';

  /// free, free_ended, current, due_soon, due_today, grace, overdue, suspended
  String get state => _str(_billing['state'], 'free');
  bool get freeEnded =>
      state == 'free_ended' || suspensionReason == 'free_ended';

  /// Last day of the free month (Free plan only).
  String? get freeEndsOn => _billing['freeEndsOn']?.toString();
  int? get freeDaysLeft =>
      _billing['daysLeft'] == null ? null : _int(_billing['daysLeft']);
  String get stateLabel => _str(_billing['label'], 'Free plan');
  String? get nextDueDate => _billing['nextDueDate']?.toString();
  int get daysOverdue => _int(_billing['daysOverdue']);
  HowToPay get howToPay => HowToPay(_map(raw['howToPay']));
  PaymentSubmission? get latestSubmission => raw['latestSubmission'] == null
      ? null
      : PaymentSubmission(_map(raw['latestSubmission']));

  bool get hasPendingPayment => latestSubmission?.status == 'pending';

  /// Show a reminder on the dashboard.
  bool get needsAttention =>
      const {
        'due_soon',
        'due_today',
        'grace',
        'overdue',
        'suspended',
        'free_ended'
      }.contains(state) ||
      (state == 'free' && freeDaysLeft != null && freeDaysLeft! <= 7);

  String get reminderText {
    final due = prettyDate(nextDueDate);
    switch (state) {
      case 'due_soon':
        return 'Your $planName plan renews on $due (${peso(monthlyTotal)}).';
      case 'due_today':
        return 'Your $planName plan payment of ${peso(monthlyTotal)} is due today.';
      case 'grace':
        return 'Your payment is $daysOverdue day${daysOverdue == 1 ? '' : 's'} late. Pay within the 7-day grace period to avoid suspension.';
      case 'overdue':
      case 'suspended':
        return 'Your store is suspended for non-payment. Pay now to reactivate it right away.';
      case 'free_ended':
        return 'Your free month has ended. Choose Pro or Enterprise to keep using SariSari Pro.';
      case 'free':
        if (freeDaysLeft == null) return stateLabel;
        return freeDaysLeft == 0
            ? 'Your free month ends today. Choose a plan to keep going.'
            : 'Your free month ends on ${prettyDate(freeEndsOn)} ($freeDaysLeft day${freeDaysLeft == 1 ? '' : 's'} left). Choose a plan to keep going.';
      default:
        return stateLabel;
    }
  }
}

/// What moving to another plan means: an upgrade or a downgrade, and for a
/// downgrade, what the store has to reduce first.
class PlanChange {
  PlanChange(Map<String, dynamic> json)
      : purpose = _str(json['purpose']),
        allowed = json['allowed'] != false,
        monthlyPrice = _num(json['monthlyPrice']),
        monthlyTotal =
            _num(_map(json['price'])['total'] ?? json['monthlyPrice']),
        problems = (json['problems'] as List? ?? const [])
            .map((p) => _str(_map(p)['message']))
            .where((m) => m.isNotEmpty)
            .toList();

  /// new, renewal, upgrade or downgrade.
  final String purpose;
  final bool allowed;
  final double monthlyPrice;

  /// One month of the new plan with VAT.
  final double monthlyTotal;

  /// One line per limit the store is over, e.g. "Deactivate 1 staff account."
  final List<String> problems;
}

class PlanOption {
  const PlanOption(
      {required this.tier,
      required this.name,
      required this.monthlyPrice,
      required this.highlights,
      this.vat = const VatRule()});
  final String tier;
  final String name;
  final double monthlyPrice;

  /// How VAT applies to [monthlyPrice].
  final VatRule vat;
  PlanPrice get price => vat.price(monthlyPrice);
  final List<String> highlights;
}

class BillingService {
  const BillingService();

  Future<BillingInfo> load() async {
    final response = await apiClient.get('/subscription');
    return BillingInfo(_map(response.data));
  }

  Future<
      ({
        List<SubscriptionPayment> payments,
        List<PaymentSubmission> submissions
      })> history() async {
    final response = await apiClient.get('/subscription/payments');
    final data = _map(response.data);
    return (
      payments: (data['payments'] as List? ?? const [])
          .map((p) => SubscriptionPayment(_map(p)))
          .toList(),
      submissions: (data['submissions'] as List? ?? const [])
          .map((s) => PaymentSubmission(_map(s)))
          .toList(),
    );
  }

  /// Plans with their key limits, from the same table the admin uses.
  Future<List<PlanOption>> plans() async {
    final response = await apiClient.get('/subscription/plans');
    final data = _map(response.data);
    final vat = data['pricing'] is Map
        ? VatRule.fromJson(_map(data['pricing']))
        : const VatRule();
    final actions = (data['categories'] as List? ?? const [])
        .expand((c) => (_map(c)['actions'] as List? ?? const []).map(_map))
        .toList();
    String describe(Map<String, dynamic> action, String tier) {
      final value = _map(action['values'])[tier];
      final label = _str(action['label']);
      if (action['type'] == 'feature') return value == true ? label : '';
      if (value == null) return '$label: unlimited';
      if (value == 0) return '';
      return '$label: $value';
    }

    return (data['plans'] as List? ?? const []).map((p) {
      final plan = _map(p);
      final tier = _str(plan['tier']);
      return PlanOption(
        tier: tier,
        name: _str(plan['name']),
        monthlyPrice: _num(plan['monthlyPrice']),
        vat: vat,
        highlights: actions
            .map((a) => describe(a, tier))
            .where((s) => s.isNotEmpty)
            .toList(),
      );
    }).toList();
  }

  /// The invoice for one confirmed payment.
  Future<Invoice> invoice(String paymentId) async {
    final response = await apiClient.get('/subscription/invoices/$paymentId');
    return Invoice(_map(_map(response.data)['invoice']));
  }

  /// Checks a move to [tier] before the owner pays for it.
  Future<PlanChange> changeCheck(String tier) async {
    final response = await apiClient
        .get('/subscription/change-check', queryParameters: {'tier': tier});
    return PlanChange(_map(response.data));
  }

  Future<void> submitPayment({
    required String tier,
    required int months,
    required double amount,
    required String method,
    required String reference,
    DateTime? paidOn,
    Uint8List? receipt,
  }) async {
    await apiClient.post('/subscription/payment-submissions', data: {
      'tier': tier,
      'months': months,
      'amount': amount,
      'method': method,
      'reference': reference,
      if (paidOn != null) 'paidOn': DateFormat('yyyy-MM-dd').format(paidOn),
      if (receipt != null)
        'receiptImage':
            'data:${receiptMime(receipt)};base64,${base64Encode(receipt)}',
    });
  }

  /// Image type from the file's first bytes (JPEG, PNG or WebP).
  static String receiptMime(Uint8List bytes) {
    if (bytes.length > 3 && bytes[0] == 0x89 && bytes[1] == 0x50)
      return 'image/png';
    if (bytes.length > 3 && bytes[0] == 0x52 && bytes[1] == 0x49)
      return 'image/webp';
    return 'image/jpeg';
  }

  /// True when the server refused because the store is suspended.
  static bool isSuspendedError(Object error) {
    if (error is! DioException) return false;
    final data = error.response?.data;
    return error.response?.statusCode == 403 &&
        data is Map &&
        (data['code'] == 'STORE_SUSPENDED' ||
            data['code'] == 'STORE_CANCELLED');
  }
}

/// The invoice for one confirmed subscription payment.
class Invoice {
  const Invoice(this.raw);
  final Map<String, dynamic> raw;

  Map<String, dynamic> get _issuer => _map(raw['issuer']);
  Map<String, dynamic> get _customer => _map(raw['customer']);

  String get number => _str(raw['invoiceNumber']);
  String get issuedOn => prettyDate(raw['issuedAt']);
  String get issuerName => _str(_issuer['name'], 'Sarisari Pro');
  String get issuerTin => _str(_issuer['tin'], 'not set');
  String get issuerAddress => _str(_issuer['address']);
  String get issuerTaxType => _str(_issuer['taxTypeLabel']);
  String get storeName => _str(_customer['name']);
  String get storeTin => _str(_customer['tin'], 'not provided');
  String get storeAddress => _str(_customer['address']);
  String get purpose => _str(raw['purposeText']);
  List<({String description, double amount})> get lines =>
      (raw['lines'] as List? ?? const [])
          .map((l) => (
                description: _str(_map(l)['description']),
                amount: _num(_map(l)['amount'])
              ))
          .toList();
  double get vatableSales => _num(raw['vatableSales']);
  double get nonVatSales => _num(raw['nonVatSales']);
  double get vatRate => _num(raw['vatRate']);
  double get vat => _num(raw['vatAmount']);
  double get total => _num(raw['totalAmount']);
  String get method => _str(raw['method']);
  String get reference => _str(raw['reference']);
  List<String> get notes =>
      (raw['notes'] as List? ?? const []).map((n) => '$n').toList();

  /// The invoice as plain text, for copying into a message or notes.
  String get asText {
    final b = StringBuffer()
      ..writeln(
          '$issuerName${issuerTaxType.isEmpty ? '' : ' ($issuerTaxType)'}')
      ..writeln('TIN $issuerTin')
      ..writeln('Invoice $number · $issuedOn')
      ..writeln('Billed to $storeName · TIN $storeTin')
      ..writeln('For: $purpose');
    for (final l in lines) {
      b.writeln('${l.description}: ${peso(l.amount)}');
    }
    if (vat > 0) {
      b
        ..writeln('VATable sales: ${peso(vatableSales)}')
        ..writeln('VAT (${vatRate.toStringAsFixed(0)}%): ${peso(vat)}');
    }
    b.writeln('Total paid: ${peso(total)}');
    for (final n in notes) {
      b.writeln(n);
    }
    return b.toString().trim();
  }
}
