import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';

import '../../../core/app_export.dart';

/// One card that splits sales by payment method.
class PaymentMethodCardsWidget extends StatelessWidget {
  final Map<String, double> paymentAmounts;

  const PaymentMethodCardsWidget({
    super.key,
    required this.paymentAmounts,
  });

  static const _methods = [
    ('cash', 'Cash', Color(0xFF16A34A)),
    ('gcash', 'GCash', Color(0xFF2563EB)),
    ('credit', 'Credit', Color(0xFF9333EA)),
  ];

  @override
  Widget build(BuildContext context) {
    final total = _methods.fold<double>(
        0, (sum, m) => sum + (paymentAmounts[m.$1] ?? 0));

    return Container(
      margin: EdgeInsets.fromLTRB(4.w, 0, 4.w, 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Payments',
            style: GoogleFonts.inter(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: AppTheme.textPrimaryLight,
            ),
          ),
          const SizedBox(height: 10),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: SizedBox(
              height: 6,
              child: total <= 0
                  ? Container(color: const Color(0xFFF1F5F9))
                  : Row(
                      children: [
                        for (final m in _methods)
                          if ((paymentAmounts[m.$1] ?? 0) > 0)
                            Expanded(
                              flex: ((paymentAmounts[m.$1]! / total) * 1000)
                                  .round()
                                  .clamp(1, 1000),
                              child: Container(color: m.$3),
                            ),
                      ],
                    ),
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              for (final m in _methods)
                Expanded(child: _method(m.$2, paymentAmounts[m.$1] ?? 0, m.$3)),
            ],
          ),
        ],
      ),
    );
  }

  Widget _method(String label, double amount, Color color) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(color: color, shape: BoxShape.circle),
            ),
            const SizedBox(width: 6),
            Text(
              label,
              style: GoogleFonts.inter(
                fontSize: 11.5,
                color: AppTheme.textSecondaryLight,
              ),
            ),
          ],
        ),
        const SizedBox(height: 3),
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: Text(
            '₱${amount.toStringAsFixed(2)}',
            style: GoogleFonts.inter(
              fontSize: 14,
              fontWeight: FontWeight.w700,
              color: AppTheme.textPrimaryLight,
            ),
          ),
        ),
      ],
    );
  }
}
