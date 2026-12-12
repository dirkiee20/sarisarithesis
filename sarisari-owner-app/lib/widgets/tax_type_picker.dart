import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../core/tax_service.dart';
import '../theme/owner_theme.dart';

/// Radio cards for choosing how the store is taxed. Used in sign-up and in
/// Tax details.
class TaxTypePicker extends StatelessWidget {
  const TaxTypePicker({
    super.key,
    required this.options,
    required this.selected,
    required this.onChanged,
  });

  final List<TaxTypeOption> options;
  final String selected;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        for (final option in options)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: _TaxTypeCard(
              option: option,
              selected: option.key == selected,
              onTap: () => onChanged(option.key),
            ),
          ),
      ],
    );
  }
}

class _TaxTypeCard extends StatelessWidget {
  const _TaxTypeCard({
    required this.option,
    required this.selected,
    required this.onTap,
  });

  final TaxTypeOption option;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      selected: selected,
      button: true,
      label: option.label,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: selected
                ? OwnerTheme.primary.withValues(alpha: 0.07)
                : OwnerTheme.surfaceVariant,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: selected ? OwnerTheme.primary : OwnerTheme.border,
              width: selected ? 2 : 1,
            ),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                selected
                    ? Icons.radio_button_checked_rounded
                    : Icons.radio_button_off_rounded,
                color: selected ? OwnerTheme.primary : OwnerTheme.textMuted,
                size: 22,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      option.label,
                      style: GoogleFonts.inter(
                        color: OwnerTheme.textPrimary,
                        fontSize: 14,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (option.form.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(
                        option.form,
                        style: GoogleFonts.inter(
                          color: OwnerTheme.primary,
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                    if (option.description.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Text(
                        option.description,
                        style: GoogleFonts.inter(
                          color: OwnerTheme.textSecondary,
                          fontSize: 12,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
