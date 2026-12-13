import 'dart:math' as math;

import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform, kIsWeb;
import 'package:flutter/gestures.dart' show PointerDeviceKind;
import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';

/// Screen widths where the layout changes.
class Breakpoints {
  Breakpoints._();

  /// From this window width the app shows a side menu instead of the
  /// bottom bar (desktop browsers, big tablets in a browser).
  static const double sideNav = 900;

  /// Sizer's .w, .h and .sp stop growing past a large phone, so text and
  /// spacing stay phone-sized on a desktop instead of tripling.
  static const double sizingWidth = 480;
  static const double sizingHeight = 960;

  /// Widest the page content gets next to the side menu.
  static const double content = 1280;

  /// Two columns of cards from this content width.
  static const double twoColumns = 720;

  /// Three columns of cards from this content width.
  static const double threeColumns = 1040;
}

/// Same as Sizer, but in the browser and the Windows app its units are
/// worked out from a phone-sized canvas, so a wide window doesn't blow up
/// every size. Phone and tablet apps are unchanged.
class ResponsiveSizer extends StatelessWidget {
  const ResponsiveSizer({super.key, required this.builder});

  final Widget Function(BuildContext, Orientation, DeviceType) builder;

  /// Tests can render the browser sizing on the Dart VM.
  @visibleForTesting
  static bool? debugBrowserSizing;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, constraints) {
      return OrientationBuilder(builder: (context, orientation) {
        final sizing = (debugBrowserSizing ?? (kIsWeb || _isDesktop))
            ? BoxConstraints(
                maxWidth: math.min(constraints.maxWidth, Breakpoints.sizingWidth),
                maxHeight: math.min(constraints.maxHeight, Breakpoints.sizingHeight),
              )
            : constraints;
        SizerUtil.setScreenSize(sizing, orientation);
        return builder(context, orientation, SizerUtil.deviceType);
      });
    });
  }
}

bool get _isDesktop =>
    defaultTargetPlatform == TargetPlatform.windows ||
    defaultTargetPlatform == TargetPlatform.linux ||
    defaultTargetPlatform == TargetPlatform.macOS;

/// Lets a mouse drag lists and swipe cards in the browser, like a finger.
class AppScrollBehavior extends MaterialScrollBehavior {
  const AppScrollBehavior();

  @override
  Set<PointerDeviceKind> get dragDevices => const {
        PointerDeviceKind.touch,
        PointerDeviceKind.mouse,
        PointerDeviceKind.trackpad,
        PointerDeviceKind.stylus,
        PointerDeviceKind.invertedStylus,
      };
}

/// Number of card columns that fit [width].
int columnsFor(double width, {int max = 3}) {
  if (width >= Breakpoints.threeColumns && max >= 3) return 3;
  if (width >= Breakpoints.twoColumns && max >= 2) return 2;
  return 1;
}

/// Lays [children] out in [columns] equal columns, rows top-aligned.
/// With one column it is a plain column, as on a phone.
class ResponsiveGrid extends StatelessWidget {
  const ResponsiveGrid({
    super.key,
    required this.children,
    this.maxColumns = 3,
    this.spacing = 12,
    this.runSpacing = 12,
  });

  final List<Widget> children;
  final int maxColumns;
  final double spacing;
  final double runSpacing;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, constraints) {
      final columns = columnsFor(constraints.maxWidth, max: maxColumns);
      if (columns == 1) {
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
      }
      final rows = <Widget>[];
      for (var i = 0; i < children.length; i += columns) {
        final cells = <Widget>[];
        for (var c = 0; c < columns; c++) {
          if (c > 0) cells.add(SizedBox(width: spacing));
          final index = i + c;
          cells.add(Expanded(child: index < children.length ? children[index] : const SizedBox.shrink()));
        }
        if (rows.isNotEmpty) rows.add(SizedBox(height: runSpacing));
        rows.add(Row(crossAxisAlignment: CrossAxisAlignment.start, children: cells));
      }
      return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: rows);
    });
  }
}

/// A ListView.builder that shows its items one per row on phones and two
/// or three side by side on wide screens (web).
class ResponsiveListView extends StatelessWidget {
  const ResponsiveListView.builder({
    super.key,
    required this.itemCount,
    required this.itemBuilder,
    this.padding,
    this.physics,
    this.maxColumns = 3,
    this.gap = 12,
  });

  final int itemCount;
  final IndexedWidgetBuilder itemBuilder;
  final EdgeInsetsGeometry? padding;
  final ScrollPhysics? physics;
  final int maxColumns;
  final double gap;

