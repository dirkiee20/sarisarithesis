import '../core/staff_role.dart';
import 'dart:async';

import '../data/repositories/expense_repository.dart';
import '../data/models/expense_model.dart';
import '../data/database/database_helper.dart';
import 'live/live_sync_service.dart';
import 'shift_service.dart';
import 'summary_sync_service.dart';

/// Service for Expense business logic
class ExpenseService {
  final ExpenseRepository _expenseRepository = ExpenseRepository();
  final SummarySyncService _summarySyncService = SummarySyncService();

  /// Create a new expense
  Future<int> createExpense(ExpenseModel expense) async {
    StaffRole.require('expenses');
    // Validate expense data
    if (expense.category.isEmpty) {
      throw Exception('Expense category is required');
    }
    if (expense.amount <= 0) {
      throw Exception('Expense amount must be greater than 0');
    }

    final result = await _expenseRepository.createExpense(expense);
    // Who paid it, and from which shift's drawer.
    final live = await LiveContext.load();
    final db = await DatabaseHelper.instance.database;
    await db.update(
      'expenses',
      {'cashier_id': live?.userId, 'shift_id': ShiftService.instance.current?.id},
      where: 'id = ?',
      whereArgs: [result],
    );
    unawaited(_syncForDate(expense.expenseDate));
    ShiftService.instance.reportProgress();
    return result;
  }

  /// Get all expenses
  Future<List<ExpenseModel>> getAllExpenses() async {
    return await _expenseRepository.getAllExpenses();
  }

  /// Get expense by ID
  Future<ExpenseModel?> getExpenseById(int id) async {
    return await _expenseRepository.getExpenseById(id);
  }

  /// Get expenses by date range
  Future<List<ExpenseModel>> getExpensesByDateRange(
    DateTime startDate,
    DateTime endDate,
  ) async {
    return await _expenseRepository.getExpensesByDateRange(startDate, endDate);
  }

  /// Get expenses by category
  Future<List<ExpenseModel>> getExpensesByCategory(String category) async {
    return await _expenseRepository.getExpensesByCategory(category);
  }

  /// Get total expenses for a date range
  Future<double> getTotalExpenses(DateTime startDate, DateTime endDate) async {
    return await _expenseRepository.getTotalExpenses(startDate, endDate);
  }

  /// Get expenses grouped by category for a date range
  Future<Map<String, double>> getExpensesByCategoryGrouped(
    DateTime startDate,
    DateTime endDate,
  ) async {
    return await _expenseRepository.getExpensesByCategoryGrouped(
        startDate, endDate);
  }

  /// Update expense
  Future<int> updateExpense(ExpenseModel expense) async {
    StaffRole.require('expenses');
    if (expense.id == null) {
      throw Exception('Expense ID is required for update');
    }

    // Validate expense data
    if (expense.category.isEmpty) {
      throw Exception('Expense category is required');
    }
    if (expense.amount <= 0) {
      throw Exception('Expense amount must be greater than 0');
    }

    final result = await _expenseRepository.updateExpense(expense);
    unawaited(_syncForDate(expense.expenseDate));
    return result;
  }

  /// Delete expense
  Future<int> deleteExpense(int id) async {
    StaffRole.require('expenses');
    final expense = await _expenseRepository.getExpenseById(id);
    final result = await _expenseRepository.deleteExpense(id);
    unawaited(_syncForDate(expense?.expenseDate ?? DateTime.now()));
    return result;
  }

  Future<bool> _syncForDate(DateTime date) {
    final start = DateTime(date.year, date.month, date.day);
    final end = start.add(const Duration(days: 1));
    return _summarySyncService.syncDateRange(start, end);
  }
}
