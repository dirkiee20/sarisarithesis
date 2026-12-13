import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/money_format.dart';
import '../../services/live/live_sync_service.dart';
import '../../services/utang_service.dart';
import '../../theme/app_theme.dart';
import 'utang_line_tile.dart';

String _peso(num v) => formatPeso(v);
String _when(DateTime t) => formatDayTime(t);

/// Who owes the branch money (utang), shared by all its phones.
class UtangScreen extends StatefulWidget {
  const UtangScreen({super.key});

  @override
  State<UtangScreen> createState() => _UtangScreenState();
}

class _UtangScreenState extends State<UtangScreen> {
  final _service = UtangService();
  final _search = TextEditingController();
  List<Customer> _customers = const [];
  double _total = 0;
  bool _loading = true;
  int _seenRevision = -1;

  @override
  void initState() {
    super.initState();
    LiveSyncService.instance.addListener(_onSync);
    LiveSyncService.instance.kick();
    _load();
  }

  @override
  void dispose() {
    LiveSyncService.instance.removeListener(_onSync);
    _search.dispose();
    super.dispose();
  }

  void _onSync() {
    if (LiveSyncService.instance.revision != _seenRevision) _load();
  }

  Future<void> _load() async {
    _seenRevision = LiveSyncService.instance.revision;
    final customers = await _service.customers(query: _search.text);
    final total = await _service.totalOutstanding();
    if (!mounted) return;
    setState(() {
      _customers = customers;
      _total = total;
      _loading = false;
    });
  }

  Future<void> _add() async {
    final customer = await showAddCustomerSheet(context);
    if (customer != null) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final owing = _customers.where((c) => c.balance > 0.004).length;
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(title: const Text('Utang')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _add,
        icon: const Icon(Icons.person_add_alt_1_rounded),
        label: const Text('New customer'),
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          await LiveSyncService.instance.syncNow();
          await _load();
        },
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
          children: [
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(color: AppTheme.primaryLight, borderRadius: BorderRadius.circular(16)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Total utang in this branch', style: GoogleFonts.inter(color: Colors.white70, fontSize: 13)),
                const SizedBox(height: 4),
                Text(_peso(_total),
                    style: GoogleFonts.inter(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w800)),
                Text('$owing customer${owing == 1 ? '' : 's'} owe the store',
                    style: GoogleFonts.inter(color: Colors.white70, fontSize: 13)),
              ]),
            ),
            const SizedBox(height: 14),
            TextField(
              controller: _search,
              onChanged: (_) => _load(),
              decoration: const InputDecoration(prefixIcon: Icon(Icons.search_rounded), hintText: 'Search name or number'),
            ),
            const SizedBox(height: 12),
            if (_loading)
              const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
            else if (_customers.isEmpty)
              Padding(
                padding: const EdgeInsets.all(32),
                child: Text(
                  _search.text.isEmpty
                      ? 'No customers yet. When someone buys on utang at checkout, they appear here.'
                      : 'No one by that name.',
                  textAlign: TextAlign.center,
                  style: GoogleFonts.inter(color: AppTheme.textSecondaryLight),
                ),
              )
            else
              ..._customers.map((c) => _CustomerTile(
                    customer: c,
                    onTap: () async {
                      await Navigator.of(context)
                          .push(MaterialPageRoute(builder: (_) => CustomerScreen(customerId: c.id)));
                      await _load();
                    },
                  )),
          ],
        ),
      ),
    );
  }
}

class _CustomerTile extends StatelessWidget {
  const _CustomerTile({required this.customer, required this.onTap});
  final Customer customer;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = customer;
    final owes = c.balance > 0.004;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        onTap: onTap,
        leading: CircleAvatar(
          backgroundColor: (owes ? AppTheme.warningLight : AppTheme.successLight).withValues(alpha: 0.15),
          child: Text(c.name.characters.first.toUpperCase(),
              style: GoogleFonts.inter(
                  fontWeight: FontWeight.w800, color: owes ? AppTheme.warningLight : AppTheme.successLight)),
        ),
        title: Text(c.name, style: GoogleFonts.inter(fontWeight: FontWeight.w700)),
        subtitle: Text(
          [
            if (c.contact != null) c.contact!,
            if (c.overLimit) 'over limit',
            if (c.lastActivityAt != null) 'last ${formatDay(c.lastActivityAt!)}',
          ].join(' · '),
          style: GoogleFonts.inter(fontSize: 12, color: c.overLimit ? AppTheme.errorLight : null),
        ),
        trailing: Text(owes ? _peso(c.balance) : 'Paid up',
            style: GoogleFonts.inter(
                fontWeight: FontWeight.w800, color: owes ? AppTheme.textPrimaryLight : AppTheme.successLight)),
      ),
    );
  }
}