  @override
  Widget build(BuildContext context) {
    final columns = columnsFor(MediaQuery.sizeOf(context).width, max: maxColumns);
    if (columns == 1) {
      return ListView.builder(
        padding: padding,
        physics: physics,
        itemCount: itemCount,
        itemBuilder: itemBuilder,
      );
    }
    return ListView.builder(
      padding: padding,
      physics: physics,
      itemCount: (itemCount + columns - 1) ~/ columns,
      itemBuilder: (context, row) {
        final start = row * columns;
        return Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (var i = start; i < start + columns; i++) ...[
              if (i > start) SizedBox(width: gap),
              Expanded(child: i < itemCount ? itemBuilder(context, i) : const SizedBox.shrink()),
            ],
          ],
        );
      },
    );
  }
}

/// Puts [first] and [second] side by side when there is room, otherwise
/// one under the other as on a phone.
class TwoPane extends StatelessWidget {
  const TwoPane({
    super.key,
    required this.first,
    required this.second,
    this.minWidth = 960,
    this.firstFlex = 3,
    this.secondFlex = 2,
    this.gap = 16,
  });

  final Widget first;
  final Widget second;
  final double minWidth;
  final int firstFlex;
  final int secondFlex;
  final double gap;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, constraints) {
      if (constraints.maxWidth < minWidth) {
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [first, second]);
      }
      return Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(flex: firstFlex, child: first),
          SizedBox(width: gap),
          Expanded(flex: secondFlex, child: second),
        ],
      );
    });
  }
}

/// Keeps a page no wider than [maxWidth], centred on wider windows, and
/// tells the page its own width so screens that read the screen size
/// (for example a full-width button bar) stay inside it.
class PageFrame extends StatelessWidget {
  const PageFrame({super.key, required this.maxWidth, required this.child, this.backdrop});

  final double maxWidth;
  final Widget child;

  /// What fills the space beside the page; the page background by default.
  final Decoration? backdrop;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, constraints) {
      if (!constraints.hasBoundedWidth || constraints.maxWidth <= maxWidth) return child;
      final media = MediaQuery.of(context);
      return DecoratedBox(
        decoration: backdrop ?? BoxDecoration(color: Theme.of(context).scaffoldBackgroundColor),
        child: Center(
          child: SizedBox(
            width: maxWidth,
            child: MediaQuery(
              data: media.copyWith(size: Size(maxWidth, media.size.height)),
              child: child,
            ),
          ),
        ),
      );
    });
  }
}

/// One entry of the side menu.
class ShellDestination {
  const ShellDestination({
    required this.label,
    required this.icon,
    required this.activeIcon,
    required this.route,
    this.replace = true,
    this.alsoFor = const {},
  });

  final String label;
  final IconData icon;
  final IconData activeIcon;
  final String route;

  /// Opens the page in place of the current one (like the bottom bar);
  /// false opens it on top so its back arrow returns.
  final bool replace;

  /// Other routes that light up this entry.
  final Set<String> alsoFor;

  bool matches(String? name) => name == route || alsoFor.contains(name);
}

/// Keeps track of which page is showing, for the side menu.
class ShellRouteObserver extends NavigatorObserver {
  final ValueNotifier<String?> current = ValueNotifier<String?>(null);
  final List<Route<dynamic>> _stack = [];

  void _update() {
    // The nearest page with a name; dialogs and sheets don't count.
    String? name;
    for (final route in _stack.reversed) {
      if (route is PageRoute && route.settings.name != null) {
        name = route.settings.name;
        break;
      }
    }
    // Tell listeners after this frame: routes change while building.
    WidgetsBinding.instance.addPostFrameCallback((_) => current.value = name);
  }

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _stack.add(route);
    _update();
  }

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _stack.remove(route);
    _update();
  }

  @override
  void didRemove(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _stack.remove(route);
    _update();
  }

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) {
    final index = oldRoute == null ? -1 : _stack.indexOf(oldRoute);
    if (index >= 0 && newRoute != null) {
      _stack[index] = newRoute;
    } else {
      if (oldRoute != null) _stack.remove(oldRoute);
      if (newRoute != null) _stack.add(newRoute);
    }
    _update();
  }
}

/// Tells pages whether the side menu is showing, so they can hide their
/// own bottom bar.
class ShellScope extends InheritedWidget {
  const ShellScope({super.key, required this.sideNav, required super.child});

