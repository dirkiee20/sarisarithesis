import '../core/pos_rules.dart';
import 'dart:async';

import '../data/repositories/transaction_repository.dart';
import '../data/models/transaction_model.dart';
import '../data/models/transaction_item_model.dart';
import 'app_alerts.dart';
import 'live/live_sync_service.dart';
import 'shift_service.dart';
import 'summary_sync_service.dart';

/// Service for Transaction business logic
class TransactionService {
  final TransactionRepository _transactionRepository = TransactionRepository();
  final SummarySyncService _summarySyncService = SummarySyncService();

  /// Create a new transaction with items
  Future<int> createTransaction(
    List<Map<String, dynamic>> items, {
    Offer? offer, int? expectedCents,
    String? notes,
    String? paymentMethod,
    double? paymentAmount,
    String? customerName,
    String? customerContact,
    String? customerId,
  }) async {
    if (items.isEmpty) {
      throw Exception('Transaction must have at least one item');
    }

    final List<TransactionItemModel> transactionItems = items.map((item) {
      return TransactionItemModel(
        transactionId: 0,
        productId: item['productId'] as int,
        productName: '',
        unitPrice: 0.0,
        costPrice: 0.0,
        quantity: item['quantity'] as int,
        subtotal: 0.0,
        profit: 0.0,
      );
    }).toList();

    final transaction = TransactionModel(
      totalAmount: 0.0,
      totalProfit: 0.0,
      notes: notes,
      paymentMethod: paymentMethod,
      paymentAmount: paymentAmount,
      customerName: customerName,
      customerContact: customerContact,
    );

    // The repository resolves prices and updates stock inside one local DB transaction.
    final shifts = ShiftService.instance;
    // Refresh branch stock before validating a manager's cart. A new
    // checkout already does this when it claims the device.
    if (shifts.current?.isManagerShift == true && shifts.holdsCheckout && !shifts.managerOffline) {
      final sync = LiveSyncService.instance;
      await sync.idle();
      if (!await sync.syncNow()) {
        throw Exception('Connect and sync before making a manager sale.');
      }
      if (!shifts.canSell) throw Exception(shifts.checkoutStatus);
    }
    await shifts.takeCheckout();
    final live = await LiveContext.load();
    final shift = shifts.current;
    if (live == null || shift == null || !shifts.canSell || shift.userId != live.userId ||
        (live.branchId != null && live.branchId != shift.branchId)) {
      throw Exception('Take checkout on your own shift in this branch first.');
    }
    final transactionId = await _transactionRepository.createTransaction(
      transaction,
      transactionItems,
      live: live, offer:offer,expectedCents:expectedCents,
      shiftId: shift.id,
      approveSale: shift.isManagerShift ? (ids) => shifts.approveManagerSale(shift, ids) : null,
      customerId: customerId,
    );

    // Other phones in the branch see the new stock within seconds.
    LiveSyncService.instance.kick();
    // A manager or the owner sees this shift's running sales.
    ShiftService.instance.reportProgress();
    unawaited(_summarySyncService.syncToday());
    // Tell the cashier if this sale left a product low or out of stock.
    unawaited(AppAlerts.instance.afterSale(transactionItems.map((i) => i.productId)));
    return transactionId;
  }

  /// Get all transactions
  Future<List<TransactionModel>> getAllTransactions() async {
    return await _transactionRepository.getAllTransactions();
  }

  /// Get transaction by ID
  Future<TransactionModel?> getTransactionById(int id) async {
    return await _transactionRepository.getTransactionById(id);
  }

  /// Get transactions by date range
  Future<List<TransactionModel>> getTransactionsByDateRange(
    DateTime startDate,
    DateTime endDate,
  ) async {
    return await _transactionRepository.getTransactionsByDateRange(
        startDate, endDate);
  }

  /// Get transaction items by transaction ID
  Future<List<TransactionItemModel>> getTransactionItems(
      int transactionId) async {
    return await _transactionRepository.getTransactionItems(transactionId);
  }

  /// Get total revenue for a date range
  Future<double> getTotalRevenue(DateTime startDate, DateTime endDate) async {
    return await _transactionRepository.getTotalRevenue(startDate, endDate);
  }

  /// Get total profit for a date range
  Future<double> getTotalProfit(DateTime startDate, DateTime endDate) async {
    return await _transactionRepository.getTotalProfit(startDate, endDate);
  }

  /// Get transaction count for a date range
  Future<int> getTransactionCount(DateTime startDate, DateTime endDate) async {
    return await _transactionRepository.getTransactionCount(startDate, endDate);
  }

  /// Delete transaction (with stock restoration)
  Future<int> deleteTransaction(int id) async {
    final result = await _transactionRepository.deleteTransaction(id, live: await LiveContext.load());
    LiveSyncService.instance.kick();
    unawaited(_summarySyncService.syncToday());
    return result;
  }
}
