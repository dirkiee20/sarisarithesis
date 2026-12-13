import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../core/app_export.dart';
import '../../services/app_alerts.dart';
import '../../services/app_settings.dart';
import 'settings_widgets.dart';

/// Account > Notifications: which in-app alerts this device shows.
class NotificationsSettingsScreen extends StatefulWidget {
  const NotificationsSettingsScreen({super.key});

  @override
  State<NotificationsSettingsScreen> createState() => _NotificationsSettingsScreenState();
}

class _NotificationsSettingsScreenState extends State<NotificationsSettingsScreen> {
  int? _lowNow;

  @override
  void initState() {
    super.initState();
    AppAlerts.instance.lowStockCount().then((n) {
      if (mounted) setState(() => _lowNow = n);
    });
  }

  /// Vibration only does something on a phone.
  bool get _canVibrate =>
      !kIsWeb && (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS);

  @override
  Widget build(BuildContext context) {
    final settings = AppSettings.instance;
    return ListenableBuilder(
      listenable: settings,
      builder: (context, _) {
        final lowNow = _lowNow;
        return SettingsPage(
          title: 'Notifications',
          children: [
            const SettingsNote(
              icon: Icons.info_outline_rounded,
              text: 'Alerts show at the bottom of the screen while SariSari Pro is open. '
                  'The app does not send phone notifications while it is closed.',
            ),
            SettingsSection(
              title: 'Alerts',
              children: [
                SettingsSwitchRow(
                  switchKey: const Key('alert-low-stock'),
                  icon: Icons.inventory_2_outlined,
                  iconColor: const Color(0xFFD97706),
                  title: 'Low stock after a sale',
                  subtitle: 'When a product you just sold has ${AppSettings.lowStockLevel} or fewer left.'
                      '${lowNow == null ? '' : lowNow == 0 ? ' No products are low right now.' : ' $lowNow ${lowNow == 1 ? 'product is' : 'products are'} low right now.'}',
                  value: settings.lowStockAlerts,
                  onChanged: settings.setLowStockAlerts,
                ),
                SettingsSwitchRow(
                  switchKey: const Key('alert-utang'),
                  icon: Icons.menu_book_outlined,
                  iconColor: const Color(0xFFEA580C),
                  title: 'Daily utang reminder',
                  subtitle: 'Once a day when you open the app: how many customers owe, '
                      'who is over their limit, and who has not paid in 30 days.',
                  value: settings.utangReminders,
                  onChanged: settings.setUtangReminders,
                ),
                SettingsSwitchRow(
                  switchKey: const Key('alert-sync'),
                  icon: Icons.cloud_outlined,
                  iconColor: const Color(0xFF0284C7),
                  title: 'Connection changes',
                  subtitle: 'When this device goes offline or comes back, and when sales made '
                      'offline have been sent.',
                  value: settings.syncAlerts,
                  onChanged: settings.setSyncAlerts,
                ),
              ],
            ),
            if (_canVibrate)
              SettingsSection(
                title: 'Alert style',
                children: [
                  SettingsSwitchRow(
                    switchKey: const Key('alert-vibrate'),
                    icon: Icons.vibration_rounded,
                    iconColor: const Color(0xFF7C3AED),
                    title: 'Vibrate',
                    subtitle: 'Vibrate the phone when an alert shows.',
                    value: settings.vibrate,
                    onChanged: settings.setVibrate,
                  ),
                ],
              ),
            SizedBox(
              height: 46,
              child: OutlinedButton.icon(
                onPressed: () => AppAlerts.instance.show(
                  'This is how an alert looks. It closes by itself after a few seconds.',
                ),
                icon: const Icon(Icons.notifications_active_outlined, size: 19),
                label: Text('Show a sample alert', style: GoogleFonts.inter(fontWeight: FontWeight.w600)),
                style: OutlinedButton.styleFrom(
                  foregroundColor: const Color(0xFF4F46E5),
                  side: const BorderSide(color: Color(0xFFC7D2FE)),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}
