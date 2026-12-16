import 'package:flutter/material.dart';
import '../core/responsive.dart';
import '../presentation/splash_screen/splash_screen.dart';
import '../presentation/login_screen/login_screen.dart';
import '../presentation/register_screen/register_screen.dart';
import '../presentation/onboarding_screen/onboarding_screen.dart';
import '../presentation/products_tab/products.dart';
import '../presentation/add_product_screen/add_product_screen.dart';
import '../presentation/edit_product_screen/edit_product_screen.dart';
import '../presentation/stock_management_tab/stock_management_tab.dart';
import '../presentation/analytics_tab/analytics_tab.dart';
import '../presentation/assistant/cashier_assistant_screen.dart';
import '../presentation/checkout_screen/checkout_screen.dart';
import '../presentation/expenses_screen/expenses_screen.dart';
import '../presentation/account_screen/account_screen.dart';
import '../presentation/shift/shift_screen.dart';
import '../presentation/customers/customers_screen.dart';
import '../core/cart_handoff.dart';
import '../presentation/utang/utang_screen.dart';
import '../presentation/receipt/receipt_screen.dart';
import '../presentation/sales_history/sales_history_screen.dart';
import '../presentation/shift/branch_shifts_screen.dart';
import '../core/staff_role.dart';
import '../widgets/manager_only.dart';
import '../presentation/settings/about_screen.dart';
import '../presentation/settings/appearance_settings_screen.dart';
import '../presentation/settings/help_center_screen.dart';
import '../presentation/settings/notifications_settings_screen.dart';

class AppRoutes {
  static const String initial = '/';
  static const String splash = '/splash';
  static const String login = '/login';
  static const String register = '/register';
  static const String onboarding = '/onboarding';
  static const String productsTab = '/products-tab';
  static const String addProduct = '/add-product-screen';
  static const String editProduct = '/edit-product';
  static const String stockManagementTab = '/stock-management-tab';
  static const String analyticsTab = '/analytics-tab';
  static const String cashierAssistant = '/cashier-assistant';
  static const String checkout = '/checkout';
  static const String expenses = '/expenses';
  static const String account = '/account';
  static const String customers = '/customers';
  static const String shift = '/shift';
  static const String utang = '/utang';
  static const String sales = '/sales';
  static const String receipt = '/receipt';
  static const String branchShifts = '/branch-shifts';
  static const String notificationSettings = '/settings/notifications';
  static const String appearanceSettings = '/settings/appearance';
  static const String helpCenter = '/help-center';
  static const String about = '/about';

  /// Pages for managers and the owner only, with what each is called.
  static const Map<String, String> managerOnly = {
    addProduct: 'Adding products',
    editProduct: 'Editing products',
    expenses: 'Expenses',
    branchShifts: 'Branch shifts',
  };

