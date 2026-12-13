import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../core/responsive.dart';
import '../core/staff_role.dart';
import '../services/live/live_sync_service.dart';

/// Navigation item data structure for bottom navigation
class BottomNavItem {
  final String label;
  final IconData icon;
  final IconData? activeIcon;
  final String route;

  const BottomNavItem({
    required this.label,
    required this.icon,
    this.activeIcon,
    required this.route,
  });
}

/// Custom Bottom Navigation Bar implementing Professional Minimalism design
/// Provides contextual navigation for task-focused retail business users
class CustomBottomBar extends StatelessWidget {
  /// Current selected index
  final int currentIndex;

  /// Callback when navigation item is tapped
  final ValueChanged<int>? onTap;

  /// Background color override
  final Color? backgroundColor;

  /// Selected item color override
  final Color? selectedItemColor;

  /// Unselected item color override
  final Color? unselectedItemColor;

  /// Whether to show labels
  final bool showLabels;

  /// Navigation type (fixed or shifting)
  final BottomNavigationBarType type;

  const CustomBottomBar({
    super.key,
    required this.currentIndex,
    this.onTap,
    this.backgroundColor,
    this.selectedItemColor,
    this.unselectedItemColor,
    this.showLabels = true,
    this.type = BottomNavigationBarType.fixed,
  });

  /// Predefined navigation items for retail business management
  static const List<BottomNavItem> _navigationItems = [
    BottomNavItem(
      label: 'Products',
      icon: Icons.inventory_2_outlined,
      activeIcon: Icons.inventory_2,
      route: '/products-tab',
    ),
    BottomNavItem(
      label: 'Analytics',
      icon: Icons.analytics_outlined,
      activeIcon: Icons.analytics,
      route: '/analytics-tab',
    ),
    BottomNavItem(
      label: 'Stock',
      icon: Icons.warehouse_outlined,
      activeIcon: Icons.warehouse,
      route: '/stock-management-tab',
    ),
    BottomNavItem(
      label: 'Account',
      icon: Icons.person_outline_rounded,
      activeIcon: Icons.person_rounded,
      route: '/account',
    ),
  ];

  /// Analytics and Stock are for managers and the owner; a cashier's bar
  /// shows Products and Account.
  static const Set<String> managerRoutes = {'/analytics-tab', '/stock-management-tab'};

  /// The tabs this person may open.
  static List<BottomNavItem> itemsFor(bool canManage) => canManage
      ? _navigationItems
      : _navigationItems.where((item) => !managerRoutes.contains(item.route)).toList();

  /// [currentIndex] counts the full bar (Products, Analytics, Stock, Account);
  /// find that tab among the ones shown.
  static int shownIndex(List<BottomNavItem> items, int currentIndex) {
    final route = _navigationItems[currentIndex.clamp(0, _navigationItems.length - 1)].route;
    final index = items.indexWhere((item) => item.route == route);
    return index < 0 ? 0 : index;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final brightness = theme.brightness;
    final isLight = brightness == Brightness.light;
    final items = itemsFor(StaffRole.canManage);

    final bar = BottomNavigationBar(
      currentIndex: shownIndex(items, currentIndex),
      onTap: (index) {
        final fullIndex = _navigationItems.indexWhere((item) => item.route == items[index].route);
        if (onTap != null) {
          onTap!(fullIndex);
        } else {
          // Default navigation behavior
          _navigateToRoute(context, items[index].route);
        }
      },
      type: type,
      backgroundColor: backgroundColor ?? colorScheme.surface,
      elevation: 4,
      selectedItemColor: selectedItemColor ??
          (isLight ? const Color(0xFF2C3E50) : const Color(0xFF34495E)),
      unselectedItemColor: unselectedItemColor ??
          (isLight ? const Color(0xFF7F8C8D) : const Color(0xFFBDC3C7)),
      showSelectedLabels: showLabels,
      showUnselectedLabels: showLabels,
      selectedLabelStyle: GoogleFonts.inter(
        fontSize: 12,
        fontWeight: FontWeight.w500,
        letterSpacing: 0.4,
      ),
      unselectedLabelStyle: GoogleFonts.inter(
        fontSize: 12,
        fontWeight: FontWeight.w400,
        letterSpacing: 0.4,
      ),
      items: items
          .map((item) => BottomNavigationBarItem(
                icon: Padding(
                  padding: const EdgeInsets.only(bottom: 2),
                  child: Icon(
                    item.icon,
                    size: 24,
                  ),
                ),
                activeIcon: Padding(
                  padding: const EdgeInsets.only(bottom: 2),
                  child: Icon(
                    item.activeIcon ?? item.icon,
                    size: 24,
                  ),
                ),
                label: item.label,
                tooltip: item.label,
              ))
          .toList(),
    );

    // Wide screens use the side menu instead of the bottom bar, but still
    // show the notice below when the server refuses this account.
    final shown = ShellScope.sideNavOf(context) ? const SizedBox.shrink() : bar;

    // When the server refuses this account, say so on every tab.
    return ListenableBuilder(
      listenable: LiveSyncService.instance,
      builder: (context, child) {
        final message = LiveSyncService.instance.blockedMessage;
        if (message == null) return child!;
        return Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Material(
              color: const Color(0xFFFEF2F2),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(Icons.cloud_off_rounded, size: 18, color: Color(0xFFB91C1C)),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        message,
                        style: GoogleFonts.inter(fontSize: 12, height: 1.35, color: const Color(0xFF7F1D1D)),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            child!,
          ],
        );
      },
      child: shown,
    );
  }

  /// Navigate to the specified route
  void _navigateToRoute(BuildContext context, String route) {
    // Get current route name
    final currentRoute = ModalRoute.of(context)?.settings.name;

    // Only navigate if not already on the target route
    if (currentRoute != route) {
      Navigator.pushReplacementNamed(context, route);
    }
  }
}

