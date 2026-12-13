// Two phones in one branch, against a running backend:
//   flutter test test/live_sync_test.dart --dart-define=API_BASE_URL=http://localhost:4100/api
// Skipped when API_BASE_URL is not given.
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/data/database/database_helper.dart';
import 'package:sarisari_pro/services/live/live_sync_service.dart';
import 'package:sarisari_pro/services/shift_service.dart';
import 'package:sarisari_pro/services/summary_sync_service.dart';
import 'package:sarisari_pro/services/transaction_service.dart';
import 'package:sarisari_pro/services/utang_service.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const api = String.fromEnvironment('API_BASE_URL');

class Phone {
  Phone(this.name, this.db, this.prefs);
  final String name;
  final Database db;
  Map<String, Object> prefs;
}

Phone? _current;

/// Pick up "phone" [p]: its database, its saved settings, its app state.
Future<void> use(Phone p) async {
  await LiveSyncService.instance.idle();
  if (_current != null) {
    final prefs = await SharedPreferences.getInstance();
    _current!.prefs = {for (final k in prefs.getKeys()) k: prefs.get(k)!};
  }
  SharedPreferences.setMockInitialValues(p.prefs);
  DatabaseHelper.useForTesting(p.db);
  ShiftService.instance.resetForTesting();
  await ShiftService.instance.loadLocal();
  _current = p;
}

/// Who is signed in on the current phone.
Future<void> signIn(Map<String, dynamic> session) async {
  await LiveSyncService.instance.idle();
  final prefs = await SharedPreferences.getInstance();
  final user = session['user'] as Map;
  await prefs.setString('auth_token', session['accessToken'] as String);
  await prefs.setString('auth_user_id', '${user['id']}');
  await prefs.setString('auth_user_name', '${user['fullName']}');
  await prefs.setString('auth_user_role', '${user['role']}');
  await prefs.setString('auth_tenant_id', '${(session['tenant'] as Map)['id']}');
  if (user['branchId'] != null) await prefs.setString('auth_branch_id', '${user['branchId']}');
  ShiftService.instance.resetForTesting();
  await ShiftService.instance.loadLocal();
}

Future<int> stockOf(String name) async {
  final rows = await (_current!.db).query('products', where: 'name = ?', whereArgs: [name]);
  return rows.first['stock'] as int;
}

Future<int> productId(String name) async =>
    (await _current!.db.query('products', where: 'name = ?', whereArgs: [name])).first['id'] as int;