  final bool sideNav;

  static bool sideNavOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ShellScope>()?.sideNav ?? false;

  @override
  bool updateShouldNotify(ShellScope oldWidget) => oldWidget.sideNav != sideNav;
}

/// Wraps every page (via MaterialApp.builder). On wide windows it adds a
/// side menu on the left and keeps the pages to a readable width; on
/// phones it changes nothing.
class AppShell extends StatelessWidget {
  const AppShell({
    super.key,
    required this.child,
    required this.navigatorKey,
    required this.observer,
    required this.destinations,
    required this.noNavRoutes,
    required this.title,
    required this.subtitle,
    required this.logo,
    required this.accent,
    this.moreDestinations = const [],
  });

  final Widget child;
  final GlobalKey<NavigatorState> navigatorKey;
  final ShellRouteObserver observer;
  final List<ShellDestination> destinations;
  final List<ShellDestination> moreDestinations;

  /// Pages that show no side menu (splash, sign in, sign up).
  final Set<String> noNavRoutes;
  final String title;
  final String subtitle;
  final Widget logo;
  final Color accent;

  static const double navWidth = 232;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, constraints) {
      final wide = constraints.maxWidth >= Breakpoints.sideNav;
      if (!wide) return ShellScope(sideNav: false, child: child);
      return ValueListenableBuilder<String?>(
        valueListenable: observer.current,
        builder: (context, current, _) {
          final showNav = current != null && !noNavRoutes.contains(current);
          final media = MediaQuery.of(context);
          final contentWidth = math.min(
            constraints.maxWidth - (showNav ? navWidth : 0),
            showNav ? Breakpoints.content : constraints.maxWidth,
          );
          return ShellScope(
            sideNav: showNav,
            child: ColoredBox(
              color: Theme.of(context).scaffoldBackgroundColor,
              child: Row(
                children: [
                  if (showNav)
                    _SideNav(
                      width: navWidth,
                      current: current,
                      destinations: destinations,
                      more: moreDestinations,
                      title: title,
                      subtitle: subtitle,
                      logo: logo,
                      accent: accent,
                      onSelect: (d) => _go(d, current),
                    ),
                  Expanded(
                    child: Center(
                      child: SizedBox(
                        width: contentWidth,
                        child: MediaQuery(
                          data: media.copyWith(size: Size(contentWidth, media.size.height)),
                          child: child,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      );
    });
  }

  void _go(ShellDestination destination, String? current) {
    final navigator = navigatorKey.currentState;
    if (navigator == null || destination.route == current) return;
    if (destination.replace) {
      navigator.pushReplacementNamed(destination.route);
    } else {
      navigator.pushNamed(destination.route);
    }
  }
}

class _SideNav extends StatelessWidget {
  const _SideNav({
    required this.width,
    required this.current,
    required this.destinations,
    required this.more,
    required this.title,
    required this.subtitle,
    required this.logo,
    required this.accent,
    required this.onSelect,
  });

  final double width;
  final String? current;
  final List<ShellDestination> destinations;
  final List<ShellDestination> more;
  final String title;
  final String subtitle;
  final Widget logo;
  final Color accent;
  final ValueChanged<ShellDestination> onSelect;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.colorScheme.onSurface.withValues(alpha: 0.62);
    return Material(
      color: theme.colorScheme.surface,
      child: Container(
        width: width,
        decoration: BoxDecoration(
          border: Border(right: BorderSide(color: theme.dividerColor.withValues(alpha: 0.6))),
        ),
        child: SafeArea(
          right: false,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(12, 20, 12, 20),
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 0, 8, 20),
                child: Row(
                  children: [
                    SizedBox(width: 36, height: 36, child: logo),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700)),
                          Text(subtitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: theme.textTheme.bodySmall?.copyWith(color: muted)),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              for (final d in destinations) _item(context, d, muted),
              if (more.isNotEmpty) ...[
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 18, 12, 6),
                  child: Text('MORE',
                      style: theme.textTheme.labelSmall
                          ?.copyWith(color: muted, letterSpacing: 1.1, fontWeight: FontWeight.w600)),
                ),
                for (final d in more) _item(context, d, muted),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _item(BuildContext context, ShellDestination d, Color muted) {
    final selected = d.matches(current);
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 2),
      child: Material(
        color: selected ? accent.withValues(alpha: 0.10) : Colors.transparent,
        borderRadius: BorderRadius.circular(10),
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: () => onSelect(d),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
            child: Row(
              children: [
                Icon(selected ? d.activeIcon : d.icon, size: 20, color: selected ? accent : muted),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    d.label,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                      color: selected ? accent : theme.colorScheme.onSurface.withValues(alpha: 0.85),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// True when a sign-in page should use its desktop layout: a browser or
/// desktop app window at least [Breakpoints.sideNav] wide. Phones and
/// tablets keep their own layout.
bool useDesktopSignIn(BuildContext context) {
  final bigScreenApp =
      ResponsiveSizer.debugBrowserSizing ?? (kIsWeb || _isDesktop);
  return bigScreenApp &&
      MediaQuery.sizeOf(context).width >= Breakpoints.sideNav;
}

/// One line on the brand panel of [DesktopSignInLayout].
class SignInFeature {
  const SignInFeature(this.icon, this.text);

  final IconData icon;
  final String text;
}

/// Sign-in pages on a desktop screen: the brand on a coloured panel on the
/// left, the form on a white page on the right.
class DesktopSignInLayout extends StatelessWidget {
  const DesktopSignInLayout({
    super.key,
    required this.logo,
    required this.title,
    required this.subtitle,
    required this.headline,
    required this.features,
    required this.panelColors,
    required this.footer,
    required this.form,
    this.formMaxWidth = 420,
  });

  final Widget logo;
  final String title;
  final String subtitle;
  final String headline;
  final List<SignInFeature> features;
  final List<Color> panelColors;
  final String footer;
  final Widget form;
  final double formMaxWidth;

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final wideGap = width >= 1200;
    return Scaffold(
      backgroundColor: Colors.white,
      body: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            flex: 5,
            child: _BrandPanel(
              logo: logo,
              title: title,
              subtitle: subtitle,
              headline: headline,
              features: features,
              colors: panelColors,
              footer: footer,
              padding: wideGap ? 64 : 44,
            ),
          ),
          Expanded(
            flex: 6,
            child: Center(
              child: SingleChildScrollView(
                padding: EdgeInsets.symmetric(
                    horizontal: wideGap ? 64 : 40, vertical: 48),
                child: ConstrainedBox(
                  constraints: BoxConstraints(maxWidth: formMaxWidth),
                  child: form,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _BrandPanel extends StatelessWidget {
  const _BrandPanel({
    required this.logo,
    required this.title,
    required this.subtitle,
    required this.headline,
    required this.features,
    required this.colors,
    required this.footer,
    required this.padding,
  });

  final Widget logo;
  final String title;
  final String subtitle;
  final String headline;
  final List<SignInFeature> features;
  final List<Color> colors;
  final String footer;
  final double padding;

  @override
  Widget build(BuildContext context) {
    const white = Colors.white;
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: colors,
        ),
      ),
      child: LayoutBuilder(
        builder: (context, constraints) => SingleChildScrollView(
          padding: EdgeInsets.all(padding),
          child: ConstrainedBox(
            constraints: BoxConstraints(
                minHeight: math.max(0, constraints.maxHeight - padding * 2)),
            child: IntrinsicHeight(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      SizedBox(width: 48, height: 48, child: logo),
                      const SizedBox(width: 14),
                      Flexible(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(title,
                                style: const TextStyle(
                                    color: white,
                                    fontSize: 20,
                                    fontWeight: FontWeight.w800)),
                            Text(subtitle,
                                style: TextStyle(
                                    color: white.withValues(alpha: 0.7),
                                    fontSize: 13)),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const Spacer(),
                  const SizedBox(height: 40),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 460),
                    child: Text(headline,
                        style: const TextStyle(
                            color: white,
                            fontSize: 34,
                            height: 1.2,
                            fontWeight: FontWeight.w800)),
                  ),
                  const SizedBox(height: 28),
                  for (final f in features)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 16),
                      child: Row(
                        children: [
                          Container(
                            width: 36,
                            height: 36,
                            decoration: BoxDecoration(
                              color: white.withValues(alpha: 0.14),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Icon(f.icon, color: white, size: 20),
                          ),
                          const SizedBox(width: 14),
                          Flexible(
                            child: Text(f.text,
                                style: TextStyle(
                                    color: white.withValues(alpha: 0.88),
                                    fontSize: 15,
                                    height: 1.35)),
                          ),
                        ],
                      ),
                    ),
                  const Spacer(),
                  const SizedBox(height: 40),
                  Text(footer,
                      style: TextStyle(
                          color: white.withValues(alpha: 0.5), fontSize: 12)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
