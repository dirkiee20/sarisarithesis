import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/app_export.dart';

class PricingCalculatorWidget extends StatefulWidget {
  final TextEditingController costController;
  final TextEditingController priceController;
  final String? Function(String?)? costValidator;
  final String? Function(String?)? priceValidator;

  /// Where a filled-in price came from, shown under the field, e.g. "SRP
  /// printed on the pack". Null shows nothing.
  final String? costNote;
  final String? priceNote;

  const PricingCalculatorWidget({
    super.key,
    required this.costController,
    required this.priceController,
    this.costValidator,
    this.priceValidator,
    this.costNote,
    this.priceNote,
  });

  @override
  State<PricingCalculatorWidget> createState() =>
      _PricingCalculatorWidgetState();
}

class _PricingCalculatorWidgetState extends State<PricingCalculatorWidget> {
  double _profitMargin = 0.0;
  double _profitAmount = 0.0;

  @override
  void initState() {
    super.initState();
    widget.costController.addListener(_calculateProfit);
    widget.priceController.addListener(_calculateProfit);
    _calculateProfit();
  }

  @override
  void dispose() {
    widget.costController.removeListener(_calculateProfit);
    widget.priceController.removeListener(_calculateProfit);
    super.dispose();
  }

  void _calculateProfit() {
    final cost = double.tryParse(widget.costController.text) ?? 0.0;
    final price = double.tryParse(widget.priceController.text) ?? 0.0;

    if (cost > 0 && price > 0) {
      final profit = price - cost;
      final margin = (profit / price) * 100;

      setState(() {
        _profitAmount = profit;
        _profitMargin = margin;
      });
    } else {
      setState(() {
        _profitAmount = 0.0;
        _profitMargin = 0.0;
      });
    }
  }

  Color _getProfitColor() {
    if (_profitMargin <= 0) {
      return AppTheme.lightTheme.colorScheme.error;
    } else if (_profitMargin < 20) {
      return AppTheme.warningLight;
    } else {
      return AppTheme.successLight;
    }
  }

  String _getProfitStatus() {
    if (_profitMargin <= 0) {
      return 'Loss';
    } else if (_profitMargin < 10) {
      return 'Low Profit';
    } else if (_profitMargin < 20) {
      return 'Fair Profit';
    } else if (_profitMargin < 30) {
      return 'Good Profit';
    } else {
      return 'High Profit';
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: AppTheme.formCardPadding,
      decoration: BoxDecoration(
        color: AppTheme.lightTheme.colorScheme.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: AppTheme.lightTheme.colorScheme.outlineVariant,
          width: 1,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Pricing Information',
            style: AppTheme.formSectionTitle,
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Cost Price *',
                      style: AppTheme.formLabel,
                    ),
                    const SizedBox(height: 6),
                    TextFormField(
                      controller: widget.costController,
                      validator: widget.costValidator,
                      keyboardType:
                          const TextInputType.numberWithOptions(decimal: true),
                      inputFormatters: [
                        FilteringTextInputFormatter.allow(
                            RegExp(r'^\d*\.?\d{0,2}')),
                      ],
                      decoration: InputDecoration(
                        hintText: '0.00',
                        prefixText: '₱ ',
                        prefixStyle: AppTheme.lightTheme.textTheme.bodyMedium,
                        helperText: widget.costNote,
                        helperMaxLines: 2,
                        helperStyle: AppTheme.lightTheme.textTheme.bodySmall
                            ?.copyWith(color: AppTheme.lightTheme.colorScheme.primary),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Selling Price *',
                      style: AppTheme.formLabel,
                    ),
                    const SizedBox(height: 6),
                    TextFormField(
                      controller: widget.priceController,
                      validator: widget.priceValidator,
                      keyboardType:
                          const TextInputType.numberWithOptions(decimal: true),
                      inputFormatters: [
                        FilteringTextInputFormatter.allow(
                            RegExp(r'^\d*\.?\d{0,2}')),
                      ],
                      decoration: InputDecoration(
                        hintText: '0.00',
                        prefixText: '₱ ',
                        prefixStyle: AppTheme.lightTheme.textTheme.bodyMedium,
                        helperText: widget.priceNote,
                        helperMaxLines: 2,
                        helperStyle: AppTheme.lightTheme.textTheme.bodySmall
                            ?.copyWith(color: AppTheme.lightTheme.colorScheme.primary),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: _getProfitColor().withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(
                color: _getProfitColor().withValues(alpha: 0.3),
                width: 1,
              ),
            ),
            child: Column(
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Flexible(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Profit Amount',
                            style: AppTheme.lightTheme.textTheme.bodySmall
                                ?.copyWith(
                              color: AppTheme.lightTheme.colorScheme.outline,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            '₱ ${_profitAmount.toStringAsFixed(2)}',
                            style: AppTheme.lightTheme.textTheme.titleMedium
                                ?.copyWith(
                              color: _getProfitColor(),
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text(
                            'Profit Margin',
                            style: AppTheme.lightTheme.textTheme.bodySmall
                                ?.copyWith(
                              color: AppTheme.lightTheme.colorScheme.outline,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            '${_profitMargin.toStringAsFixed(1)}%',
                            style: AppTheme.lightTheme.textTheme.titleMedium
                                ?.copyWith(
                              color: _getProfitColor(),
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 6),
                      decoration: BoxDecoration(
                        color: _getProfitColor(),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          CustomIconWidget(
                            iconName: _profitMargin > 0
                                ? 'trending_up'
                                : 'trending_down',
                            color: Colors.white,
                            size: 16,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            _getProfitStatus(),
                            style: AppTheme.lightTheme.textTheme.bodySmall
                                ?.copyWith(
                              color: Colors.white,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 8),
          Text(
            'Tip: Aim for 20-30% profit margin for healthy business growth',
            style: AppTheme.lightTheme.textTheme.bodySmall?.copyWith(
              color: AppTheme.lightTheme.colorScheme.outline,
              fontStyle: FontStyle.italic,
            ),
          ),
        ],
      ),
    );
  }
}
