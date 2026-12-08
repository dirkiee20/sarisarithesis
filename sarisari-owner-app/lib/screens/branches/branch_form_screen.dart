import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sizer/sizer.dart';

import '../../core/branch_scope.dart';
import '../../core/owner_data_service.dart';
import '../../theme/owner_theme.dart';

/// Add a branch, or edit/close an existing one. Pops `true` when saved.
class BranchFormScreen extends StatefulWidget {
  const BranchFormScreen({super.key, this.branch});

  final OwnerBranch? branch;

  @override
  State<BranchFormScreen> createState() => _BranchFormScreenState();
}

class _BranchFormScreenState extends State<BranchFormScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _name =
      TextEditingController(text: widget.branch?.name ?? '');
  late final TextEditingController _address =
      TextEditingController(text: widget.branch?.address ?? '');
  late final TextEditingController _phone =
      TextEditingController(text: widget.branch?.phone ?? '');
  late bool _open = widget.branch?.isActive ?? true;
  bool _saving = false;
  String? _error;

  bool get _editing => widget.branch != null;

  @override
  void dispose() {
    _name.dispose();
    _address.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    const service = OwnerDataService();
    try {
      if (_editing) {
        await service.updateBranch(
          widget.branch!.id,
          name: _name.text.trim(),
          address: _address.text.trim(),
          phone: _phone.text.trim(),
          isActive: _open == widget.branch!.isActive ? null : _open,
        );
      } else {
        await service.createBranch(
          name: _name.text.trim(),
          address: _address.text.trim(),
          phone: _phone.text.trim(),
        );
      }
      if (!mounted) return;
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = OwnerDataService.errorMessage(e, fallback: 'Unable to save the branch.'));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final branch = widget.branch;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: Text(_editing ? 'Edit Branch' : 'Add Branch'),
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
          padding: EdgeInsets.symmetric(horizontal: 4.w, vertical: 2.h),
          children: [
            if (!_editing)
              Container(
                padding: const EdgeInsets.all(14),
                margin: EdgeInsets.only(bottom: 2.h),
                decoration: BoxDecoration(
                  color: OwnerTheme.primary.withValues(alpha: 0.06),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: OwnerTheme.primary.withValues(alpha: 0.2)),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(Icons.info_outline_rounded, color: OwnerTheme.primary),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Each branch has its own staff, sales and stock. After adding it, add staff to the branch; '
                        'their cashier app will record sales for this branch.',
                        style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textPrimary, height: 1.4),
                      ),
                    ),
                  ],
                ),
              ),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: OwnerTheme.border),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const _Label('Branch name'),
                  const SizedBox(height: 8),
                  TextFormField(
                    controller: _name,
                    textCapitalization: TextCapitalization.words,
                    textInputAction: TextInputAction.next,
                    decoration: InputDecoration(
                      hintStyle: GoogleFonts.inter(color: OwnerTheme.textMuted, fontSize: 14),
                      hintText: 'Example: Poblacion',
                      prefixIcon: const Icon(Icons.storefront_outlined, size: 20),
                    ),
                    validator: (v) => v == null || v.trim().isEmpty ? 'Branch name is required' : null,
                  ),
                  const SizedBox(height: 16),
                  const _Label('Address (optional)'),
                  const SizedBox(height: 8),
                  TextFormField(
                    controller: _address,
                    textCapitalization: TextCapitalization.sentences,
                    textInputAction: TextInputAction.next,
                    decoration: InputDecoration(
                      hintStyle: GoogleFonts.inter(color: OwnerTheme.textMuted, fontSize: 14),
                      hintText: 'Street, barangay, town',
                      prefixIcon: const Icon(Icons.place_outlined, size: 20),
                    ),
                  ),
                  const SizedBox(height: 16),
                  const _Label('Phone (optional)'),
                  const SizedBox(height: 8),
                  TextFormField(
                    controller: _phone,
                    keyboardType: TextInputType.phone,
                    decoration: InputDecoration(
                      hintStyle: GoogleFonts.inter(color: OwnerTheme.textMuted, fontSize: 14),
                      hintText: '0917 000 0000',
                      prefixIcon: const Icon(Icons.phone_outlined, size: 20),
                    ),
                  ),
                ],
              ),
            ),
            if (_editing && branch != null && !branch.isMain) ...[
              SizedBox(height: 2.h),
              Container(
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: OwnerTheme.border),
                ),
                child: SwitchListTile(
                  value: _open,
                  onChanged: (v) => setState(() => _open = v),
                  title: Text('Branch is open',
                      style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w700)),
                  subtitle: Text(
                    _open
                        ? 'Turn off to close the branch. Its sales history is kept.'
                        : 'Closed. Move its staff first; closed branches keep their history.',
                    style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
                  ),
                ),
              ),
            ],
            if (_editing && branch != null && branch.isMain) ...[
              SizedBox(height: 1.5.h),
              Text('This is your main branch. It cannot be closed.',
                  style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
            ],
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
                    style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.error, fontWeight: FontWeight.w600)),
              ),
            ],
            SizedBox(height: 3.h),
            SizedBox(
              height: 52,
              child: ElevatedButton(
                onPressed: _saving ? null : _save,
                child: Text(
                  _saving ? 'Saving...' : (_editing ? 'Save changes' : 'Add branch'),
                  style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w800),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Text(text,
      style: GoogleFonts.inter(
          color: OwnerTheme.textSecondary, fontSize: 12, fontWeight: FontWeight.w700, letterSpacing: 0.2));
}
