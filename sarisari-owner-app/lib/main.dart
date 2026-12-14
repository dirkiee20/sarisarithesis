import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'core/crash_reporter.dart';
import 'core/push_service.dart';
import 'core/responsive.dart';
import 'routes/app_routes.dart';
import 'theme/owner_theme.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  // Crashes go to System Health so the team can fix them.
  CrashReporter.install();
  SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
  ]);
  runApp(const SariSariOwnerApp());
  // Phone notifications, when this build has the Firebase settings.
  PushService.instance.start(SariSariOwnerApp.navigatorKey);
}

class SariSariOwnerApp extends StatelessWidget {
  const SariSariOwnerApp({super.key});

  static final GlobalKey<NavigatorState> navigatorKey = GlobalKey<NavigatorState>();
  static final ShellRouteObserver routeObserver = ShellRouteObserver();

  @override
  Widget build(BuildContext context) {
    return ResponsiveSizer(
      builder: (context, orientation, deviceType) => MaterialApp(
        title: 'SariSari Pro — Owner',
        debugShowCheckedModeBanner: false,
        theme: OwnerTheme.theme,
        navigatorKey: navigatorKey,
        navigatorObservers: [routeObserver],
        scrollBehavior: const AppScrollBehavior(),
        builder: (context, child) => AppShell(
          navigatorKey: navigatorKey,
          observer: routeObserver,
          title: 'SariSari Pro',
          subtitle: 'Owner',
          accent: OwnerTheme.primary,
          logo: Container(
            decoration: BoxDecoration(
              gradient: OwnerTheme.primaryGradient,
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(Icons.storefront_rounded, color: Colors.white, size: 20),
          ),
          noNavRoutes: AppRoutes.withoutSideNav,
          destinations: AppRoutes.sideNav,
          moreDestinations: AppRoutes.sideNavMore,
          child: child!,
        ),
        initialRoute: AppRoutes.initial,
        routes: AppRoutes.routes,
      ),
    );
  }
}
