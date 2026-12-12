import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sizer/sizer.dart';

import '../../core/owner_data_service.dart';
import '../../core/tax_service.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/tax_type_picker.dart';

/// The store's tax type and BIR details (TIN, RDO code, Certificate of
/// Registration and business permit). Admins can see and correct these too.
class TaxSettingsScreen extends StatefulWidget {
  const TaxSettingsScreen({super.key});

  @override
  State<TaxSettingsScreen> createState() => _TaxSettingsScreenState();
}

class _TaxSettingsScreenState extends State<TaxSettingsScreen> {
  final _formKey = GlobalKey<FormState>();
  final _tin = TextEditingController();
  final _rdo = TextEditingController();
  final _cor = TextEditingController();
  final _permit = TextEditingController();

  List<TaxTypeOption> _types = TaxTypeOption.defaults;
  TaxProfile? _profile;
  String _taxType = 'non_vat';
  bool _loading = true;
  bool _saving = false;
  String? _loadError;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _tin.dispose();
    _rdo.dispose();
    _cor.dispose();
    _permit.dispose();
    super.dispose();
  }

  void _show(TaxProfile profile) {
    _profile = profile;
    _taxType = profile.taxType;
    _tin.text = profile.tin ?? '';
    _rdo.text = profile.rdoCode ?? '';
    _cor.text = profile.birCorNumber ?? '';
    _permit.text = profile.businessPermitNumber ?? '';
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final settings = await const TaxService().load();
      if (!mounted) return;
      setState(() {
        _types = settings.types;
        _show(settings.profile);
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loadError = OwnerDataService.errorMessage(e,
            fallback: 'Unable to load your tax details.');
        _loading = false;
      });
    }
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final profile = await const TaxService().save(
        taxType: _taxType,
        tin: _tin.text,
        rdoCode: _rdo.text,
        birCorNumber: _cor.text,
        businessPermitNumber: _permit.text,
      );
      if (!mounted) return;
      setState(() => _show(profile));
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(profile.complete
              ? 'Tax details saved.'
              : 'Saved. You can add the rest any time.'),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = OwnerDataService.errorMessage(e,
          fallback: 'Unable to save your tax details.'));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  /// Philippine TIN: 9 digits plus an optional 3 to 5 digit branch code.
  /// The same rule the server uses. Empty is allowed (fill in later).
  static String? _checkTin(String? value) {
    final digits = (value ?? '').replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) return null;
    if (digits.length < 9 || digits.length > 14) {
      return 'Use 9 digits plus a 3 to 5 digit branch code, like 123-456-789-000';
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Tax details'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _loadError != null
              ? _LoadError(message: _loadError!, onRetry: _load)
              : _buildForm(),
    );
  }

  Widget _buildForm() {
    final profile = _profile;
    return Form(
      key: _formKey,
      child: ListView(
        padding: EdgeInsets.symmetric(horizontal: 4.w, vertical: 2.h),
        children: [
          if (profile != null) _StatusPanel(profile: profile),
          SizedBox(height: 2.h),
          _Card(
            title: 'Tax type',
            subtitle:
                'How the BIR taxes your store. Ask your accountant or check your Certificate of Registration if you are not sure.',
            child: TaxTypePicker(
              options: _types,
              selected: _taxType,
              onChanged: (key) => setState(() => _taxType = key),
            ),
          ),
          SizedBox(height: 2.h),
          _Card(
            title: 'BIR registration',
            subtitle:
                'These are on your BIR Certificate of Registration (Form 2303) and your mayor\'s or business permit.',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const _Label('TIN'),
                const SizedBox(height: 8),
                TextFormField(
                  controller: _tin,
                  keyboardType: TextInputType.number,
                  textInputAction: TextInputAction.next,
                  decoration: _decoration('123-456-789-000', Icons.badge_outlined),
                  validator: _checkTin,
                ),
                const SizedBox(height: 16),
                const _Label('RDO code'),
                const SizedBox(height: 8),
                TextFormField(
                  controller: _rdo,
                  textInputAction: TextInputAction.next,
                  decoration: _decoration('Example: 081', Icons.account_balance_outlined),
                ),
                const SizedBox(height: 16),
                const _Label('Certificate of Registration number (Form 2303)'),
                const SizedBox(height: 8),
                TextFormField(
                  controller: _cor,
                  textInputAction: TextInputAction.next,
                  decoration: _decoration('OCN on your Form 2303', Icons.description_outlined),
                ),
                const SizedBox(height: 16),
                const _Label('Mayor\'s or business permit number'),
                const SizedBox(height: 8),
                TextFormField(
                  controller: _permit,
                  textInputAction: TextInputAction.done,
                  decoration: _decoration('Permit number', Icons.storefront_outlined),
                ),
              ],
            ),
          ),
          SizedBox(height: 1.5.h),
          Text(
            'Our team can see these details and may correct a mistake. Any change shows here.',
            style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary, height: 1.4),
          ),
          if (_error != null) ...[
            SizedBox(height: 2.h),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: OwnerTheme.error.withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: OwnerTheme.error.withValues(alpha: 0.3)),
              ),
              child: Text(_error!,
                  style: GoogleFonts.inter(
                      fontSize: 13, color: OwnerTheme.error, fontWeight: FontWeight.w600)),
            ),
          ],
          SizedBox(height: 3.h),
          SizedBox(
            height: 52,
            child: ElevatedButton(
              onPressed: _saving ? null : _save,
              child: Text(
                _saving ? 'Saving...' : 'Save tax details',
                style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w800),
              ),
            ),
          ),
          SizedBox(height: 3.h),
        ],
      ),
    );
  }

  InputDecoration _decoration(String hint, IconData icon) => InputDecoration(
        hintText: hint,
        hintStyle: GoogleFonts.inter(color: OwnerTheme.textMuted, fontSize: 14),
        prefixIcon: Icon(icon, size: 20),
      );
}

