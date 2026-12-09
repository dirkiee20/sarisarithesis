import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sizer/sizer.dart';

import '../../core/billing_service.dart';
import '../../core/owner_data_service.dart';
import '../../theme/owner_theme.dart';

const _planPrices = {'pro': 299.0, 'enterprise': 999.0};
const _methodLabels = {
  'gcash': 'GCash',
  'maya': 'Maya',
  'bank transfer': 'Bank transfer',
  'cash': 'Cash',
};

/// Shows where to pay, then lets the owner send the reference number.
/// Pops `true` once sent.
class PayScreen extends StatefulWidget {
  const PayScreen({super.key, required this.info, required this.tier});

  final BillingInfo info;
  final String tier;

  @override
  State<PayScreen> createState() => _PayScreenState();
}

class _PayScreenState extends State<PayScreen> {
  final _formKey = GlobalKey<FormState>();
  final _reference = TextEditingController();
  late final TextEditingController _amount;
  late String _tier = widget.tier;
  int _months = 1;
  String _method = 'gcash';
  bool _saving = false;
  String? _error;

  double get _expected => (_planPrices[_tier] ?? 0) * _months;

  @override
  void initState() {
    super.initState();
    _amount = TextEditingController(text: _expected.toStringAsFixed(2));
  }

  @override
  void dispose() {
    _reference.dispose();
    _amount.dispose();
    super.dispose();
  }

  void _updateAmount() => _amount.text = _expected.toStringAsFixed(2);

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await const BillingService().submitPayment(
        tier: _tier,
        months: _months,
        amount: double.parse(_amount.text.replaceAll(',', '')),
        method: _method,
        reference: _reference.text.trim(),
        paidOn: DateTime.now(),
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Payment sent. We will confirm it soon.')),
      );
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = OwnerDataService.errorMessage(e, fallback: 'Unable to send the payment.'));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final how = widget.info.howToPay;
    final changing = _tier != widget.info.tier;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: Text(changing ? 'Pay for ${_tier == 'pro' ? 'Pro' : 'Enterprise'}' : 'Pay subscription'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 4.h),
          children: [
            const _Step(number: '1', title: 'Send your payment'),
            SizedBox(height: 1.h),
            _Card(children: [
              if (how.gcashNumber.isNotEmpty)
                _PayTo(
                  icon: Icons.account_balance_wallet_outlined,
                  title: 'GCash',
                  lines: [how.gcashName, how.gcashNumber],
                  copy: how.gcashNumber,
                ),
              if (how.bankAccountNumber.isNotEmpty)
                _PayTo(
                  icon: Icons.account_balance_outlined,
                  title: how.bankName.isEmpty ? 'Bank' : how.bankName,
                  lines: [how.bankAccountName, how.bankAccountNumber],
                  copy: how.bankAccountNumber,
                ),
              if (how.gcashNumber.isEmpty && how.bankAccountNumber.isEmpty)
                Text('Payment details have not been set up yet. Contact support.',
                    style: GoogleFonts.inter(color: OwnerTheme.textSecondary)),
              const SizedBox(height: 8),
              Text(how.instructions, style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary, height: 1.4)),
            ]),
            SizedBox(height: 2.5.h),
            const _Step(number: '2', title: 'Tell us about the payment'),
            SizedBox(height: 1.h),
            _Card(children: [
              const _Label('Plan'),
              const SizedBox(height: 8),
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'pro', label: Text('Pro · ₱299')),
                  ButtonSegment(value: 'enterprise', label: Text('Enterprise · ₱999')),
                ],
                selected: {_tier},
                onSelectionChanged: (v) => setState(() {
                  _tier = v.first;
                  _updateAmount();
                }),
              ),
              const SizedBox(height: 16),
              const _Label('Months'),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                children: [1, 3, 6, 12]
                    .map((m) => ChoiceChip(
                          label: Text('$m month${m == 1 ? '' : 's'}'),
                          selected: _months == m,
                          onSelected: (_) => setState(() {
                            _months = m;
                            _updateAmount();
                          }),
                        ))
                    .toList(),
              ),
              const SizedBox(height: 16),
              const _Label('Paid with'),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: how.methods
                    .map((m) => ChoiceChip(
                          label: Text(_methodLabels[m] ?? m),
                          selected: _method == m,
                          onSelected: (_) => setState(() => _method = m),
                        ))
                    .toList(),
              ),
              const SizedBox(height: 16),
              const _Label('Amount paid'),
              const SizedBox(height: 8),
              TextFormField(
                controller: _amount,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(prefixText: '₱ '),
                validator: (v) {
                  final value = double.tryParse((v ?? '').replaceAll(',', ''));
                  return value == null || value <= 0 ? 'Enter the amount you paid' : null;
                },
              ),
              const SizedBox(height: 16),
              const _Label('Reference number'),
              const SizedBox(height: 8),
              TextFormField(
                controller: _reference,
                textCapitalization: TextCapitalization.characters,
                decoration: InputDecoration(
                  hintText: 'From your GCash or bank receipt',
                  hintStyle: GoogleFonts.inter(color: OwnerTheme.textMuted, fontSize: 14),
                  prefixIcon: const Icon(Icons.tag_rounded, size: 20),
                ),
                validator: (v) => (v ?? '').trim().length < 4 ? 'Enter the reference number' : null,
              ),
            ]),
            if (_error != null) ...[
              SizedBox(height: 2.h),
              Text(_error!, style: GoogleFonts.inter(color: OwnerTheme.error, fontWeight: FontWeight.w600)),
            ],
            SizedBox(height: 3.h),
            SizedBox(
              height: 52,
              child: ElevatedButton(
                onPressed: _saving ? null : _submit,
                child: Text(_saving ? 'Sending...' : 'Send payment for confirmation',
                    style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w800)),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _PayTo extends StatelessWidget {
  const _PayTo({required this.icon, required this.title, required this.lines, required this.copy});
  final IconData icon;
  final String title;
  final List<String> lines;
  final String copy;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Row(
          children: [
            Icon(icon, color: OwnerTheme.primary),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: GoogleFonts.inter(fontWeight: FontWeight.w800)),
                  ...lines.where((l) => l.isNotEmpty).map(
                      (l) => Text(l, style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary))),
                ],
              ),
            ),
            IconButton(
              tooltip: 'Copy',
              icon: const Icon(Icons.copy_rounded, size: 18),
              onPressed: () {
                Clipboard.setData(ClipboardData(text: copy));
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Copied')));
              },
            ),
          ],
        ),
      );
}

class _Step extends StatelessWidget {
  const _Step({required this.number, required this.title});
  final String number;
  final String title;

  @override
  Widget build(BuildContext context) => Row(children: [
        CircleAvatar(
          radius: 12,
          backgroundColor: OwnerTheme.primary,
          child: Text(number, style: GoogleFonts.inter(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w800)),
        ),
        const SizedBox(width: 8),
        Text(title, style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w800)),
      ]);
}

class _Card extends StatelessWidget {
  const _Card({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: children),
      );
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Text(text,
      style: GoogleFonts.inter(color: OwnerTheme.textSecondary, fontSize: 12, fontWeight: FontWeight.w700));
}
