import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../core/app_export.dart';
import '../../core/app_info.dart';
import 'settings_widgets.dart';

/// Account > About SariSari Pro.
class AboutScreen extends StatefulWidget {
  const AboutScreen({super.key});

  @override
  State<AboutScreen> createState() => _AboutScreenState();
}

class _AboutScreenState extends State<AboutScreen> {
  late final Future<String> _version = AppInfo.installedVersion();

  static String get _platform {
    if (kIsWeb) return 'Web';
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'Android';
      case TargetPlatform.windows:
        return 'Windows';
      case TargetPlatform.iOS:
        return 'iOS';
      case TargetPlatform.macOS:
        return 'macOS';
      case TargetPlatform.linux:
        return 'Linux';
      case TargetPlatform.fuchsia:
        return 'Fuchsia';
    }
  }

  /// What the cashier app does, as the release notes describe it.
  static const List<(IconData, String)> _features = [
    (Icons.point_of_sale_outlined, 'Checkout with cash, GCash or utang, even without internet'),
    (Icons.qr_code_scanner_rounded, 'Barcode scanning and your own product list'),
    (Icons.inventory_2_outlined, 'Stock counts, low-stock alerts and restock by photo'),
    (Icons.badge_outlined, 'Shifts, expenses and printed or shared receipts'),
    (Icons.smart_toy_outlined, 'A cashier assistant you can type to'),
    (Icons.cloud_sync_outlined, 'Stock and utang shared with your branch when online'),
  ];

  @override
  Widget build(BuildContext context) {
    return SettingsPage(
      title: 'About SariSari Pro',
      children: [
        Container(
          margin: const EdgeInsets.only(bottom: 18),
          padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 16),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [Color(0xFF1E293B), Color(0xFF334155)],
            ),
            borderRadius: BorderRadius.circular(16),
          ),
          child: Column(
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(18),
                child: Image.asset('assets/images/app_logo.png', width: 72, height: 72, fit: BoxFit.cover),
              ),
              const SizedBox(height: 12),
              Text(AppInfo.name,
                  style: GoogleFonts.inter(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800)),
              const SizedBox(height: 2),
              Text('${AppInfo.edition} app',
                  style: GoogleFonts.inter(color: Colors.white.withValues(alpha: 0.7), fontSize: 13)),
              const SizedBox(height: 10),
              FutureBuilder<String>(
                future: _version,
                builder: (context, snapshot) => Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Text(
                    'Version ${snapshot.data ?? AppInfo.version}',
                    key: const Key('about-version'),
                    style: GoogleFonts.inter(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                ),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 0, 4, 18),
          child: Text(
            'SariSari Pro is a point-of-sale app for sari-sari stores. The cashier app records '
            'sales and utang, keeps count of stock, and keeps working when the internet is down. '
            'The store owner follows the business in the owner app.',
            style: GoogleFonts.inter(fontSize: 13.5, color: const Color(0xFF475569), height: 1.5),
          ),
        ),
        SettingsSection(
          title: 'What it does',
          children: [
            for (final (icon, text) in _features)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                child: Row(
                  children: [
                    Icon(icon, size: 19, color: const Color(0xFF4F46E5)),
                    const SizedBox(width: 12),
                    Expanded(child: Text(text, style: GoogleFonts.inter(fontSize: 13.5, color: settingsText))),
                  ],
                ),
              ),
          ],
        ),
        SettingsSection(
          title: 'This app',
          children: [
            _InfoRow(label: 'App', value: '${AppInfo.name} ${AppInfo.edition}'),
            FutureBuilder<String>(
              future: _version,
              builder: (context, snapshot) => _InfoRow(label: 'Version', value: snapshot.data ?? AppInfo.version),
            ),
            _InfoRow(label: 'Running on', value: _platform),
            const _InfoRow(label: 'Built with', value: 'Flutter'),
          ],
        ),
        SettingsSection(
          children: [
            InkWell(
              onTap: () => showLicensePage(
                context: context,
                applicationName: AppInfo.name,
                applicationVersion: AppInfo.version,
                applicationIcon: Padding(
                  padding: const EdgeInsets.all(8),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Image.asset('assets/images/app_logo.png', width: 48, height: 48),
                  ),
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
                child: Row(
                  children: [
                    const Icon(Icons.description_outlined, size: 19, color: Color(0xFF94A3B8)),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text('Open-source licenses',
                          style: GoogleFonts.inter(fontSize: 13.5, fontWeight: FontWeight.w500, color: settingsText)),
                    ),
                    const Icon(Icons.chevron_right_rounded, size: 18, color: Color(0xFFCBD5E1)),
                  ],
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Row(
        children: [
          Expanded(
            child: Text(label, style: GoogleFonts.inter(fontSize: 13.5, color: const Color(0xFF475569))),
          ),
          Text(value, style: GoogleFonts.inter(fontSize: 13.5, fontWeight: FontWeight.w600, color: settingsText)),
        ],
      ),
    );
  }
}