  static Map<String, WidgetBuilder> routes = _framed(_guarded({
    initial: (context) => const SplashScreen(),
    splash: (context) => const SplashScreen(),
    login: (context) => const LoginScreen(),
    register: (context) => const RegisterScreen(),
    onboarding: (context) => const OnboardingScreen(),
    productsTab: (context) => const ProductsTab(),
    addProduct: (context) {
      final args = ModalRoute.of(context)?.settings.arguments;
      return AddProductScreen(scannedBarcode: args is Map ? args['barcode'] as String? : null);
    },
    stockManagementTab: (context) => const StockManagementTab(),
    analyticsTab: (context) => const AnalyticsTab(),
    cashierAssistant: (context) => const CashierAssistantScreen(),
    expenses: (context) => const ExpensesScreen(),
    account: (context) => const AccountScreen(),
    shift: (context) => const ShiftScreen(),
    customers: (context) {
      final args = ModalRoute.of(context)?.settings.arguments;
      return CustomersScreen(initialQuery: args is String ? args : '');
    },
    utang: (context) => const UtangScreen(),
    sales: (context) => const SalesHistoryScreen(),
    branchShifts: (context) => const BranchShiftsScreen(),
    notificationSettings: (context) => const NotificationsSettingsScreen(),
    appearanceSettings: (context) => const AppearanceSettingsScreen(),
    helpCenter: (context) => const HelpCenterScreen(),
    about: (context) => const AboutScreen(),
    receipt: (context) {
      final args = ModalRoute.of(context)?.settings.arguments;
      final id = args is Map ? args['transactionId'] : args;
      if (id is! int) return const SalesHistoryScreen();
      return ReceiptScreen(
        transactionId: id,
        justSold: args is Map && args['justSold'] == true,
      );
    },
    editProduct: (context) {
      final product =
          ModalRoute.of(context)?.settings.arguments as Map<String, dynamic>?;
      if (product == null) return const ProductsTab();
      return EditProductScreen(product: product);
    },
    checkout: (context) {
      final args = ModalRoute.of(context)?.settings.arguments;
      if (args is Map<String, dynamic>) {
        // A product map passed directly (with an id and a name) is a one-product sale.
        final product = args['product'] as Map<String, dynamic>? ??
            (args.containsKey('id') && args.containsKey('name') ? args : null);
        final cartOnly = args['cartOnly'] as bool? ?? false;
        final cartItems = args['cartItems'] as List<Map<String, dynamic>>?;
        final customer = args['customer'];
        return CheckoutScreen(
          product: product,
          cartOnly: cartOnly,
          cartItems: cartItems,
          customer: customer is CheckoutCustomer ? customer : null,
        );
      }
      return const CheckoutScreen(cartOnly: true);
    },
  }));

  /// A cashier who opens a manager page sees a notice instead.
  static Map<String, WidgetBuilder> _guarded(Map<String, WidgetBuilder> builders) {
    return builders.map((name, builder) {
      if ({productsTab, stockManagementTab, analyticsTab, account, sales, cashierAssistant, shift, receipt, customers, utang}.contains(name)) {
        return MapEntry(name, (context) => ListenableBuilder(
          listenable: Listenable.merge([StaffRole.current, StaffRole.revision]),
          builder: (context, _) {
            // Rebuild controls without losing the current cart. Discard sensitive
            // report data immediately when the access level changes.
            if ((name == stockManagementTab && StaffRole.isCashier) ||
                (StaffRole.isInventory && !{productsTab,stockManagementTab,account}.contains(name))) {
              return const Scaffold(body: Center(child: Text('Unavailable for this role.')));
            }
            if (name == productsTab) return ProductsTab();
            if (name == stockManagementTab) return StockManagementTab();
            return KeyedSubtree(
              key: ValueKey((StaffRole.role, StaffRole.revision.value)),
              child: builder(context),
            );
          },
        ));
      }
      final what = name==checkout?'Checkout':managerOnly[name];
      if (what == null) return MapEntry(name, builder);
      return MapEntry(name, (context) => ManagerOnly(what: what,feature:name==checkout?'checkout':name==expenses?'expenses':name==branchShifts?null:'products', child: builder(context)));
    });
  }

  // ── Wide screens (web) ───────────────────────────────

  /// Widest each page gets on a desktop. Sign-in and forms stay narrow;
  /// pages not listed fill the space next to the side menu.
  static const Map<String, double> _maxWidths = {
    initial: 480,
    splash: 480,
    login: 520,
    register: 640,
    onboarding: 640,
    addProduct: 760,
    editProduct: 760,
    account: 860,
    checkout: 960,
    expenses: 1040,
    shift: 860,
    customers: 860,
    sales: 860,
    branchShifts: 960,
    receipt: 640,
    cashierAssistant: 860,
    notificationSettings: 760,
    appearanceSettings: 760,
    helpCenter: 760,
    about: 760,
  };

