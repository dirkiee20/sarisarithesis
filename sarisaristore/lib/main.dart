import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/responsive.dart';
import '../widgets/online_only_gate.dart';

import '../core/app_export.dart';
import '../widgets/custom_error_widget.dart';
import '../data/database/database_initializer.dart';
import '../services/demo_mode_service.dart';
import '../core/staff_role.dart';
import '../services/app_alerts.dart';
import '../services/app_settings.dart';
import '../services/crash_reporter.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Crashes go to System Health so the team can fix them.
  CrashReporter.install();

  // The browser keeps no database between visits (it works online only),
  // so start the server sync from the beginning on every page load.
  if (kIsWeb) await _forgetSyncProgress();

  // Which screens this person may open (cashier, manager or owner).
  await StaffRole.load();

  // Initialize database
  try {
    final dbInitializer = DatabaseInitializer();
    await dbInitializer.initialize();
  } catch (e) {
    debugPrint('Error initializing database: $e');
  }

  // Text size, bold text and alert choices saved on this device.
  await AppSettings.instance.load();
  AppAlerts.instance.navigatorKey = MyApp.navigatorKey;

  bool _hasShownError = false;

  // 🚨 CRITICAL: Custom error handling - DO NOT REMOVE
  ErrorWidget.builder = (FlutterErrorDetails details) {
    if (!_hasShownError) {
      _hasShownError = true;

      // Reset flag after 3 seconds to allow error widget on new screens
      Future.delayed(Duration(seconds: 5), () {
        _hasShownError = false;
      });

      return CustomErrorWidget(
        errorDetails: details,
      );
    }
    return SizedBox.shrink();
  };

  // 🚨 CRITICAL: Device orientation lock - DO NOT REMOVE
  Future.wait([
    SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp])
  ]).then((value) {
    runApp(MyApp());
  });
}

Future<void> _forgetSyncProgress() async {
  try {
    final prefs = await SharedPreferences.getInstance();
    for (final key in prefs.getKeys().toList()) {
      if (key.startsWith('live_cursor_') || key == 'live_stock_branch') {
        await prefs.remove(key);
      }
    }
  } catch (e) {
    debugPrint('Could not reset sync progress: $e');
  }
}

class MyApp extends StatefulWidget {
  static final GlobalKey<NavigatorState> navigatorKey = GlobalKey<NavigatorState>();
  static final ShellRouteObserver routeObserver = ShellRouteObserver();

  @override
  State<MyApp> createState() => _MyAppState();
}

class _MyAppState extends State<MyApp> {
  final DemoModeService _demoModeService = DemoModeService();
  late final Listenable _appLook = Listenable.merge([_demoModeService, AppSettings.instance]);

  @override
  Widget build(BuildContext context) {
    return ResponsiveSizer(builder: (context, orientation, screenType) {
      return ListenableBuilder(
        listenable: _appLook,
        builder: (context, child) {
          return MaterialApp(
            title:
                'sarisari_pro${_demoModeService.isDemoMode ? " (Demo)" : ""}',
            theme: AppTheme.lightTheme,
            darkTheme: AppTheme.darkTheme,
            themeMode: ThemeMode.light,
            // 🚨 CRITICAL: NEVER REMOVE OR MODIFY
            builder: (context, child) {
              return MediaQuery(
                // The phone's own text size is ignored (layouts are fixed);
                // Account > Appearance sets it instead.
                data: MediaQuery.of(context).copyWith(
                  textScaler: TextScaler.linear(AppSettings.instance.textScale),
                  boldText: AppSettings.instance.boldText,
                ),
                child: OnlineOnlyGate(
                  child: ListenableBuilder(
                    listenable: Listenable.merge([StaffRole.current,StaffRole.revision]),
                    builder: (context, _) => AppShell(
                      navigatorKey: MyApp.navigatorKey,
                      observer: MyApp.routeObserver,
                      title: 'RetailPro',
                      subtitle: StaffRole.label,
                      accent: const Color(0xFF2C3E50),
                      logo: ClipRRect(
                        borderRadius: BorderRadius.circular(10),
                        child: Image.asset('assets/images/app_logo.png', fit: BoxFit.cover),
                      ),
                      noNavRoutes: AppRoutes.withoutSideNav,
                      destinations: AppRoutes.sideNavFor(StaffRole.canManage),
                      moreDestinations: AppRoutes.sideNavMoreFor(StaffRole.canManage),
                      child: child!,
                    ),
                  ),
                ),
              );
            },
            // 🚨 END CRITICAL SECTION
            navigatorKey: MyApp.navigatorKey,
            scaffoldMessengerKey: AppAlerts.messengerKey,
            navigatorObservers: [MyApp.routeObserver],
            scrollBehavior: const AppScrollBehavior(),
            debugShowCheckedModeBanner: false,
            routes: AppRoutes.routes,
            initialRoute: AppRoutes.initial,
          );
        },
      );
    });
  }
}