/// A customer's balance and history; record a payment here.
class CustomerScreen extends StatefulWidget {
  const CustomerScreen({super.key, required this.customerId});
  final String customerId;

  @override
  State<CustomerScreen> createState() => _CustomerScreenState();
}

class _CustomerScreenState extends State<CustomerScreen> {
  final _service = UtangService();
  Customer? _customer;
  List<CreditEntry> _entries = const [];
  Map<String, List<UtangLine>> _localLines = const {};
  Map<String, List<UtangLine>> _serverLines = const {};

  /// Whether the server's product lines were fetched for the current entries
  /// (null: not yet or still asking; false: the phone is offline).
  bool? _serverOk;
  String _serverAskedFor = '';
  bool _asking = false;

  @override
  void initState() {
    super.initState();
    LiveSyncService.instance.addListener(_load);
    _load();
  }

  @override
  void dispose() {
    LiveSyncService.instance.removeListener(_load);
    super.dispose();
  }

  Future<void> _load() async {
    final customer = await _service.customer(widget.customerId);
    final entries = await _service.entries(widget.customerId);
    final local = await _service.localLines(entries);
    if (!mounted) return;
    setState(() {
      _customer = customer;
      _entries = entries;
      _localLines = local;
    });
    _askServer();
  }

  /// Utang from the branch's other phones (and older utang) has no sale on
  /// this phone, so its products come from the server. Asked once for each
  /// set of entries, not on every sync.
  Future<void> _askServer({bool force = false}) async {
    final key = _entries.map((e) => e.id).join(',');
    if (_asking || (!force && key == _serverAskedFor && _serverOk != false)) return;
    _asking = true;
    _serverAskedFor = key;
    try {
      final lines = await _service.serverLines(widget.customerId);
      if (!mounted) return;
      setState(() {
        _serverLines = lines;
        _serverOk = true;
      });
    } catch (_) {
      if (mounted) setState(() => _serverOk = false);
    } finally {
      _asking = false;
    }
  }