class _StatusPanel extends StatelessWidget {
  const _StatusPanel({required this.profile});
  final TaxProfile profile;

  @override
  Widget build(BuildContext context) {
    final done = profile.complete;
    final color = done ? OwnerTheme.success : OwnerTheme.warning;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(done ? Icons.verified_outlined : Icons.pending_actions_outlined, color: color),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  done ? 'Your BIR details are complete' : 'Some BIR details are missing',
                  style: GoogleFonts.inter(
                      fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary, fontSize: 14),
                ),
                const SizedBox(height: 2),
                Text(
                  done
                      ? 'You file ${profile.form.isNotEmpty ? profile.form : 'your BIR returns'} as ${profile.taxTypeLabel}.'
                      : 'Still to fill in: ${profile.missing.join(', ')}.',
                  style: GoogleFonts.inter(
                      fontSize: 12.5, color: OwnerTheme.textSecondary, height: 1.4),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.title, required this.subtitle, required this.child});
  final String title;
  final String subtitle;
  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title,
                style: GoogleFonts.inter(
                    fontSize: 16, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
            const SizedBox(height: 4),
            Text(subtitle,
                style: GoogleFonts.inter(
                    fontSize: 12.5, color: OwnerTheme.textSecondary, height: 1.4)),
            const SizedBox(height: 14),
            child,
          ],
        ),
      );
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Text(text,
      style: GoogleFonts.inter(
          color: OwnerTheme.textSecondary,
          fontSize: 12,
          fontWeight: FontWeight.w700,
          letterSpacing: 0.2));
}

class _LoadError extends StatelessWidget {
  const _LoadError({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.cloud_off_rounded, size: 40, color: OwnerTheme.textMuted),
              const SizedBox(height: 12),
              Text(message,
                  textAlign: TextAlign.center,
                  style: GoogleFonts.inter(fontSize: 14, color: OwnerTheme.textSecondary)),
              const SizedBox(height: 12),
              OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
            ],
          ),
        ),
      );
}
