import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';

import '../../core/analytics_range.dart';
import '../../core/app_export.dart';
import '../../core/staff_role.dart';
import '../../widgets/cashier_assistant_bubble.dart';
import '../../widgets/custom_bottom_bar.dart';
import '../../widgets/custom_icon_widget.dart';
import '../../widgets/report_preview.dart';
import '../../services/analytics_service.dart';
import '../../services/file_service.dart';
import '../../services/product_service.dart';
import '../../services/summary_sync_service.dart';
import './widgets/expense_widget.dart';
import './widgets/insights_card_widget.dart';
import './widgets/metric_card_widget.dart';
import './widgets/payment_method_cards_widget.dart';
import './widgets/profit_trend_chart_widget.dart';
import './widgets/time_period_selector_widget.dart';
import './widgets/top_products_chart_widget.dart';
import './widgets/customer_widget.dart';

class AnalyticsTab extends StatefulWidget {
  const AnalyticsTab({super.key});

  @override
  State<AnalyticsTab> createState() => _AnalyticsTabState();
}

class _AnalyticsTabState extends State<AnalyticsTab>
    with TickerProviderStateMixin {
  String _selectedPeriod = 'Today';

  /// A cashier sees today's sales only: revenue, payments, a sales trend and
  /// top products. No profit, expenses or other days.
  bool get _cashier => StaffRole.isCashier;
  List<String> get _periods =>
      _cashier ? const ['Today'] : const ['Today', 'Week', 'Month', 'Year', 'Custom'];

  /// The days picked for "Custom" (one day or a range).
  AnalyticsRange? _customRange;
  final AnalyticsService _analyticsService = AnalyticsService();
  final SummarySyncService _summarySyncService = SummarySyncService();
  bool _isLoading = true;

  // Real data
  List<Map<String, dynamic>> _metrics = [];
  List<Map<String, dynamic>> _profitTrends = [];
  List<Map<String, dynamic>> _topProducts = [];
  List<Map<String, dynamic>> _expenseData = [];
  List<Map<String, dynamic>> _insights = [];
  Map<String, double> _paymentMethodAmounts = {};

  @override
  void initState() {
    super.initState();
    _loadAnalyticsData();
  }

  Future<void> _loadAnalyticsData() async {
    setState(() {
      _isLoading = true;
    });

    try {
      await _loadRealAnalyticsData();
      if (!mounted) return;
      setState(() {
        _isLoading = false;
      });
    } catch (e) {
      // Show error message
      if (!mounted) return;
      setState(() {
        _isLoading = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Failed to load analytics data: $e'),
          backgroundColor: const Color(0xFFE74C3C),
        ),
      );
    }
  }

  Future<void> _loadRealAnalyticsData() async {
    await _summarySyncService.syncToday(daysToSync: _syncDaysForPeriod());

    if (_cashier) _selectedPeriod = 'Today';
    final cashier = _cashier;
    final revenue =
        await _analyticsService.getRevenueForPeriod(_selectedPeriod);
    final transactionCount =
        await _analyticsService.getTransactionCountForPeriod(_selectedPeriod);
    final profit = cashier ? 0.0 : await _analyticsService.getProfitForPeriod(_selectedPeriod);
    final expenses = cashier
        ? 0.0
        : await _analyticsService.getExpensesForPeriod(_selectedPeriod);
    final netIncome = cashier
        ? 0.0
        : await _analyticsService.getNetIncomeForPeriod(_selectedPeriod);
    final profitMargin = cashier
        ? 0.0
        : await _analyticsService.getProfitMarginForPeriod(_selectedPeriod);

    final profitTrends = cashier
        ? await _analyticsService.getSalesTrendsForPeriod(_selectedPeriod)
        : await _analyticsService.getProfitTrendsForPeriod(_selectedPeriod);
    final topProducts =
        await _analyticsService.getTopProductsForPeriod(_selectedPeriod);
    final expenseCategories = cashier
        ? const <String, double>{}
        : await _analyticsService.getExpensesByCategoryForPeriod(_selectedPeriod);
    final lowStockCount = await _analyticsService.getLowStockProductsCount();
    final paymentMethodAmounts = await _analyticsService
        .getPaymentMethodAmountsForPeriod(_selectedPeriod);

    if (!mounted) return;
    setState(() {
      _metrics = cashier
          ? [
              {
                "title": "Revenue today",
                "value": "₱${revenue.toStringAsFixed(2)}",
                "subtitle": "$transactionCount sale${transactionCount == 1 ? '' : 's'}",
              },
              {
                "title": "Average sale",
                "value": transactionCount == 0
                    ? "₱0.00"
                    : "₱${(revenue / transactionCount).toStringAsFixed(2)}",
                "subtitle": "Per sale today",
              },
            ]
          : [
        {
          "title": "Revenue",
          "value": "₱${revenue.toStringAsFixed(2)}",
          "subtitle": "$transactionCount sale${transactionCount == 1 ? '' : 's'}",
        },
        {
          "title": "Gross profit",
          "value": "₱${profit.toStringAsFixed(2)}",
          "subtitle": "${profitMargin.toStringAsFixed(1)}% margin",
        },
        {
          "title": "Expenses",
          "value": "₱${expenses.toStringAsFixed(2)}",
          "subtitle": "Store costs",
        },
        {
          "title": "Net income",
          "value": "₱${netIncome.toStringAsFixed(2)}",
          "subtitle": "After expenses",
          "valueColor": netIncome < 0 ? const Color(0xFFDC2626) : null,
        },
      ];

      _profitTrends = profitTrends;
      _topProducts = topProducts;
      _paymentMethodAmounts = paymentMethodAmounts;

      _expenseData = expenseCategories.entries
          .map((entry) => {
                "category": entry.key,
                "amount": entry.value,
              })
          .toList();

      _insights = [
        if (lowStockCount > 0)
          {
            "icon": Icons.warning_amber_rounded,
            "color": const Color(0xFFD97706),
            "text":
                "$lowStockCount product${lowStockCount == 1 ? ' is' : 's are'} low on stock.",
          },
        if (transactionCount > 0)
          {
            "icon": Icons.receipt_long_outlined,
            "color": const Color(0xFF2563EB),
            "text":
                "Average sale ₱${(revenue / transactionCount).toStringAsFixed(2)} across $transactionCount sale${transactionCount == 1 ? '' : 's'}.",
          },
      ];
    });
  }

  TextStyle get _titleStyle => GoogleFonts.inter(
        fontSize: 18,
        fontWeight: FontWeight.w700,
        color: AppTheme.textPrimaryLight,
      );

  bool get _isCustom => _selectedPeriod == 'Custom' && _customRange != null;

  /// What the figures cover, for headings and reports.
  String get _periodLabel => _isCustom ? _customRange!.label : _selectedPeriod;

  /// Part of a report's file name.
  String get _periodFileTag =>
      _isCustom ? _customRange!.fileTag : _selectedPeriod.toLowerCase();

  int _syncDaysForPeriod() {
    final now = DateTime.now();
    if (_isCustom) {
      // Send the daily summaries from the first picked day up to today
      // (at most a month), so the owner's figures match this phone's.
      final today = DateTime(now.year, now.month, now.day);
      final back = AnalyticsRange(_customRange!.start, today).days;
      return back.clamp(1, 31);
    }
    switch (_selectedPeriod) {
      case 'Week':
        return now.weekday;
      case 'Month':
        return now.day;
      case 'Year':
        return 31;
      case 'Today':
      default:
        return 1;
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    if (_isLoading) {
      return Scaffold(
        backgroundColor: theme.scaffoldBackgroundColor,
        appBar: AppBar(
          title: Text('Analytics', style: _titleStyle),
          backgroundColor: theme.colorScheme.surface,
          foregroundColor: theme.colorScheme.onSurface,
          elevation: 0,
          centerTitle: false,
        ),
        body: const Center(child: CircularProgressIndicator()),
        bottomNavigationBar: CustomBottomBar(
          currentIndex: 1,
          onTap: _onBottomNavTap,
        ),
      );
    }

    return Scaffold(
      backgroundColor: theme.scaffoldBackgroundColor,
      appBar: AppBar(
        title: Text('Analytics', style: _titleStyle),
        backgroundColor: theme.colorScheme.surface,
        foregroundColor: theme.colorScheme.onSurface,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        actions: [
          if (!_cashier)
          IconButton(
            onPressed: () => Navigator.pushNamed(context, '/expenses'),
            icon: CustomIconWidget(
              iconName: 'receipt_long',
              color: theme.colorScheme.onSurface,
              size: 22,
            ),
            tooltip: 'Expenses',
          ),
          IconButton(
            onPressed: _showReportsScreen,
            icon: CustomIconWidget(
              iconName: 'assessment',
              color: theme.colorScheme.onSurface,
              size: 22,
            ),
            tooltip: 'Reports',
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _refreshAnalytics,
        color: const Color(0xFF3498DB),
        child: CustomScrollView(
          slivers: [
            // Time Period Selector
            SliverToBoxAdapter(
              child: _cashier
                  ? const _CashierTodayBar()
                  : TimePeriodSelectorWidget(
                      periods: _periods,
                      selectedPeriod: _selectedPeriod,
                      onPeriodChanged: _onPeriodChanged,
                    ),
            ),

            if (_isCustom)
              SliverToBoxAdapter(
                child: _CustomRangeBar(
                  label: _customRange!.label,
                  onChange: _pickCustomRange,
                ),
              ),

            // Key numbers
            SliverPadding(
              padding: EdgeInsets.fromLTRB(4.w, 0, 4.w, 12),
              sliver: SliverGrid(
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  // One row of four on wide screens (web), two by two on phones.
                  crossAxisCount: MediaQuery.sizeOf(context).width >= 720 ? 4 : 2,
                  mainAxisSpacing: 10,
                  crossAxisSpacing: 10,
                  mainAxisExtent: 86,
                ),
                delegate: SliverChildBuilderDelegate(
                  (context, index) {
                    final metric = _metrics[index];
                    return MetricCardWidget(
                      title: metric['title'] as String,
                      value: metric['value'] as String,
                      subtitle: metric['subtitle'] as String?,
                      valueColor: metric['valueColor'] as Color?,
                    );
                  },
                  childCount: _metrics.length,
                ),
              ),
            ),

            // Payment Method Cards
            SliverToBoxAdapter(
              child: PaymentMethodCardsWidget(
                paymentAmounts: _paymentMethodAmounts,
              ),
            ),

            // Profit Trend Chart
            SliverToBoxAdapter(
              child: _cashier
                  ? ProfitTrendChartWidget(
                      chartData: _getProfitTrendsForPeriod(),
                      period: _periodLabel,
                      title: 'Sales trend',
                      emptyText: 'No sales yet today',
                    )
                  : ProfitTrendChartWidget(
                      chartData: _getProfitTrendsForPeriod(),
                      period: _periodLabel,
                    ),
            ),

            // Top Products Chart
            SliverToBoxAdapter(
              child: TopProductsChartWidget(
                productData: _topProducts,
              ),
            ),

            // Expense Breakdown Chart
            SliverToBoxAdapter(
              child: _cashier
                  ? const _NoExpenseAuthorityNote()
                  : ExpenseBreakdownChartWidget(
                      expenseData: _expenseData,
                    ),
            ),

            // Recent customers
            SliverToBoxAdapter(
              child: const CustomerWidget(),
            ),

            // Notes
            SliverToBoxAdapter(
              child: InsightsCardWidget(insights: _insights),
            ),

            // Bottom padding for floating action button
            SliverToBoxAdapter(
              child: SizedBox(height: 12.h),
            ),
          ],
        ),
      ),
      bottomNavigationBar: CustomBottomBar(
        currentIndex: 1, // Analytics tab is at index 1
        onTap: _onBottomNavTap,
      ),
      floatingActionButton: const CashierAssistantBubble(small: true),
    );
  }

  void _onPeriodChanged(String period) {
    if (_cashier) return;
    if (period == 'Custom') {
      _pickCustomRange();
      return;
    }
    setState(() {
      _selectedPeriod = period;
    });
    _loadAnalyticsData();
  }

  /// Asks for one day or a date range, then shows the figures for it.
  /// Cancelling keeps whatever period was showing.
  Future<void> _pickCustomRange() async {
    if (_cashier) return;
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final firstDate = DateTime(2020);
    final current = _customRange;

    final mode = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
              child: Text('Show analytics for', style: _titleStyle),
            ),
            ListTile(
              key: const Key('custom-range-day'),
              leading: const Icon(Icons.today_outlined),
              title: const Text('One day'),
              subtitle: const Text('Pick a single date'),
              onTap: () => Navigator.pop(context, 'day'),
            ),
            ListTile(
              key: const Key('custom-range-range'),
              leading: const Icon(Icons.date_range_outlined),
              title: const Text('Date range'),
              subtitle: const Text('Pick a first and last date'),
              onTap: () => Navigator.pop(context, 'range'),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (mode == null || !mounted) return;

    AnalyticsRange? picked;
    if (mode == 'day') {
      final day = await showDatePicker(
        context: context,
        initialDate: current?.start ?? today,
        firstDate: firstDate,
        lastDate: today,
        helpText: 'Pick a day',
      );
      if (day != null) picked = AnalyticsRange.day(day);
    } else {
      final range = await showDateRangePicker(
        context: context,
        firstDate: firstDate,
        lastDate: today,
        initialDateRange: current == null
            ? DateTimeRange(
                start: today.subtract(const Duration(days: 6)), end: today)
            : DateTimeRange(start: current.start, end: current.last),
        helpText: 'Pick a date range',
      );
      if (range != null) picked = AnalyticsRange(range.start, range.end);
    }
    if (picked == null || !mounted) return;

    _analyticsService.customRange = picked;
    setState(() {
      _customRange = picked;
      _selectedPeriod = 'Custom';
    });
    _loadAnalyticsData();
  }

  Future<void> _refreshAnalytics() async {
    // Refresh real data
    await _loadRealAnalyticsData();

    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Analytics updated for $_periodLabel'),
          duration: const Duration(seconds: 2),
          backgroundColor: const Color(0xFF27AE60),
        ),
      );
    }
  }

  List<Map<String, dynamic>> _getProfitTrendsForPeriod() {
    return _profitTrends;
  }

  void _onBottomNavTap(int index) {
    switch (index) {
      case 0:
        Navigator.pushReplacementNamed(context, '/products-tab');
        break;
      case 1:
        // Already on Analytics tab
        break;
      case 2:
        Navigator.pushReplacementNamed(context, '/stock-management-tab');
        break;
      case 3:
        Navigator.pushReplacementNamed(context, '/account');
        break;
    }
  }

  void _showReportsScreen() {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (context) => _buildReportsModal(),
    );
  }

  Widget _buildReportsModal() {
    final theme = Theme.of(context);
    final brightness = theme.brightness;
    final isLight = brightness == Brightness.light;

    return Container(
      height: 50.h,
      decoration: BoxDecoration(
        color: theme.colorScheme.surface,
        borderRadius: const BorderRadius.only(
          topLeft: Radius.circular(20),
          topRight: Radius.circular(20),
        ),
      ),
      child: Column(
        children: [
          Container(
            width: 12.w,
            height: 0.5.h,
            margin: EdgeInsets.only(top: 2.h),
            decoration: BoxDecoration(
              color:
                  isLight ? const Color(0xFF95A5A6) : const Color(0xFF95A5A6),
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          Padding(
            padding: EdgeInsets.all(4.w),
            child: Text(
              'Generate Reports',
              style: theme.textTheme.titleLarge?.copyWith(
                fontWeight: FontWeight.w600,
                color: theme.colorScheme.onSurface,
              ),
            ),
          ),
          Expanded(
            child: ListView(
              padding: EdgeInsets.symmetric(horizontal: 4.w),
              children: [
                _buildReportOption(
                  _cashier ? "Today's Sales Report" : 'Sales Report',
                  _cashier
                      ? 'Revenue, payments and top products for today'
                      : 'Detailed sales analysis and trends',
                  'bar_chart',
                  () => _generateReport('Sales'),
                ),
                if (_cashier)
                  Padding(
                    padding: EdgeInsets.symmetric(horizontal: 2.w, vertical: 1.h),
                    child: Text(
                      'Other reports are for your manager or the store owner.',
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: const Color(0xFF7F8C8D),
                      ),
                    ),
                  ),
                if (!_cashier) ...[
                _buildReportOption(
                  'Profit & Loss Report',
                  'Complete financial overview',
                  'account_balance',
                  () => _generateReport('P&L'),
                ),
                _buildReportOption(
                  'Inventory Report',
                  'Stock levels and movement analysis',
                  'inventory',
                  () => _generateReport('Inventory'),
                ),
                _buildReportOption(
                  'Customer Analysis',
                  'Customer behavior and preferences',
                  'people',
                  () => _generateReport('Customer'),
                ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildReportOption(
      String title, String description, String iconName, VoidCallback onTap) {
    final theme = Theme.of(context);
    final brightness = theme.brightness;
    final isLight = brightness == Brightness.light;

    return Container(
      margin: EdgeInsets.only(bottom: 2.h),
      child: ListTile(
        leading: Container(
          width: 12.w,
          height: 12.w,
          decoration: BoxDecoration(
            color: const Color(0xFF3498DB).withValues(alpha: 0.1),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Center(
            child: CustomIconWidget(
              iconName: iconName,
              color: const Color(0xFF3498DB),
              size: 24,
            ),
          ),
        ),
        title: Text(
          title,
          style: theme.textTheme.titleSmall?.copyWith(
            fontWeight: FontWeight.w600,
            color: theme.colorScheme.onSurface,
          ),
        ),
        subtitle: Text(
          description,
          style: theme.textTheme.bodySmall?.copyWith(
            color: isLight ? const Color(0xFF7F8C8D) : const Color(0xFFBDC3C7),
          ),
        ),
        trailing: CustomIconWidget(
          iconName: 'download',
          color: const Color(0xFF3498DB),
          size: 20,
        ),
        onTap: onTap,
      ),
    );
  }

  /// Builds the report, shows it on screen first, and saves it (CSV) only
  /// when the manager or owner taps Download in the preview.
  Future<void> _generateReport(String reportType) async {
    Navigator.pop(context);

    try {
      // Generate report content based on type
      String reportContent;
      String fileName;
      const extension = 'csv';

      // A cashier's only report is today's sales.
      if (_cashier && reportType != 'Sales') {
        throw Exception('Only today\'s sales report is available to a cashier.');
      }
      switch (reportType) {
        case 'Sales':
          reportContent = await _generateSalesReport();
          fileName =
              'sales_report_${_periodFileTag}_${DateTime.now().millisecondsSinceEpoch}';
          break;
        case 'P&L':
          reportContent = await _generateProfitLossReport();
          fileName =
              'profit_loss_report_${_periodFileTag}_${DateTime.now().millisecondsSinceEpoch}';
          break;
        case 'Inventory':
          reportContent = await _generateInventoryReport();
          fileName =
              'inventory_report_${DateTime.now().millisecondsSinceEpoch}';
          break;
        case 'Customer':
          reportContent = await _generateCustomerReport();
          fileName =
              'customer_report_${_periodFileTag}_${DateTime.now().millisecondsSinceEpoch}';
          break;
        default:
          throw Exception('Unknown report type: $reportType');
      }

      if (!mounted) return;
      String? savedPath;
      Future<String?> save() async {
        savedPath = await FileService.saveReportToFile(
          reportContent,
          fileName,
          extension,
        );
        final path = savedPath;
        if (path == null) return null;
        final isAppPrivate = path.contains('app_flutter');
        return '$reportType report saved${isAppPrivate ? ' in app storage' : ' in your Downloads folder'}.';
      }

      await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => ReportPreviewScreen(
          content: reportContent,
          fileName: '$fileName.$extension',
          onDownload: save,
          onShare: kIsWeb
              ? null
              : () async {
                  if (savedPath == null) await save();
                  final path = savedPath;
                  if (path != null) await FileService.shareFile(path, '$reportType Report');
                },
        ),
      ));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Failed to generate report: $e'),
          backgroundColor: const Color(0xFFE74C3C),
        ),
      );
    }
  }

  Future<String> _generateSalesReport() async {
    final buffer = StringBuffer();

    // Header
    buffer.writeln('SALES REPORT');
    buffer.writeln('Period: $_periodLabel');
    buffer.writeln('Generated: ${DateTime.now()}');
    buffer.writeln('');

    // Summary metrics
    final revenue =
        await _analyticsService.getRevenueForPeriod(_selectedPeriod);
    final transactionCount =
        await _analyticsService.getTransactionCountForPeriod(_selectedPeriod);
    final cashier = _cashier;
    final profit = cashier ? 0.0 : await _analyticsService.getProfitForPeriod(_selectedPeriod);

    buffer.writeln('SUMMARY:');
    buffer.writeln('Total Revenue: ₱${revenue.toStringAsFixed(2)}');
    buffer.writeln('Total Transactions: $transactionCount');
    if (!cashier) buffer.writeln('Total Profit: ₱${profit.toStringAsFixed(2)}');
    buffer.writeln('');

    if (cashier) {
      final payments = await _analyticsService
          .getPaymentMethodAmountsForPeriod(_selectedPeriod);
      buffer.writeln('PAYMENTS:');
      buffer.writeln('Method,Amount');
      payments.forEach((method, amount) {
        buffer.writeln('"$method","₱${amount.toStringAsFixed(2)}"');
      });
      buffer.writeln('');
    }

    // Top products
    final topProducts =
        await _analyticsService.getTopProductsForPeriod(_selectedPeriod);
    buffer.writeln('TOP PRODUCTS:');
    buffer.writeln('Product Name,Quantity Sold');
    for (final product in topProducts) {
      buffer.writeln('"${product['name']}","${product['quantity']}"');
    }
    buffer.writeln('');

    // Profit trends (sales trends for a cashier, who doesn't see profit)
    final profitTrends = cashier
        ? await _analyticsService.getSalesTrendsForPeriod(_selectedPeriod)
        : await _analyticsService.getProfitTrendsForPeriod(_selectedPeriod);
    buffer.writeln(cashier ? 'SALES TRENDS:' : 'PROFIT TRENDS:');
    buffer.writeln(cashier ? 'Period,Sales Amount' : 'Period,Profit Amount');
    for (final trend in profitTrends) {
      buffer.writeln(
          '"${trend['label']}","₱${(trend['value'] as double).toStringAsFixed(2)}"');
    }

    return buffer.toString();
  }

  Future<String> _generateProfitLossReport() async {
    final buffer = StringBuffer();

    // Header
    buffer.writeln('PROFIT & LOSS REPORT');
    buffer.writeln('Period: $_periodLabel');
    buffer.writeln('Generated: ${DateTime.now()}');
    buffer.writeln('');

    // Financial summary
    final revenue =
        await _analyticsService.getRevenueForPeriod(_selectedPeriod);
    final profit = await _analyticsService.getProfitForPeriod(_selectedPeriod);
    final expenses =
        await _analyticsService.getExpensesForPeriod(_selectedPeriod);
    final netIncome =
        await _analyticsService.getNetIncomeForPeriod(_selectedPeriod);
    final profitMargin =
        await _analyticsService.getProfitMarginForPeriod(_selectedPeriod);

    buffer.writeln('FINANCIAL SUMMARY:');
    buffer.writeln('Total Revenue: ₱${revenue.toStringAsFixed(2)}');
    buffer.writeln('Total Expenses: ₱${expenses.toStringAsFixed(2)}');
    buffer.writeln('Gross Profit: ₱${profit.toStringAsFixed(2)}');
    buffer.writeln('Net Income: ₱${netIncome.toStringAsFixed(2)}');
    buffer.writeln('Profit Margin: ${profitMargin.toStringAsFixed(1)}%');
    buffer.writeln('');

    // Expense breakdown
    final expenseCategories =
        await _analyticsService.getExpensesByCategoryForPeriod(_selectedPeriod);
    buffer.writeln('EXPENSE BREAKDOWN:');
    buffer.writeln('Category,Amount');
    expenseCategories.forEach((category, amount) {
      buffer.writeln(
          '"${category.replaceAll(',', ';')}","₱${amount.toStringAsFixed(2)}"');
    });

    return buffer.toString();
  }

  Future<String> _generateInventoryReport() async {
    final buffer = StringBuffer();

    // Header
    buffer.writeln('INVENTORY REPORT');
    buffer.writeln('Generated: ${DateTime.now()}');
    buffer.writeln('');

    // Get all products from product service
    final productService = ProductService();
    final products = await productService.getAllProducts();

    buffer.writeln('PRODUCT INVENTORY:');
    buffer.writeln(
        'Product Name,Category,Current Stock,Cost Price,Selling Price,Total Value');

    double totalValue = 0;
    for (final product in products) {
      final productValue = product.sellingPrice * product.stock;
      totalValue += productValue;

      buffer.writeln(
          '"${product.name.replaceAll('"', '""')}","${product.category}","${product.stock}","₱${product.costPrice.toStringAsFixed(2)}","₱${product.sellingPrice.toStringAsFixed(2)}","₱${productValue.toStringAsFixed(2)}"');
    }

    buffer.writeln('');
    buffer.writeln('SUMMARY:');
    buffer.writeln('Total Products: ${products.length}');
    buffer.writeln('Total Inventory Value: ₱${totalValue.toStringAsFixed(2)}');

    // Low stock items
    final lowStockProducts = products.where((p) => p.stock <= 10).toList();
    if (lowStockProducts.isNotEmpty) {
      buffer.writeln('');
      buffer.writeln('LOW STOCK ITEMS (≤10 units):');
      buffer.writeln('Product Name,Current Stock');
      for (final product in lowStockProducts) {
        buffer.writeln(
            '"${product.name.replaceAll('"', '""')}","${product.stock}"');
      }
    }

    return buffer.toString();
  }

  Future<String> _generateCustomerReport() async {
    final buffer = StringBuffer();

    // Header
    buffer.writeln('CUSTOMER ANALYSIS REPORT');
    buffer.writeln('Period: $_periodLabel');
    buffer.writeln('Generated: ${DateTime.now()}');
    buffer.writeln('');

    // Transaction analysis
    final transactionCount =
        await _analyticsService.getTransactionCountForPeriod(_selectedPeriod);
    final revenue =
        await _analyticsService.getRevenueForPeriod(_selectedPeriod);

    buffer.writeln('TRANSACTION ANALYSIS:');
    buffer.writeln('Total Transactions: $transactionCount');
    buffer.writeln('Total Revenue: ₱${revenue.toStringAsFixed(2)}');

    if (transactionCount > 0) {
      final avgTransactionValue = revenue / transactionCount;
      buffer.writeln(
          'Average Transaction Value: ₱${avgTransactionValue.toStringAsFixed(2)}');
    }

    buffer.writeln('');
    buffer.writeln(
        'NOTE: Detailed customer data requires additional customer management features.');
    buffer.writeln('This report provides basic transaction analysis.');

    return buffer.toString();
  }
}

/// Shows the picked days under the period tabs, with a way to change them.
class _CustomRangeBar extends StatelessWidget {
  const _CustomRangeBar({required this.label, required this.onChange});

  final String label;
  final VoidCallback onChange;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(4.w, 0, 4.w, 10),
      child: Row(
        children: [
          const Icon(Icons.event_outlined,
              size: 18, color: AppTheme.textSecondaryLight),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              label,
              key: const Key('custom-range-label'),
              style: GoogleFonts.inter(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: AppTheme.textPrimaryLight,
              ),
            ),
          ),
          TextButton(
            key: const Key('custom-range-change'),
            onPressed: onChange,
            child: const Text('Change'),
          ),
        ],
      ),
    );
  }
}

/// Shown to a cashier in place of the period buttons.
class _CashierTodayBar extends StatelessWidget {
  const _CashierTodayBar();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(4.w, 12, 4.w, 12),
      child: Row(
        children: [
          const Icon(Icons.today_outlined, size: 18, color: Color(0xFF3498DB)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              'Today. Other days are for your manager or the owner.',
              style: GoogleFonts.inter(fontSize: 13, color: AppTheme.textSecondaryLight),
            ),
          ),
        ],
      ),
    );
  }
}

/// Shown to a cashier where managers see the expense breakdown.
class _NoExpenseAuthorityNote extends StatelessWidget {
  const _NoExpenseAuthorityNote();

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: EdgeInsets.fromLTRB(4.w, 0, 4.w, 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppTheme.dividerLight),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.lock_outline, size: 20, color: Color(0xFF7F8C8D)),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              "Expenses: a cashier doesn't have the authority to record an "
              'expense. Ask your manager or the store owner to record it.',
              style: GoogleFonts.inter(fontSize: 13, height: 1.4, color: AppTheme.textPrimaryLight),
            ),
          ),
        ],
      ),
    );
  }
}
