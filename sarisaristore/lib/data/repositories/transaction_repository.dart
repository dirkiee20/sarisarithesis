import 'package:shared_preferences/shared_preferences.dart';
import '../../core/pos_rules.dart';
import '../../core/staff_role.dart';
import '../../services/live/live_sync_service.dart';
import '../../services/utang_service.dart';
import '../database/database_helper.dart';
import '../dao/transaction_dao.dart';
import '../models/transaction_model.dart';
import '../models/transaction_item_model.dart';

/// Repository for Transaction operations
class TransactionRepository {
  final DatabaseHelper _dbHelper = DatabaseHelper.instance;
  final TransactionDao _transactionDao = TransactionDao();

  /// Create a new transaction with items
  ///
  /// With [live], the stock changes (and utang for a credit sale to
  /// [customerId]) are queued for the server in the same local transaction.
  Future<int> createTransaction(
    TransactionModel transaction,
    List<TransactionItemModel> items, {
    Offer? offer,
    int? expectedCents,
    LiveContext? live,
    String? shiftId,
    Future<void> Function(List<String>)? approveSale,
    String? customerId,
  }) async {
    final db = await _dbHelper.database;

    return await db.transaction((txn) async {
      // The same transaction locks the register through the inventory write
      // and outbox inserts. A handover either precedes or follows all of it.
      String? deviceId;
      bool solo = false;
      if (live != null) {
        final register = await txn.query('checkout_device',
            columns: ['device', 'mode'], where: "id = 1 AND selling_shift = ? AND mode IN ('active','solo')", whereArgs: [shiftId]);
        if (register.isEmpty) throw Exception('Checkout has moved. Take checkout before selling.');
        solo = register.single['mode'] == 'solo';
        deviceId = register.single['device'] as String;
      }
      double totalAmount = 0;
      double totalProfit = 0;
      final prices=<PriceLine>[];
      final resolvedItems = <TransactionItemModel>[];

      for (final item in items) {
        if (item.quantity <= 0) {
          throw Exception('Item quantity must be greater than 0');
        }

        final productRows = await txn.query(
          'products',
          where: 'id = ?',
          whereArgs: [item.productId],
          limit: 1,
        );

        if (productRows.isEmpty) {
          throw Exception('Product not found');
        }

        final product = productRows.first;
        prices.add(PriceLine.fromRow(product,item.quantity));
        final currentStock = product['stock'] as int;
        if (currentStock < item.quantity) {
          throw Exception(
            'Insufficient stock for ${product['name']}. Available: $currentStock',
          );
        }

        final sellingPrice = (product['selling_price'] as num).toDouble();
        final costPrice = (product['cost_price'] as num).toDouble();
        final subtotal = sellingPrice * item.quantity;
        final profit = (sellingPrice - costPrice) * item.quantity;

        totalAmount += subtotal;
        totalProfit += profit;

        resolvedItems.add(
          TransactionItemModel(
            transactionId: 0,
            productId: item.productId,
            productName: product['name'] as String,
            unitPrice: sellingPrice,
            costPrice: costPrice,
            quantity: item.quantity,
            subtotal: subtotal,
            profit: profit,
          ),
        );

        await txn.update(
          'products',
          {
            'stock': currentStock - item.quantity,
            'updated_at': DateTime.now().toIso8601String(),
          },
          where: 'id = ?',
          whereArgs: [item.productId],
        );
      }

      StaffRole.require('checkout');
      if(offer!=null){
        StaffRole.require('discounts');
        if(!PosRules.offers.any((r)=>r.name==offer.name && r.value==offer.value && r.type==offer.type && r.barcode==offer.barcode) ||
          !prices.any(offer.applies)){
          throw StateError('Offer unavailable. Review your sale.');
        }
      }
      final ticket=Ticket(prices,offer,PosRules.vat);
      if(expectedCents!=null && expectedCents!=ticket.total)throw StateError('Price changed. Please reopen checkout.');
      totalAmount=ticket.total/100;
      totalProfit=0;
      for(int i=0;i<resolvedItems.length;i++){
        final line=resolvedItems[i];
        final amount=ticket.amounts[i]/100;
        final profit=amount-line.costPrice*line.quantity;
        resolvedItems[i]=line.copyWith(subtotal:amount,profit:profit);
        totalProfit+=profit;
      }
      final isCredit = transaction.paymentMethod == 'credit';
      if (isCredit && customerId == null) {
        throw Exception('Choose who is buying on utang');
      }
      final paymentAmount = transaction.paymentAmount ?? (isCredit ? 0.0 : totalAmount);
      if (!paymentAmount.isFinite || paymentAmount < 0 ||
          (isCredit ? paymentAmount > totalAmount : paymentAmount < totalAmount)) {
        throw StateError('Check the payment against the new total.');
      }
      final savedTransaction = TransactionModel(
        transactionNumber: transaction.transactionNumber,
        totalAmount: totalAmount,
        discount:ticket.discount/100,vatRelief:ticket.relief/100,vat:ticket.vat/100,offerName:offer?.name,
        totalProfit: totalProfit,
        transactionDate: transaction.transactionDate,
        notes: transaction.notes,
        paymentMethod: transaction.paymentMethod ?? 'cash',
        paymentAmount: paymentAmount,
        changeAmount: isCredit ? 0 : paymentAmount - totalAmount,
        customerName: transaction.customerName,
        customerContact: transaction.customerContact,
        createdAt: transaction.createdAt,
      );

      final transactionId = await txn.insert(
        'transactions',
        savedTransaction.toMap(),
      );

      for (final item in resolvedItems) {
        await txn.insert(
          'transaction_items',
          item.copyWith(transactionId: transactionId).toMap(),
        );
      }

      await txn.update(
        'transactions',
        {
          'vat_excluded':ticket.excluded/100,
          'cashier_id': live?.userId ?? (await SharedPreferences.getInstance()).getString('auth_user_id'),
          'cashier_name': live?.userName,
          'shift_id': shiftId,
          'customer_id': customerId,
        },
        where: 'id = ?',
        whereArgs: [transactionId],
      );

      final saleIds = <String>[];
      if (live != null) {
        final now = DateTime.now().toIso8601String();
        for (final item in resolvedItems) {
          final movementId = newLiveId();
          saleIds.add(movementId);
          await Outbox.add(
            txn,
            'movement',
            {
              'id': movementId,
              'productId': await Outbox.serverIdFor(txn, item.productId),
              'delta': -item.quantity,
              'reason': 'sale',
              if(offer!=null)'discount':offer.label,
              'deviceId': deviceId,
              'reference': transaction.transactionNumber,
              if (shiftId != null) 'shiftId': shiftId,
              'occurredAt': now,
            },
            branchKey: live.branchKey,
          );
        }
      }

      if (isCredit) {
        final owed = totalAmount - (paymentAmount < totalAmount ? paymentAmount : totalAmount);
        if (owed > 0) {
          final lines = <Map<String, dynamic>>[];
          for (final item in resolvedItems) {
            lines.add({
              'productId': live != null ? await Outbox.serverIdFor(txn, item.productId) : null,
              'name': item.productName,
              'quantity': item.quantity,
              'unitPrice': item.unitPrice,
              'subtotal': item.subtotal,
            });
          }
          final creditId = newLiveId();
          saleIds.add(creditId);
          await UtangService().addCredit(
            customerId!,
            owed,
            reference: transaction.transactionNumber,
            items: lines,
            entryId: creditId,
            sellingDevice: deviceId,
            sellingShift: shiftId,
            executor: txn,
            context: live,
          );
        }
      }

      // A refusal rolls back the receipt, inventory, utang and queue together.
      if (!solo && approveSale != null) await approveSale(saleIds);
      return transactionId;
    });
  }