  Widget _entryCard(CreditEntry e, Map<String, List<UtangLine>> lines) {
    final products = e.isPayment ? const <UtangLine>[] : (lines[e.id] ?? const <UtangLine>[]);
    String? missing;
    if (!e.isPayment && products.isEmpty) {
      missing = _serverOk == null
          ? 'Loading the products…'
          : _serverOk == true
              ? 'The products for this utang were not recorded.'
              : 'Connect to the internet to see the products.';
    }
    return Card(
      margin: const EdgeInsets.only(bottom: 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        ListTile(
          dense: true,
          leading: Icon(
            e.isPayment ? Icons.south_west_rounded : Icons.shopping_bag_outlined,
            color: e.isPayment ? AppTheme.successLight : AppTheme.warningLight,
          ),
          title: Text(
            e.isPayment
                ? (e.paymentMethod == 'void' ? 'Sale voided' : 'Paid${e.paymentMethod == 'gcash' ? ' by GCash' : ''}')
                : 'Bought on utang',
            style: GoogleFonts.inter(fontWeight: FontWeight.w600),
          ),
          subtitle: Text(
            [
              _when(e.occurredAt),
              if (e.cashierName != null) e.cashierName!,
              if (!e.synced) 'not yet sent',
            ].join(' · '),
            style: GoogleFonts.inter(fontSize: 11.5),
          ),
          trailing: Text('${e.isPayment ? '−' : '+'}${_peso(e.amount)}',
              style: GoogleFonts.inter(
                  fontWeight: FontWeight.w800,
                  color: e.isPayment ? AppTheme.successLight : AppTheme.textPrimaryLight)),
        ),
        if (products.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: Column(children: [for (final line in products) UtangLineTile(line: line)]),
          ),
        if (missing != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
            child: Text(missing,
                style: GoogleFonts.inter(
                    fontSize: 11.5, fontStyle: FontStyle.italic, color: AppTheme.textSecondaryLight)),
          ),
      ]),
    );
  }

  Future<void> _pay() async {
    final c = _customer;
    if (c == null) return;
    final paid = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _PaymentSheet(customer: c),
    );
    if (paid == true) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final c = _customer;
    final lines = mergeUtangLines(_localLines, _serverLines);
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(title: Text(c?.name ?? 'Customer')),
      body: c == null
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: () async {
                await LiveSyncService.instance.syncNow();
                await _load();
                await _askServer(force: true);
              },
              child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              children: [
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: AppTheme.dividerLight),
                  ),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('Owes the store', style: GoogleFonts.inter(color: AppTheme.textSecondaryLight)),
                    Text(_peso(c.balance < 0 ? 0 : c.balance),
                        style: GoogleFonts.inter(fontSize: 24, fontWeight: FontWeight.w800)),
                    if (c.creditLimit != null)
                      Text('Limit ${_peso(c.creditLimit!)}${c.overLimit ? ' · over the limit' : ''}',
                          style: GoogleFonts.inter(
                              fontSize: 12.5, color: c.overLimit ? AppTheme.errorLight : AppTheme.textSecondaryLight)),
                    if (c.contact != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(c.contact!, style: GoogleFonts.inter(fontSize: 13)),
                      ),
                    const SizedBox(height: 14),
                    SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: ElevatedButton.icon(
                        onPressed: c.balance > 0.004 ? _pay : null,
                        icon: const Icon(Icons.payments_outlined),
                        label: const Text('Record payment'),
                      ),
                    ),
                  ]),
                ),
                const SizedBox(height: 16),
                Text('History', style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 15)),
                const SizedBox(height: 8),
                if (_entries.isEmpty)
                  Text('Nothing yet.', style: GoogleFonts.inter(color: AppTheme.textSecondaryLight))
                else
                  ..._entries.map((e) => _entryCard(e, lines)),
              ],
              ),
            ),
    );
  }
}

class _PaymentSheet extends StatefulWidget {
  const _PaymentSheet({required this.customer});
  final Customer customer;

  @override
  State<_PaymentSheet> createState() => _PaymentSheetState();
}

class _PaymentSheetState extends State<_PaymentSheet> {
  late final _amount = TextEditingController(text: widget.customer.balance.toStringAsFixed(2));
  String _method = 'cash';
  bool _saving = false;
  String? _error;

  Future<void> _save() async {
    final amount = double.tryParse(_amount.text.replaceAll(',', '').trim()) ?? 0;
    if (amount <= 0) {
      setState(() => _error = 'Enter how much they paid');
      return;
    }
    if (amount > widget.customer.balance + 0.004) {
      setState(() => _error = 'That is more than they owe (${_peso(widget.customer.balance)})');
      return;
    }
    setState(() => _saving = true);
    try {
      await UtangService().recordPayment(widget.customer.id, amount, method: _method);
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      setState(() {
        _error = '$e'.replaceFirst('Exception: ', '');
        _saving = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(context).viewInsets.bottom + 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('${widget.customer.name} pays', style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w700)),
            const SizedBox(height: 12),
            TextField(
              controller: _amount,
              autofocus: true,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(prefixText: '₱ ', labelText: 'Amount paid'),
            ),
            const SizedBox(height: 12),
            SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'cash', label: Text('Cash')),
                ButtonSegment(value: 'gcash', label: Text('GCash')),
              ],
              selected: {_method},
              onSelectionChanged: (v) => setState(() => _method = v.first),
            ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(_error!, style: GoogleFonts.inter(color: AppTheme.errorLight)),
            ],
            const SizedBox(height: 16),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton(onPressed: _saving ? null : _save, child: const Text('Save payment')),
            ),
          ],
        ),
      );
}

/// New utang customer. Returns the customer, or null if cancelled.
Future<Customer?> showAddCustomerSheet(BuildContext context, {String initialName = ''}) {
  return showModalBottomSheet<Customer>(
    context: context,
    isScrollControlled: true,
    builder: (_) => _AddCustomerSheet(initialName: initialName),
  );
}