void main() {
  final http = Dio(BaseOptions(baseUrl: api, validateStatus: (_) => true));
  Future<Map<String, dynamic>> post(String path, Object body, [String? token]) async {
    final r = await http.post(path, data: body, options: Options(headers: {if (token != null) 'Authorization': 'Bearer $token'}));
    return Map<String, dynamic>.from(r.data as Map);
  }

  Future<Map<String, dynamic>> get(String path, String token) async {
    final r = await http.get(path, options: Options(headers: {'Authorization': 'Bearer $token'}));
    return Map<String, dynamic>.from(r.data as Map);
  }

  test('two cashiers share branch stock and utang, one shift at a time', () async {
    sqfliteFfiInit();
    final stamp = DateTime.now().millisecondsSinceEpoch;

    // The store: owner, a branch, two cashiers in it.
    final owner = await post('/auth/register', {
      'businessName': 'Phones $stamp', 'ownerName': 'Olive Owner', 'email': 'ph$stamp@t.local',
      'password': 'secret123', 'subscriptionTier': 'pro',
    });
    final ot = owner['accessToken'] as String;
    final branch = (await post('/branches', {'name': 'Poblacion'}, ot))['branch'] as Map;
    for (final c in [('pa', 'Ana Cashier'), ('pb', 'Ben Cashier')]) {
      await post('/users/invite', {
        'email': '${c.$1}$stamp@t.local', 'fullName': c.$2, 'password': 'secret123',
        'role': 'cashier', 'branchId': branch['id'],
      }, ot);
    }
    final ana = await post('/auth/login', {'email': 'pa$stamp@t.local', 'password': 'secret123'});
    final ben = await post('/auth/login', {'email': 'pb$stamp@t.local', 'password': 'secret123'});

    final dir = Directory.systemTemp.createTempSync('phones');
    addTearDown(() => dir.deleteSync(recursive: true));
    final counter = Phone('counter', await DatabaseHelper.instance.openForTesting(databaseFactoryFfi, '${dir.path}/counter.db'), {});
    final backup = Phone('backup', await DatabaseHelper.instance.openForTesting(databaseFactoryFfi, '${dir.path}/backup.db'), {});
    final now = DateTime.now().toIso8601String();
    for (final p in [('Ligo Sardines', 'Canned Goods', 20, 25.0), ('Coke 1L', 'Drinks', 12, 60.0)]) {
      await counter.db.insert('products', {
        'name': p.$1, 'category': p.$2, 'cost_price': p.$4 * 0.8, 'selling_price': p.$4,
        'stock': p.$3, 'created_at': now, 'updated_at': now,
      });
    }

    // ── Ana on the counter phone: its catalog becomes the branch's stock.
    await use(counter);
    await signIn(ana);
    expect(await LiveSyncService.instance.syncNow(), isTrue, reason: '${LiveSyncService.instance.lastError}');
    var stock = await get('/live/stock?branchId=${branch['id']}', ot);
    expect((stock['products'] as List).firstWhere((p) => p['name'] == 'Ligo Sardines')['stock'], 20);

    await ShiftService.instance.start(500);
    expect(ShiftService.instance.onShift, isTrue);

    // Cash sale: 3 Ligo.
    await TransactionService().createTransaction(
      [{'productId': await productId('Ligo Sardines'), 'quantity': 3}],
      paymentMethod: 'cash', paymentAmount: 100,
    );
    expect(await stockOf('Ligo Sardines'), 17);
    // Utang: Aling Rosa takes 2 Coke (120), pays 20 now.
    final rosa = await UtangService().addCustomer(name: 'Aling Rosa', contact: '0917 000 1111', creditLimit: 500);
    await TransactionService().createTransaction(
      [{'productId': await productId('Coke 1L'), 'quantity': 2}],
      paymentMethod: 'credit', paymentAmount: 20, customerId: rosa.id,
    );
    expect((await UtangService().customer(rosa.id))!.balance, 100);
    await LiveSyncService.instance.syncNow();
    expect(LiveSyncService.instance.pending, 0);

    // ── Ben's own phone: sees the new stock and Rosa's utang, but can't start.
    await use(backup);
    await signIn(ben);
    await LiveSyncService.instance.syncNow();
    expect(await stockOf('Ligo Sardines'), 17);
    expect(await stockOf('Coke 1L'), 10);
    final rosaOnB = (await UtangService().customers()).single;
    expect(rosaOnB.balance, 100);
    await expectLater(
      ShiftService.instance.start(0),
      throwsA(isA<ShiftTakenException>().having((e) => e.shift.cashierName, 'on shift', 'Ana Cashier')),
    );

    // ── Back on the counter: Rosa pays 30 cash; Ana ends her shift.
    await use(counter);
    expect(ShiftService.instance.current?.cashierName, 'Ana Cashier', reason: 'shift survives an app restart');
    await UtangService().recordPayment(rosa.id, 30);
    final totals = await ShiftService.instance.totals();
    expect(totals.cashSales, 75 + 20); // cash sale + down payment
    expect(totals.creditSales, 100);
    expect(totals.creditCollectedCash, 30);
    expect(totals.expectedCash, 500 + 75 + 20 + 30);
    final closed = await ShiftService.instance.end(countedCash: 625);
    expect((closed['cash_difference'] as num).toDouble(), 0);
    expect(ShiftService.instance.onShift, isFalse);

    // ── Ben takes over on the same counter phone, with the stock as Ana left it.
    await signIn(ben);
    await ShiftService.instance.start(625);
    expect(await stockOf('Ligo Sardines'), 17);
    expect((await UtangService().customer(rosa.id))!.balance, 70);
    await TransactionService().createTransaction(
      [{'productId': await productId('Ligo Sardines'), 'quantity': 1}],
      paymentMethod: 'gcash', paymentAmount: 25,
    );
    await LiveSyncService.instance.syncNow();

    // Each cashier's daily summary from the shared phone has only their sales.
    final day = DateTime.now();
    final start = DateTime(day.year, day.month, day.day);
    final benSummary = await SummarySyncService().buildSummaryPayload(start, start.add(const Duration(days: 1)));
    expect((benSummary['sales'] as Map)['transactionCount'], 1);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('auth_user_id', '${(ana['user'] as Map)['id']}');
    final anaSummary = await SummarySyncService().buildSummaryPayload(start, start.add(const Duration(days: 1)));
    expect((anaSummary['sales'] as Map)['transactionCount'], 2);
    await prefs.setString('auth_user_id', '${(ben['user'] as Map)['id']}');

    // ── The other phone catches up within one pull.
    await use(backup);
    await LiveSyncService.instance.syncNow();
    expect(await stockOf('Ligo Sardines'), 16);
    expect((await UtangService().customer(rosa.id))!.balance, 70);

    // Same login and shift, different device: no second offline grant.
    expect(ShiftService.instance.canSell, isFalse);
    await expectLater(ShiftService.instance.takeCheckout(), throwsException);
    expect(await stockOf('Ligo Sardines'), 16);

    // The assigned phone keeps checkout through restart and network loss.
    await use(counter);
    expect(ShiftService.instance.canSell, isTrue);
    LiveSyncService.instance.api = _PullOnly(const DioLiveApi());
    await TransactionService().createTransaction(
      [{'productId': await productId('Ligo Sardines'), 'quantity': 1}],
      paymentMethod: 'cash', paymentAmount: 25,
    );
    await LiveSyncService.instance.idle();
    expect(await stockOf('Ligo Sardines'), 15);
    expect(LiveSyncService.instance.pending, greaterThan(0));
    await expectLater(ShiftService.instance.end(countedCash: 650), throwsException);
    expect(ShiftService.instance.canSell, isTrue);
    LiveSyncService.instance.api = const DioLiveApi();
    await LiveSyncService.instance.syncNow();
    expect(LiveSyncService.instance.pending, 0);
    expect(await stockOf('Ligo Sardines'), 15);

    // ── The owner sees it all.
    stock = await get('/live/stock?branchId=${branch['id']}', ot);
    expect((stock['products'] as List).firstWhere((p) => p['name'] == 'Ligo Sardines')['stock'], 15);
    final receivables = await get('/live/receivables', ot);
    expect((receivables['totals'] as Map)['outstanding'], 70);
    final shifts = await get('/live/shifts', ot);
    expect((shifts['shifts'] as List).map((s) => s['cashier_name']), ['Ben Cashier', 'Ana Cashier']);
  }, skip: api.isEmpty ? 'needs --dart-define=API_BASE_URL' : false, timeout: const Timeout(Duration(minutes: 2)));
}

/// Simulates a phone that is offline for pushes but still pulls.
class _PullOnly implements LiveApi {
  const _PullOnly(this.inner);
  final LiveApi inner;

  @override
  Future<List<Map<String, dynamic>>> push(String? branchId, List<Map<String, dynamic>> items) async =>
      [for (final _ in items) {'ok': false, 'retry': true}];

  @override
  Future<Map<String, dynamic>> changes(String? branchId, int since) => inner.changes(branchId, since);
}
