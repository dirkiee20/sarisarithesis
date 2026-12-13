import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/money_format.dart';
import '../../core/responsive.dart';
import '../../services/customer_service.dart';
import '../../theme/app_theme.dart';
import 'customer_detail_screen.dart';

/// Every customer: utang accounts and the names typed at checkout. Search by
/// name or phone number; tap one for their purchases and "Buy again".
class CustomersScreen extends StatefulWidget {
  const CustomersScreen({super.key, this.initialQuery = ''});

  final String initialQuery;

  @override
  State<CustomersScreen> createState() => _CustomersScreenState();
}

class _CustomersScreenState extends State<CustomersScreen> {
  late final _search = TextEditingController(text: widget.initialQuery);
  List<CustomerSummary> _all = const [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final list = await CustomerService().customers();
    if (!mounted) return;
    setState(() {
      _all = list;
      _loading = false;
    });
  }

  Future<void> _open(CustomerSummary customer) async {
    await openCustomer(context, customer);
    if (mounted) _load();
  }

  @override
  Widget build(BuildContext context) {
    final shown = filterCustomers(_all, _search.text);
    final query = _search.text.trim();
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(title: const Text('Customers')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            TextField(
              key: const Key('customer-search'),
              controller: _search,
              onChanged: (_) => setState(() {}),
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(
                hintText: 'Search name or phone number',
                prefixIcon: const Icon(Icons.search_rounded),
                suffixIcon: query.isEmpty
                    ? null
                    : IconButton(
                        tooltip: 'Clear',
                        icon: const Icon(Icons.close_rounded),
                        onPressed: () => setState(_search.clear),
                      ),
                isDense: true,
                filled: true,
                fillColor: Colors.white,
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
              ),
            ),
            const SizedBox(height: 10),
            if (_loading)
              const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
            else if (_all.isEmpty)
              _Empty(
                text: 'No customers yet. Type a name at checkout, or sell on utang, '
                    'and the customer shows here.',
              )
            else if (shown.isEmpty)
              _Empty(text: 'No customer matches "$query".')
            else ...[
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
                child: Text(
                  '${shown.length} customer${shown.length == 1 ? '' : 's'}',
                  style: GoogleFonts.inter(fontSize: 13, color: AppTheme.textSecondaryLight),
                ),
              ),
              ...shown.map((c) => _CustomerTile(customer: c, onTap: () => _open(c))),
            ],
          ],
        ),
      ),
    );
  }
}

/// Opens [customer]'s page, framed like the other pages on a wide screen.
Future<void> openCustomer(BuildContext context, CustomerSummary customer) {
  return Navigator.of(context).push(MaterialPageRoute<void>(
    builder: (_) => PageFrame(maxWidth: 860, child: CustomerDetailScreen(customer: customer)),
  ));
}

class _Empty extends StatelessWidget {
  const _Empty({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(32),
      child: Text(
        text,
        textAlign: TextAlign.center,
        style: GoogleFonts.inter(color: AppTheme.textSecondaryLight),
      ),
    );
  }
}

String customerInitials(String name) {
  final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return '?';
  final first = parts.first[0];
  final last = parts.length > 1 ? parts.last[0] : '';
  return (first + last).toUpperCase();
}

class _CustomerTile extends StatelessWidget {
  const _CustomerTile({required this.customer, required this.onTap});

  final CustomerSummary customer;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = customer;
    final visits = c.visits == 0
        ? 'No purchases on this phone yet'
        : '${c.visits} purchase${c.visits == 1 ? '' : 's'}'
            '${c.lastVisit == null ? '' : ' · last ${formatDay(c.lastVisit!)}'}';
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        onTap: onTap,
        leading: CircleAvatar(
          backgroundColor: AppTheme.primaryLight.withValues(alpha: 0.12),
          foregroundColor: AppTheme.primaryLight,
          child: Text(customerInitials(c.name), style: GoogleFonts.inter(fontWeight: FontWeight.w700)),
        ),
        title: Text(c.name, style: GoogleFonts.inter(fontWeight: FontWeight.w600)),
        subtitle: Text(
          '${c.contact ?? 'No phone number'}\n$visits',
          style: GoogleFonts.inter(fontSize: 12, color: AppTheme.textSecondaryLight),
        ),
        isThreeLine: true,
        trailing: c.owes
            ? Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text('Utang', style: GoogleFonts.inter(fontSize: 11, color: AppTheme.textSecondaryLight)),
                  Text(formatPeso(c.balance),
                      style: GoogleFonts.inter(
                          fontSize: 13, fontWeight: FontWeight.w700, color: const Color(0xFFDC2626))),
                ],
              )
            : const Icon(Icons.chevron_right_rounded),
      ),
    );
  }
}
