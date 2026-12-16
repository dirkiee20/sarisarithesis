import 'package:flutter/material.dart';
import '../../core/api_client.dart';

class ProductTax extends StatefulWidget {
  const ProductTax(
      {super.key, required this.price, required this.mode, this.onChanged});
  final double price;
  final String mode;
  final ValueChanged<String>? onChanged;
  @override
  State<ProductTax> createState() => _TaxState();
}

class _TaxState extends State<ProductTax> {
  late final settings = apiClient.get('/users/pos-settings');
  @override
  Widget build(BuildContext context) => FutureBuilder(
      future: settings,
      builder: (context, snapshot) {
        final data = snapshot.data?.data;
        final vat = data?['taxType'] == 'vat';
        final rate = (data?['vatRate'] as num?)?.toDouble() ?? 0;
        final included = vat && widget.mode == 'standard'
            ? (widget.price * rate / (100 + rate) * 100).round() / 100
            : 0.0;
        const modes = {
          'standard': 'Store tax settings',
          'exempt': 'VAT exempt',
          'zero': 'Zero-rated VAT'
        };
        return Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (widget.onChanged != null)
                DropdownButtonFormField<String>(
                    value: widget.mode,
                    decoration: const InputDecoration(
                        labelText: 'Product tax · all branches'),
                    items: [
                      for (final e in modes.entries)
                        DropdownMenuItem(value: e.key, child: Text(e.value))
                    ],
                    onChanged: (v) => widget.onChanged!(v!))
              else
                Text(modes[widget.mode]!,
                    style: const TextStyle(fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(snapshot.hasError
                  ? 'Tax profile unavailable'
                  : data == null
                      ? 'Checking tax profile…'
                      : vat
                          ? 'Net ₱${(widget.price - included).toStringAsFixed(2)} · Included VAT ₱${included.toStringAsFixed(2)}${widget.mode == "standard" ? " ($rate%)" : ""}'
                          : 'No VAT added. Business tax is estimated under Account → Tax.'),
            ]));
      });
}
