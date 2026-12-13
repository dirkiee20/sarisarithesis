import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:sizer/sizer.dart';

import '../../core/owner_data_service.dart';
import '../../core/tax_service.dart';
import '../../routes/app_routes.dart';
import '../../theme/owner_theme.dart';

final _peso = NumberFormat.currency(locale: 'en_PH', symbol: '₱', decimalDigits: 2);
final _day = DateFormat('MMM d, yyyy');

String _niceDate(String key) {
  final d = DateTime.tryParse(key);
  return d == null ? key : _day.format(d);
}

/// The store's estimated tax for a period, from the sales the cashiers have
/// synced. Same figures the SariSari Pro team sees for this store.
class TaxEstimateScreen extends StatefulWidget {
  const TaxEstimateScreen({super.key});

  @override
  State<TaxEstimateScreen> createState() => _TaxEstimateScreenState();
}

class _TaxEstimateScreenState extends State<TaxEstimateScreen> {
  late final List<TaxPeriod> _periods = TaxPeriod.presets(DateTime.now());
  late TaxPeriod _period = _periods.first;
  TaxEstimate? _estimate;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final estimate = await const TaxEstimateService().load(_period);
      if (!mounted) return;
      setState(() {
        _estimate = estimate;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = OwnerDataService.errorMessage(e, fallback: 'Unable to load your tax estimate.');
        _loading = false;
      });
    }
  }

  void _pick(TaxPeriod period) {
    if (period.key == _period.key) return;
    setState(() => _period = period);
    _load();
  }

  Future<void> _openTaxDetails() async {
    await Navigator.pushNamed(context, AppRoutes.tax);
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Estimated tax'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: EdgeInsets.symmetric(horizontal: 4.w, vertical: 2.h),
          children: [
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final p in _periods)
                  ChoiceChip(
                    key: ValueKey('tax-period-${p.key}'),
                    label: Text(p.label),
                    selected: p.key == _period.key,
                    onSelected: (_) => _pick(p),
                    labelStyle: GoogleFonts.inter(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: p.key == _period.key ? Colors.white : OwnerTheme.textPrimary,
                    ),
                    selectedColor: OwnerTheme.primary,
                    backgroundColor: Colors.white,
                    side: const BorderSide(color: OwnerTheme.border),
                    showCheckmark: false,
                  ),
              ],
            ),
            SizedBox(height: 2.h),
            if (_loading && _estimate == null)
              const Padding(
                padding: EdgeInsets.only(top: 60),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_error != null)
              _ErrorPanel(message: _error!, onRetry: _load)
            else if (_estimate != null)
              ..._body(_estimate!),
          ],
        ),
      ),
    );
  }

  List<Widget> _body(TaxEstimate e) => [
        _TotalCard(estimate: e, loading: _loading),
        SizedBox(height: 1.5.h),
        Row(children: [
          Expanded(child: _Stat(label: 'Gross sales', value: _peso.format(e.grossSales))),
          const SizedBox(width: 10),
          Expanded(child: _Stat(label: 'Taxable base', value: _peso.format(e.taxableBase))),
        ]),
        SizedBox(height: 1.5.h),
        Container(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: OwnerTheme.border),
          ),
          child: Column(children: [
            _InfoRow('Period', '${_niceDate(e.startDate)} to ${_niceDate(e.endDate)}'),
            _InfoRow('Tax type', e.taxTypeLabel),
            _InfoRow('BIR form', e.form),
            _InfoRow('How it is computed', e.basis),
            _InfoRow('Sales this year so far', _peso.format(e.yearToDateSales), last: true),
          ]),
        ),
        for (final w in e.warnings) ...[
          SizedBox(height: 1.5.h),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: OwnerTheme.warning.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: OwnerTheme.warning.withValues(alpha: 0.4)),
            ),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Icon(Icons.warning_amber_rounded, color: OwnerTheme.warning, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(w,
                    style: GoogleFonts.inter(
                        fontSize: 12.5, color: OwnerTheme.textPrimary, height: 1.4)),
              ),
            ]),
          ),
        ],
        SizedBox(height: 1.5.h),
        Text(
          'This is an estimate from the sales your cashiers have synced. It leaves out input VAT, '
          'deductions and sales not yet synced, so check with your accountant before you file.',
          style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary, height: 1.45),
        ),
        SizedBox(height: 1.h),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: _openTaxDetails,
            icon: const Icon(Icons.account_balance_outlined, size: 18),
            label: const Text('Wrong tax type? Change it in Tax details'),
          ),
        ),
        SizedBox(height: 2.h),
      ];
}

class _TotalCard extends StatelessWidget {
  const _TotalCard({required this.estimate, required this.loading});
  final TaxEstimate estimate;
  final bool loading;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          gradient: OwnerTheme.headerGradient,
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Expanded(
                child: Text('Estimated tax',
                    style: GoogleFonts.inter(
                        color: Colors.white.withValues(alpha: 0.7), fontSize: 13)),
              ),
              if (loading)
                const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)),
            ]),
            const SizedBox(height: 4),
            Text(_peso.format(estimate.estimatedTax),
                key: const ValueKey('estimated-tax'),
                style: GoogleFonts.inter(
                    color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            Text(
              '${estimate.taxTypeLabel}${estimate.form.isNotEmpty ? ' · ${estimate.form}' : ''}',
              style: GoogleFonts.inter(
                  color: Colors.white.withValues(alpha: 0.75), fontSize: 12.5, height: 1.4),
            ),
          ],
        ),
      );
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label,
                style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
            const SizedBox(height: 4),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(value,
                  style: GoogleFonts.inter(
                      fontSize: 17, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
            ),
          ],
        ),
      );
}

class _InfoRow extends StatelessWidget {
  const _InfoRow(this.label, this.value, {this.last = false});
  final String label;
  final String value;
  final bool last;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        decoration: BoxDecoration(
          border: last ? null : const Border(bottom: BorderSide(color: OwnerTheme.border)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 120,
              child: Text(label,
                  style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary)),
            ),
            Expanded(
              child: Text(value.isEmpty ? '—' : value,
                  textAlign: TextAlign.right,
                  style: GoogleFonts.inter(
                      fontSize: 13, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
            ),
          ],
        ),
      );
}

class _ErrorPanel extends StatelessWidget {
  const _ErrorPanel({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 40),
        child: Column(children: [
          const Icon(Icons.cloud_off_rounded, size: 40, color: OwnerTheme.textMuted),
          const SizedBox(height: 12),
          Text(message,
              textAlign: TextAlign.center,
              style: GoogleFonts.inter(fontSize: 14, color: OwnerTheme.textSecondary)),
          const SizedBox(height: 12),
          OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
        ]),
      );
}