  /// Get all transactions
  Future<List<TransactionModel>> getAllTransactions() async {
    return await _transactionDao.getAllTransactions();
  }

  /// Get transaction by ID
  Future<TransactionModel?> getTransactionById(int id) async {
    return await _transactionDao.getTransactionById(id);
  }

  /// Get transactions by date range
  Future<List<TransactionModel>> getTransactionsByDateRange(
    DateTime startDate,
    DateTime endDate,
  ) async {
    return await _transactionDao.getTransactionsByDateRange(startDate, endDate);
  }

  /// Get transaction items by transaction ID
  Future<List<TransactionItemModel>> getTransactionItems(
      int transactionId) async {
    return await _transactionDao.getTransactionItems(transactionId);
  }

  /// Get total revenue for a date range
  Future<double> getTotalRevenue(DateTime startDate, DateTime endDate) async {
    return await _transactionDao.getTotalRevenue(startDate, endDate);
  }

  /// Get total profit for a date range
  Future<double> getTotalProfit(DateTime startDate, DateTime endDate) async {
    return await _transactionDao.getTotalProfit(startDate, endDate);
  }

  /// Get transaction count for a date range
  Future<int> getTransactionCount(DateTime startDate, DateTime endDate) async {
    return await _transactionDao.getTransactionCount(startDate, endDate);
  }

  /// Delete transaction
  Future<int> deleteTransaction(int id, {LiveContext? live}) async {
    final db = await _dbHelper.database;

    return await db.transaction((txn) async {
      final items = await txn.query(
        'transaction_items',
        where: 'transaction_id = ?',
        whereArgs: [id],
      );
      final sale = (await txn.query('transactions', where: 'id = ?', whereArgs: [id], limit: 1)).firstOrNull;
      if (live != null && sale != null) {
        // Voiding a sale puts the goods back on the shelf for every phone.
        final now = DateTime.now().toIso8601String();
        for (final item in items) {
          await Outbox.add(
            txn,
            'movement',
            {
              'id': newLiveId(),
              'productId': await Outbox.serverIdFor(txn, item['product_id'] as int),
              'delta': item['quantity'] as int,
              'reason': 'return',
              'reference': sale['transaction_number'],
              'occurredAt': now,
            },
            branchKey: live.branchKey,
          );
        }
        final customerId = sale['customer_id'] as String?;
        if (sale['payment_method'] == 'credit' && customerId != null) {
          final total = (sale['total_amount'] as num).toDouble();
          final paid = ((sale['payment_amount'] as num?) ?? 0).toDouble();
          final owed = total - (paid < total ? paid : total);
          if (owed > 0) {
            await UtangService().addVoidCredit(customerId, owed,
                reference: sale['transaction_number'] as String?, executor: txn, context: live);
          }
        }
      }

      for (final item in items) {
        await txn.rawUpdate(
          '''
          UPDATE products
          SET stock = stock + ?, updated_at = ?
          WHERE id = ?
          ''',
          [
            item['quantity'] as int,
            DateTime.now().toIso8601String(),
            item['product_id'] as int,
          ],
        );
      }

      await txn.delete(
        'transaction_items',
        where: 'transaction_id = ?',
        whereArgs: [id],
      );

      return await txn.delete(
        'transactions',
        where: 'id = ?',
        whereArgs: [id],
      );
    });
  }
}