/// Specialized Bottom Bar with FAB integration
class CustomBottomBarWithFAB extends StatelessWidget {
  /// Current selected index
  final int currentIndex;

  /// Callback when navigation item is tapped
  final ValueChanged<int>? onTap;

  /// FAB callback
  final VoidCallback? onFABPressed;

  /// FAB icon
  final IconData fabIcon;

  /// FAB tooltip
  final String fabTooltip;

  /// Background color override
  final Color? backgroundColor;

  const CustomBottomBarWithFAB({
    super.key,
    required this.currentIndex,
    this.onTap,
    this.onFABPressed,
    this.fabIcon = Icons.add,
    this.fabTooltip = 'Add Product',
    this.backgroundColor,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final brightness = theme.brightness;
    final isLight = brightness == Brightness.light;

    return Scaffold(
      body: Container(), // This will be replaced by the actual body content
      bottomNavigationBar: CustomBottomBar(
        currentIndex: currentIndex,
        onTap: onTap,
        backgroundColor: backgroundColor,
      ),
      floatingActionButton: FloatingActionButton(
        onPressed: onFABPressed ?? () => _defaultFABAction(context),
        backgroundColor:
            isLight ? const Color(0xFF2C3E50) : const Color(0xFF34495E),
        foregroundColor: Colors.white,
        elevation: 4,
        tooltip: fabTooltip,
        child: Icon(
          fabIcon,
          size: 24,
        ),
      ),
      floatingActionButtonLocation: FloatingActionButtonLocation.centerDocked,
    );
  }

  /// Default FAB action - navigate to add product screen
  void _defaultFABAction(BuildContext context) {
    Navigator.pushNamed(context, '/add-product-screen');
  }
}

/// Compact Bottom Bar for smaller screens
class CustomCompactBottomBar extends StatelessWidget {
  /// Current selected index
  final int currentIndex;

  /// Callback when navigation item is tapped
  final ValueChanged<int>? onTap;

  const CustomCompactBottomBar({
    super.key,
    required this.currentIndex,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final brightness = theme.brightness;
    final isLight = brightness == Brightness.light;

    return Container(
      height: 60,
      decoration: BoxDecoration(
        color: colorScheme.surface,
        boxShadow: [
          BoxShadow(
            color: isLight ? const Color(0x33000000) : const Color(0x33000000),
            blurRadius: 4,
            offset: const Offset(0, -2),
          ),
        ],
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
        children: CustomBottomBar.itemsFor(StaffRole.canManage).map((item) {
          final index = CustomBottomBar._navigationItems.indexOf(item);
          final isSelected = currentIndex == index;

          return Expanded(
            child: InkWell(
              onTap: () {
                if (onTap != null) {
                  onTap!(index);
                } else {
                  Navigator.pushReplacementNamed(context, item.route);
                }
              },
              child: Container(
                height: 60,
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      isSelected ? (item.activeIcon ?? item.icon) : item.icon,
                      size: 20,
                      color: isSelected
                          ? (isLight
                              ? const Color(0xFF2C3E50)
                              : const Color(0xFF34495E))
                          : (isLight
                              ? const Color(0xFF7F8C8D)
                              : const Color(0xFFBDC3C7)),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      item.label,
                      style: GoogleFonts.inter(
                        fontSize: 10,
                        fontWeight:
                            isSelected ? FontWeight.w500 : FontWeight.w400,
                        color: isSelected
                            ? (isLight
                                ? const Color(0xFF2C3E50)
                                : const Color(0xFF34495E))
                            : (isLight
                                ? const Color(0xFF7F8C8D)
                                : const Color(0xFFBDC3C7)),
                        letterSpacing: 0.4,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }
}
