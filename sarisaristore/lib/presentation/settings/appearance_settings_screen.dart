import 'package:flutter/material.dart';

import '../../core/app_export.dart';
import '../../services/app_settings.dart';
import 'settings_widgets.dart';

/// Account > Appearance: text size and bold text, for every screen.
class AppearanceSettingsScreen extends StatelessWidget {
  const AppearanceSettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final settings = AppSettings.instance;
    return ListenableBuilder(
      listenable: settings,
      builder: (context, _) => SettingsPage(
        title: 'Appearance',
        children: [
          SettingsSection(
            title: 'Text size',
            children: [
              Padding(
                padding: const EdgeInsets.all(12),
                child: Row(
                  children: [
                    for (final option in AppSettings.textSizes) ...[
                      if (option != AppSettings.textSizes.first) const SizedBox(width: 8),
                      Expanded(
                        child: _SizeChoice(
                          option: option,
                          selected: settings.textScale == option.scale,
                          onTap: () => settings.setTextScale(option.scale),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          SettingsSection(
            title: 'Readability',
            children: [
              SettingsSwitchRow(
                switchKey: const Key('bold-text'),
                icon: Icons.format_bold_rounded,
                title: 'Bold text',
                subtitle: 'Makes all text thicker and easier to read in bright light.',
                value: settings.boldText,
                onChanged: settings.setBoldText,
              ),
            ],
          ),
          const SettingsSection(title: 'Preview', children: [_Preview()]),
          if (settings.textScale != 1.0 || settings.boldText)
            Center(
              child: TextButton.icon(
                onPressed: () {
                  settings.setTextScale(1.0);
                  settings.setBoldText(false);
                },
                icon: const Icon(Icons.restart_alt_rounded, size: 18),
                label: const Text('Back to the default look'),
              ),
            ),
        ],
      ),
    );
  }
}

class _SizeChoice extends StatelessWidget {
  const _SizeChoice({required this.option, required this.selected, required this.onTap});

  final TextSizeOption option;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    const accent = Color(0xFF4F46E5);
    return Semantics(
      selected: selected,
      button: true,
      label: '${option.label} text',
      child: InkWell(
        key: Key('text-size-${option.label}'),
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 150),
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: BoxDecoration(
            color: selected ? accent.withValues(alpha: 0.08) : Colors.white,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: selected ? accent : settingsBorder, width: selected ? 1.5 : 1),
          ),
          child: Column(
            children: [
              // Drawn at the size it stands for, whatever size is chosen now.
              MediaQuery.withNoTextScaling(
                child: Text('Aa',
                    style: GoogleFonts.inter(
                        fontSize: 18 * option.scale,
                        fontWeight: FontWeight.w700,
                        color: selected ? accent : settingsText)),
              ),
              const SizedBox(height: 4),
              MediaQuery.withNoTextScaling(
                child: Text(option.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: GoogleFonts.inter(
                        fontSize: 11,
                        fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                        color: selected ? accent : settingsMuted)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A product row and a total, drawn with the chosen size.
class _Preview extends StatelessWidget {
  const _Preview();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: const Color(0xFFF1F5F9),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: const Icon(Icons.local_drink_outlined, color: Color(0xFF64748B)),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Bottled water 500ml',
                        style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w600, color: settingsText)),
                    const SizedBox(height: 2),
                    Text('Drinks · 24 in stock', style: GoogleFonts.inter(fontSize: 12, color: settingsMuted)),
                  ],
                ),
              ),
              Text('₱15.00',
                  style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w700, color: AppTheme.primaryLight)),
            ],
          ),
          const Divider(height: 24),
          Row(
            children: [
              Expanded(child: Text('Total', style: GoogleFonts.inter(fontSize: 14, color: settingsMuted))),
              Text('₱45.00',
                  style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w800, color: settingsText)),
            ],
          ),
        ],
      ),
    );
  }
}
