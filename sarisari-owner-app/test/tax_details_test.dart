// Tax details: reading the server's tax profile and picking a tax type.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sarisari_owner/core/tax_service.dart';
import 'package:sarisari_owner/widgets/tax_type_picker.dart';

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  test('a profile with missing BIR details reads as incomplete', () {
    final tax = TaxProfile.fromJson({
      'taxType': 'vat',
      'taxTypeLabel': 'VAT-registered (12%)',
      'tin': '123-456-789-000',
      'rdoCode': '',
      'complete': false,
      'missing': ['RDO code', 'BIR Certificate of Registration number'],
    })!;
    expect(tax.taxType, 'vat');
    expect(tax.tin, '123-456-789-000');
    expect(tax.rdoCode, isNull, reason: 'empty text means not filled in');
    expect(tax.complete, isFalse);
    expect(tax.missing, hasLength(2));
  });

  test('no tax block (older server) gives no reminder', () {
    expect(TaxProfile.fromJson(null), isNull);
  });

  test('sign-up offers the same three tax types as the server', () {
    expect(TaxTypeOption.defaults.map((t) => t.key),
        ['non_vat', 'eight_percent', 'vat']);
  });

  testWidgets('tapping a tax type selects it', (tester) async {
    var selected = 'non_vat';
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: StatefulBuilder(
          builder: (context, setState) => SingleChildScrollView(
            child: TaxTypePicker(
              options: TaxTypeOption.defaults,
              selected: selected,
              onChanged: (key) => setState(() => selected = key),
            ),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('VAT-registered (12%)'));
    await tester.pump();
    expect(selected, 'vat');
    expect(find.text('BIR Form 2550Q (quarterly)'), findsOneWidget);
  });
}
