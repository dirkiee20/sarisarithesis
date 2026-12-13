import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sizer/sizer.dart';

import '../../core/billing_service.dart';
import '../../core/owner_data_service.dart';
import '../../theme/owner_theme.dart';

/// Compare plans and pick one to pay for. Pops the chosen tier.
class PlansScreen extends StatefulWidget {
  const PlansScreen({super.key, required this.currentTier});
  final String currentTier;

  @override
  State<PlansScreen> createState() => _PlansScreenState();
}

class _PlansScreenState extends State<PlansScreen> {
  List<PlanOption>? _plans;
  String? _error;

  @override
  void initState() {
    super.initState();
    const BillingService().plans().then((p) {
      if (mounted) setState(() => _plans = p);
    }).catchError((Object e) {
      if (mounted) setState(() => _error = OwnerDataService.errorMessage(e));
    });
  }

  @override
  Widget build(BuildContext context) {
    final plans = _plans;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Choose a plan'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: plans == null
          ? Center(child: _error == null ? const CircularProgressIndicator() : Text(_error!))
          : ListView(
              padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 4.h),
              children: plans.map((p) {
                final current = p.tier == widget.currentTier;
                final highlighted = p.tier == 'pro';
                return Container(
                  margin: const EdgeInsets.only(bottom: 14),
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(
                      color: highlighted ? OwnerTheme.primary : OwnerTheme.border,
                      width: highlighted ? 2 : 1,
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Text(p.name, style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w800)),
                          const SizedBox(width: 8),
                          if (current)
                            _Pill('Current plan', OwnerTheme.accent)
                          else if (highlighted)
                            _Pill('Most popular', OwnerTheme.primary),
                          const Spacer(),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Text(p.monthlyPrice == 0 ? 'Free' : '₱${p.monthlyPrice.toStringAsFixed(0)}/mo',
                                  style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w800, color: OwnerTheme.primary)),
                              if (p.monthlyPrice > 0 && p.vat.added)
                                Text('${p.vat.label} · ${peso(p.price.total)}/mo',
                                    style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textSecondary)),
                            ],
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      ...p.highlights.map((h) => Padding(
                            padding: const EdgeInsets.only(bottom: 5),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Icon(Icons.check_rounded, size: 16, color: OwnerTheme.accent),
                                const SizedBox(width: 6),
                                Expanded(child: Text(h, style: GoogleFonts.inter(fontSize: 13))),
                              ],
                            ),
                          )),
                      if (p.tier != 'free' && !current) ...[
                        const SizedBox(height: 8),
                        SizedBox(
                          width: double.infinity,
                          child: ElevatedButton(
                            onPressed: () => Navigator.of(context).pop(p.tier),
                            child: Text('Switch to ${p.name}'),
                          ),
                        ),
                      ],
                    ],
                  ),
                );
              }).toList(),
            ),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill(this.text, this.color);
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: color.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(99)),
        child: Text(text, style: GoogleFonts.inter(fontSize: 10.5, fontWeight: FontWeight.w800, color: color)),
      );
}
