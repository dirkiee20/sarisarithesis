import 'package:flutter/material.dart';
import '../core/responsive.dart';
import '../theme/owner_theme.dart';
import '../screens/splash/splash_screen.dart';
import '../screens/login/login_screen.dart';
import '../screens/register/register_screen.dart';
import '../screens/dashboard/dashboard_screen.dart';
import '../screens/assistant/assistant_screen.dart';
import '../screens/analytics/analytics_screen.dart';
import '../screens/products/products_screen.dart';
import '../screens/staff/staff_screen.dart';
import '../screens/staff/add_staff_screen.dart';
import '../screens/expenses/expenses_screen.dart';
import '../screens/expenses/add_expense_screen.dart';
import '../screens/reports/reports_screen.dart';
import '../screens/account/account_screen.dart';
import '../screens/branches/branches_screen.dart';
import '../screens/billing/billing_screen.dart';
import '../screens/shifts/shifts_screen.dart';
import '../screens/utang/receivables_screen.dart';
import '../screens/tax/tax_settings_screen.dart';
import '../screens/tax/tax_estimate_screen.dart';
import '../screens/notifications/notifications_screen.dart';
import '../screens/support/support_screen.dart';

class AppRoutes {
  static const String initial = '/';
  static const String login = '/login';
  static const String register = '/register';
  static const String dashboard = '/dashboard';
  static const String assistant = '/assistant';
  static const String analytics = '/analytics';
  static const String products = '/products';
  static const String staff = '/staff';
  static const String addStaff = '/staff/add';
  static const String expenses = '/expenses';
  static const String addExpense = '/expenses/add';
  static const String reports = '/reports';
  static const String account = '/account';
  static const String branches = '/branches';
  static const String billing = '/billing';
  static const String plans = '/billing/plans';
  static const String shifts = '/shifts';
  static const String utang = '/utang';
  static const String tax = '/tax';
  static const String taxEstimate = '/tax/estimate';
  static const String notifications = '/notifications';
  static const String support = '/support';

  static Map<String, WidgetBuilder> routes = _framed({
    initial: (_) => const SplashScreen(),
    login: (_) => const LoginScreen(),
    register: (_) => const RegisterScreen(),
    dashboard: (_) => const DashboardScreen(),
    assistant: (_) => const AssistantScreen(),
    analytics: (_) => const AnalyticsScreen(),
    products: (_) => const ProductsScreen(),
    staff: (_) => const StaffScreen(),
    addStaff: (_) => const AddStaffScreen(),
    expenses: (_) => const ExpensesScreen(),
    addExpense: (_) => const AddExpenseScreen(),
    reports: (_) => const ReportsScreen(),
    account: (_) => const AccountScreen(),
    branches: (_) => const BranchesScreen(),
    billing: (context) => BillingScreen(
          payTier: ModalRoute.of(context)?.settings.arguments as String?,
        ),
    plans: (_) => const BillingScreen(openPlans: true),
    shifts: (_) => const ShiftsScreen(),
    utang: (_) => const ReceivablesScreen(),
    tax: (_) => const TaxSettingsScreen(),
    taxEstimate: (_) => const TaxEstimateScreen(),
    notifications: (_) => const NotificationsScreen(),
    support: (_) => const SupportScreen(),
  });

  // ── Wide screens (web) ───────────────────────────────

  /// Widest each page gets on a desktop. Sign-in and forms stay narrow;
  /// pages not listed fill the space next to the side menu.
  static const Map<String, double> _maxWidths = {
    initial: 480,
    login: 520,
    register: 640,
    addStaff: 720,
    addExpense: 720,
    account: 860,
    billing: 1080,
    plans: 1080,
    tax: 760,
    taxEstimate: 760,
    notifications: 760,
    support: 860,
  };

  static Map<String, WidgetBuilder> _framed(Map<String, WidgetBuilder> builders) {
    return builders.map((name, builder) {
      final maxWidth = _maxWidths[name];
      if (maxWidth == null) return MapEntry(name, builder);
      // Sign-in pages have a dark full-page background; carry it to the edges.
      final backdrop = withoutSideNav.contains(name)
          ? const BoxDecoration(gradient: OwnerTheme.headerGradient)
          : null;
      // Sign-in pages draw their own desktop layout on a wide screen.
      final ownDesktopLayout = {login, register}.contains(name);
      return MapEntry(
          name,
          (context) => ownDesktopLayout && useDesktopSignIn(context)
              ? builder(context)
              : PageFrame(maxWidth: maxWidth, backdrop: backdrop, child: builder(context)));
    });
  }

  /// Pages without the side menu.
  static const Set<String> withoutSideNav = {initial, login, register};

  /// The side menu on wide screens: the bottom bar's tabs ...
  static const List<ShellDestination> sideNav = [
    ShellDestination(
        label: 'Home',
        icon: Icons.dashboard_outlined,
        activeIcon: Icons.dashboard_rounded,
        route: dashboard),
    ShellDestination(
        label: 'Analytics',
        icon: Icons.analytics_outlined,
        activeIcon: Icons.analytics_rounded,
        route: analytics),
    ShellDestination(
        label: 'Products',
        icon: Icons.inventory_2_outlined,
        activeIcon: Icons.inventory_2_rounded,
        route: products),
    ShellDestination(
        label: 'Staff',
        icon: Icons.people_outline_rounded,
        activeIcon: Icons.people_rounded,
        route: staff,
        alsoFor: {addStaff}),
    ShellDestination(
        label: 'Account',
        icon: Icons.person_outline_rounded,
        activeIcon: Icons.person_rounded,
        route: account,
        alsoFor: {billing, plans, tax, taxEstimate}),
  ];

  /// ... and the pages the dashboard's quick actions and Account open.
  static const List<ShellDestination> sideNavMore = [
    ShellDestination(
        label: 'Expenses',
        icon: Icons.receipt_long_outlined,
        activeIcon: Icons.receipt_long_rounded,
        route: expenses,
        alsoFor: {addExpense}),
    ShellDestination(
        label: 'Reports',
        icon: Icons.bar_chart_outlined,
        activeIcon: Icons.bar_chart_rounded,
        route: reports),
    ShellDestination(
        label: 'Shifts',
        icon: Icons.schedule_outlined,
        activeIcon: Icons.schedule_rounded,
        route: shifts,
        replace: false),
    ShellDestination(
        label: 'Utang',
        icon: Icons.menu_book_outlined,
        activeIcon: Icons.menu_book_rounded,
        route: utang,
        replace: false),
    ShellDestination(
        label: 'Notifications',
        icon: Icons.notifications_none_rounded,
        activeIcon: Icons.notifications_rounded,
        route: notifications,
        replace: false),
    ShellDestination(
        label: 'Help & support',
        icon: Icons.support_agent_outlined,
        activeIcon: Icons.support_agent_rounded,
        route: support,
        replace: false),
    ShellDestination(
        label: 'Branches',
        icon: Icons.store_mall_directory_outlined,
        activeIcon: Icons.store_mall_directory_rounded,
        route: branches,
        replace: false),
  ];
}
