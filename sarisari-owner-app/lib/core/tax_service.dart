import 'api_client.dart';

String? _text(dynamic v) {
  final s = v == null ? '' : '$v'.trim();
  return s.isEmpty ? null : s;
}

/// One way a store can be taxed by the BIR. Mirrors TAX_TYPES in the
/// backend's src/config/policies.js; the server's copy wins when loaded.
class TaxTypeOption {
  const TaxTypeOption({
    required this.key,
    required this.label,
    required this.form,
    required this.description,
  });

  final String key;
  final String label;
  final String form;
  final String description;

  static TaxTypeOption fromMap(String key, Map raw) => TaxTypeOption(
        key: key,
        label: _text(raw['label']) ?? key,
        form: _text(raw['form']) ?? '',
        description: _text(raw['description']) ?? '',
      );

  /// Used in sign-up (before there is a session) and when offline.
  static const List<TaxTypeOption> defaults = [
    TaxTypeOption(
      key: 'non_vat',
      label: 'Non-VAT (3% percentage tax)',
      form: 'BIR Form 2551Q (quarterly)',
      description:
          'For stores with yearly gross sales of ₱3,000,000 or less that are not VAT-registered. Percentage tax is computed on gross sales.',
    ),
    TaxTypeOption(
      key: 'eight_percent',
      label: '8% income tax option',
      form: 'BIR Form 1701Q (quarterly) / 1701A (annual)',
      description:
          'Optional for self-employed individuals with gross sales of ₱3,000,000 or less. 8% of gross sales above ₱250,000 for the year, in place of both graduated income tax and percentage tax.',
    ),
    TaxTypeOption(
      key: 'vat',
      label: 'VAT-registered (12%)',
      form: 'BIR Form 2550Q (quarterly)',
      description:
          'Required once yearly gross sales go above ₱3,000,000. Output VAT is 12/112 of VAT-inclusive sales.',
    ),
  ];
}

/// The store's tax type and BIR details, as the server reports them.
class TaxProfile {
  const TaxProfile({
    this.taxType = 'non_vat',
    this.taxTypeLabel = '',
    this.form = '',
    this.tin,
    this.rdoCode,
    this.birCorNumber,
    this.businessPermitNumber,
    this.complete = false,
    this.missing = const [],
  });

  final String taxType;
  final String taxTypeLabel;
  final String form;
  final String? tin;
  final String? rdoCode;
  final String? birCorNumber;
  final String? businessPermitNumber;

  /// True once every BIR detail is filled in.
  final bool complete;

  /// What is still left to fill in, in plain words.
  final List<String> missing;

  static TaxProfile? fromJson(dynamic raw) {
    if (raw is! Map) return null;
    return TaxProfile(
      taxType: _text(raw['taxType']) ?? 'non_vat',
      taxTypeLabel: _text(raw['taxTypeLabel']) ?? '',
      form: _text(raw['form']) ?? '',
      tin: _text(raw['tin']),
      rdoCode: _text(raw['rdoCode']),
      birCorNumber: _text(raw['birCorNumber']),
      businessPermitNumber: _text(raw['businessPermitNumber']),
      complete: raw['complete'] == true,
      missing: (raw['missing'] as List? ?? const []).map((e) => '$e').toList(),
    );
  }
}

class TaxSettings {
  const TaxSettings({required this.profile, required this.types});
  final TaxProfile profile;
  final List<TaxTypeOption> types;
}

class TaxService {
  const TaxService();

  Future<TaxSettings> load() async {
    final res = await apiClient.get('/users/me/tax');
    final data = res.data is Map ? res.data as Map : const {};
    final rawTypes = data['taxTypes'];
    final types = rawTypes is Map && rawTypes.isNotEmpty
        ? rawTypes.entries
            .where((e) => e.value is Map)
            .map((e) => TaxTypeOption.fromMap('${e.key}', e.value as Map))
            .toList()
        : TaxTypeOption.defaults;
    return TaxSettings(
      profile: TaxProfile.fromJson(data['tax']) ?? const TaxProfile(),
      types: types,
    );
  }

  /// Saves the given details. Empty text clears a detail.
  Future<TaxProfile> save({
    required String taxType,
    required String tin,
    required String rdoCode,
    required String birCorNumber,
    required String businessPermitNumber,
  }) async {
    final res = await apiClient.put('/users/me/tax', data: {
      'taxType': taxType,
      'tin': tin.trim(),
      'rdoCode': rdoCode.trim(),
      'birCorNumber': birCorNumber.trim(),
      'businessPermitNumber': businessPermitNumber.trim(),
    });
    final data = res.data is Map ? res.data as Map : const {};
    return TaxProfile.fromJson(data['tax']) ?? const TaxProfile();
  }
}