class _AddCustomerSheet extends StatefulWidget {
  const _AddCustomerSheet({required this.initialName});
  final String initialName;

  @override
  State<_AddCustomerSheet> createState() => _AddCustomerSheetState();
}

class _AddCustomerSheetState extends State<_AddCustomerSheet> {
  late final _name = TextEditingController(text: widget.initialName);
  final _contact = TextEditingController();
  final _limit = TextEditingController();
  String? _error;
  bool _saving = false;

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      final customer = await UtangService().addCustomer(
        name: _name.text,
        contact: _contact.text,
        creditLimit: double.tryParse(_limit.text.trim()),
      );
      if (mounted) Navigator.of(context).pop(customer);
    } catch (e) {
      setState(() {
        _error = '$e'.replaceFirst('Exception: ', '');
        _saving = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(context).viewInsets.bottom + 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('New utang customer', style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text('Shared with the other cashiers in this branch.',
                style: GoogleFonts.inter(fontSize: 12.5, color: AppTheme.textSecondaryLight)),
            const SizedBox(height: 12),
            TextField(
              controller: _name,
              autofocus: true,
              textCapitalization: TextCapitalization.words,
              decoration: const InputDecoration(labelText: 'Name', hintText: 'e.g. Aling Rosa'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _contact,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(labelText: 'Mobile number (optional)'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _limit,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(labelText: 'Credit limit (optional)', prefixText: '₱ '),
            ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(_error!, style: GoogleFonts.inter(color: AppTheme.errorLight)),
            ],
            const SizedBox(height: 16),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: ElevatedButton(onPressed: _saving ? null : _save, child: const Text('Add customer')),
            ),
          ],
        ),
      );
}

/// Pick who is buying on utang at checkout (or add them).
Future<Customer?> pickUtangCustomer(BuildContext context) {
  return showModalBottomSheet<Customer>(
    context: context,
    isScrollControlled: true,
    builder: (_) => const _CustomerPicker(),
  );
}

class _CustomerPicker extends StatefulWidget {
  const _CustomerPicker();

  @override
  State<_CustomerPicker> createState() => _CustomerPickerState();
}

class _CustomerPickerState extends State<_CustomerPicker> {
  final _search = TextEditingController();
  List<Customer> _customers = const [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final list = await UtangService().customers(query: _search.text);
    if (mounted) setState(() => _customers = list);
  }

  @override
  Widget build(BuildContext context) => SizedBox(
        height: MediaQuery.of(context).size.height * 0.75,
        child: Padding(
          padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(context).viewInsets.bottom + 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Who is buying on utang?', style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w700)),
              const SizedBox(height: 10),
              TextField(
                controller: _search,
                autofocus: true,
                onChanged: (_) => _load(),
                decoration: const InputDecoration(prefixIcon: Icon(Icons.search_rounded), hintText: 'Search name'),
              ),
              const SizedBox(height: 8),
              ListTile(
                leading: const Icon(Icons.person_add_alt_1_rounded, color: AppTheme.primaryLight),
                title: Text(_search.text.trim().isEmpty ? 'New customer' : 'Add "${_search.text.trim()}"',
                    style: GoogleFonts.inter(fontWeight: FontWeight.w700, color: AppTheme.primaryLight)),
                onTap: () async {
                  final c = await showAddCustomerSheet(context, initialName: _search.text.trim());
                  if (c != null && context.mounted) Navigator.of(context).pop(c);
                },
              ),
              const Divider(height: 1),
              Expanded(
                child: ListView(
                  children: _customers
                      .map((c) => ListTile(
                            title: Text(c.name, style: GoogleFonts.inter(fontWeight: FontWeight.w600)),
                            subtitle: c.overLimit
                                ? Text('Over their limit of ${_peso(c.creditLimit!)}',
                                    style: GoogleFonts.inter(color: AppTheme.errorLight, fontSize: 12))
                                : null,
                            trailing: Text(c.balance > 0.004 ? 'owes ${_peso(c.balance)}' : 'paid up',
                                style: GoogleFonts.inter(fontSize: 12.5)),
                            onTap: () => Navigator.of(context).pop(c),
                          ))
                      .toList(),
                ),
              ),
            ],
          ),
        ),
      );
}