  static Map<String, WidgetBuilder> _framed(Map<String, WidgetBuilder> builders) {
    return builders.map((name, builder) {
      final maxWidth = _maxWidths[name];
      if (maxWidth == null) return MapEntry(name, builder);
      // Sign-in pages have a dark full-page background; carry it to the edges.
      final backdrop = (name == login || name == register)
          ? const BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [Color(0xFF1E293B), Color(0xFF0F172A)],
              ),
            )
          : null;
      // Sign-in pages draw their own desktop layout on a wide screen.
      final ownDesktopLayout = {login}.contains(name);
      return MapEntry(
          name,
          (context) => ownDesktopLayout && useDesktopSignIn(context)
              ? builder(context)
              : PageFrame(maxWidth: maxWidth, backdrop: backdrop, child: builder(context)));
    });
  }

  /// Pages without the side menu.
  static const Set<String> withoutSideNav = {initial, splash, login, register, onboarding};

  /// The side menu on wide screens: the bottom bar's tabs ...
  static const List<ShellDestination> sideNav = [
    ShellDestination(
        label: 'Products',
        icon: Icons.inventory_2_outlined,
        activeIcon: Icons.inventory_2,
        route: productsTab,
        alsoFor: {addProduct, editProduct, checkout}),
    ShellDestination(
        label: 'Analytics',
        icon: Icons.analytics_outlined,
        activeIcon: Icons.analytics,
        route: analyticsTab),
    ShellDestination(
        label: 'Stock',
        icon: Icons.warehouse_outlined,
        activeIcon: Icons.warehouse,
        route: stockManagementTab),
    ShellDestination(
        label: 'Account',
        icon: Icons.person_outline_rounded,
        activeIcon: Icons.person_rounded,
        route: account,
        alsoFor: {notificationSettings, appearanceSettings, helpCenter, about}),
  ];

  /// The side menu for this person: a cashier has no Analytics, Stock,
  /// Expenses or branch shifts.
  static List<ShellDestination> sideNavFor(bool canManage) => canManage
      ? sideNav
      : sideNav.where((d) => d.route != (StaffRole.isInventory ? analyticsTab : stockManagementTab) && !managerOnly.containsKey(d.route)).toList();

  static List<ShellDestination> sideNavMoreFor(bool canManage) =>
    StaffRole.isInventory ? [] : sideNavMore.where((d)=>d.route==expenses?StaffRole.allows('expenses'):canManage||!managerOnly.containsKey(d.route)).toList();

  /// ... and the pages Account and Analytics open.
  static const List<ShellDestination> sideNavMore = [
    ShellDestination(
        label: 'Shift',
        icon: Icons.schedule_outlined,
        activeIcon: Icons.schedule_rounded,
        route: shift,
        replace: false),
    ShellDestination(
        label: 'Branch shifts',
        icon: Icons.groups_outlined,
        activeIcon: Icons.groups_rounded,
        route: branchShifts,
        replace: false),
    ShellDestination(
        label: 'Utang',
        icon: Icons.menu_book_outlined,
        activeIcon: Icons.menu_book_rounded,
        route: utang,
        replace: false),
    ShellDestination(
        label: 'Customers',
        icon: Icons.people_alt_outlined,
        activeIcon: Icons.people_alt_rounded,
        route: customers,
        replace: false),
    ShellDestination(
        label: 'Sales',
        icon: Icons.point_of_sale_outlined,
        activeIcon: Icons.point_of_sale_rounded,
        route: sales,
        replace: false,
        alsoFor: {receipt}),
    ShellDestination(
        label: 'Expenses',
        icon: Icons.receipt_long_outlined,
        activeIcon: Icons.receipt_long_rounded,
        route: expenses,
        replace: false),
    ShellDestination(
        label: 'Assistant',
        icon: Icons.smart_toy_outlined,
        activeIcon: Icons.smart_toy_rounded,
        route: cashierAssistant,
        replace: false),
  ];
}
