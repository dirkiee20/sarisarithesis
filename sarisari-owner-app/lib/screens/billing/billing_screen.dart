import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sizer/sizer.dart';

import '../../core/billing_service.dart';
import '../../core/owner_data_service.dart';
import '../../theme/owner_theme.dart';
import 'invoice_screen.dart';
import 'pay_screen.dart';
import 'plans_screen.dart';

/// The store's plan, what's due, how to pay, and past payments.
class BillingScreen extends StatefulWidget {
  const BillingScreen({super.key, this.payTier, this.openPlans = false});

  /// When set (for example right after signing up for a paid plan), the
  /// pay screen for this tier opens as soon as billing has loaded.
  final String? payTier;

  /// When true (Account > Plan & Upgrade), the plan picker opens as soon as
  /// billing has loaded, and going back from it lands on billing.
  final bool openPlans;

  @override
  State<BillingScreen> createState() => _BillingScreenState();
}

class _BillingScreenState extends State<BillingScreen> {
  BillingInfo? _info;
  List<SubscriptionPayment> _payments = const [];
  List<PaymentSubmission> _submissions = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load().then((_) {
      final tier = widget.payTier;
      if (!mounted || _info == null) return;
      if (tier != null) {
        _pay(tier: tier);
      } else if (widget.openPlans) {
        _changePlan();
      }
    });
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      const service = BillingService();
      final results = await Future.wait([service.load(), service.history()]);
      final history = results[1] as ({
        List<SubscriptionPayment> payments,
        List<PaymentSubmission> submissions
      });
      if (!mounted) return;
      setState(() {
        _info = results[0] as BillingInfo;
        _payments = history.payments;
        _submissions = history.submissions;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = OwnerDataService.errorMessage(e,
            fallback: 'Unable to load billing.');
        _loading = false;
      });
    }
  }

  Future<void> _pay({String? tier}) async {
    final info = _info;
    if (info == null) return;
    final targetTier = tier ?? (info.tier == 'free' ? 'pro' : info.tier);
    final sent = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => PayScreen(info: info, tier: targetTier),
    ));
    if (sent == true) await _load();
  }

  Future<void> _changePlan() async {
    final info = _info;
    if (info == null) return;
    final tier = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => PlansScreen(currentTier: info.tier)),
    );
    if (tier == null || !mounted) return;
    // A downgrade waits until the store fits the smaller plan.
    PlanChange? change;
    try {
      change = await const BillingService().changeCheck(tier);
    } catch (_) {
      // The server checks again when the payment is sent.
    }
    if (!mounted) return;
    if (change != null && !change.allowed) {
      await _showDowngradeBlocked(tier, change);
      return;
    }
    await _pay(tier: tier);
  }

  Future<void> _showDowngradeBlocked(String tier, PlanChange change) {
    final name = tier == 'pro' ? 'Pro' : tier == 'free' ? 'Free' : 'Enterprise';
    return showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text("You can't switch to $name yet"),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
                'Your store uses more than the $name plan allows. Reduce these first, then try again:',
                style: GoogleFonts.inter(fontSize: 13.5)),
            const SizedBox(height: 10),
            ...change.problems.map((p) => Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Padding(
                        padding: EdgeInsets.only(top: 2),
                        child: Icon(Icons.remove_circle_outline_rounded,
                            size: 16, color: OwnerTheme.warning),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                          child: Text(p,
                              style: GoogleFonts.inter(
                                  fontSize: 13,
                                  color: OwnerTheme.textSecondary))),
                    ],
                  ),
                )),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('OK')),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final info = _info;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Billing & Payments'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        actions: [
          IconButton(
            tooltip: 'Sync subscription status',
            onPressed: _load,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(
                  child: Padding(
                    padding: EdgeInsets.all(6.w),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      Text(_error!, textAlign: TextAlign.center),
                      const SizedBox(height: 12),
                      ElevatedButton(
                          onPressed: _load, child: const Text('Retry')),
                    ]),
                  ),
                )
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(
                    padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 4.h),
                    children: [
                      _PlanCard(
                          info: info!,
                          onPay: () => _pay(),
                          onChangePlan: _changePlan),
                      if (info.latestSubmission != null &&
                          info.latestSubmission!.status != 'confirmed') ...[
                        SizedBox(height: 1.5.h),
                        _SubmissionBanner(
                            submission: info.latestSubmission!,
                            onRetry: () => _pay()),
                      ],
                      SizedBox(height: 2.5.h),
                      const _SectionTitle('Payment history'),
                      SizedBox(height: 1.h),
                      if (_payments.isEmpty)
                        const _Empty('No payments yet.')
                      else
                        ..._payments.map((p) => _PaymentTile(payment: p)),
                      if (_submissions.any((s) => s.status == 'rejected')) ...[
                        SizedBox(height: 2.h),
                        const _SectionTitle('Not accepted'),
                        SizedBox(height: 1.h),
                        ..._submissions
                            .where((s) => s.status == 'rejected')
                            .map((s) => _SubmissionBanner(submission: s)),
                      ],
                    ],
                  ),
                ),
    );
  }
}

class _PlanCard extends StatelessWidget {
  const _PlanCard(
      {required this.info, required this.onPay, required this.onChangePlan});
  final BillingInfo info;
  final VoidCallback onPay;
  final VoidCallback onChangePlan;

  Color get _stateColor {
    switch (info.state) {
      case 'grace':
      case 'due_today':
        return OwnerTheme.warning;
      case 'overdue':
      case 'suspended':
      case 'free_ended':
        return OwnerTheme.error;
      case 'due_soon':
        return OwnerTheme.primaryLight;
      default:
        return OwnerTheme.accent;
    }
  }

  @override
  Widget build(BuildContext context) {
    final isFree = info.tier == 'free';
    // Nothing to pay while the period is paid. The button comes back when the
    // due date is near (due soon, due today, late), or stays as "Payment sent"
    // while a payment waits for confirmation.
    final paidUp = info.state == 'current';
    final showPay = !isFree && (!paidUp || info.hasPendingPayment);
    return Container(
      padding: EdgeInsets.all(4.w),
      decoration: BoxDecoration(
          gradient: OwnerTheme.headerGradient,
          borderRadius: BorderRadius.circular(16)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text('${info.planName} plan',
                  style: GoogleFonts.inter(
                      color: Colors.white,
                      fontSize: 20,
                      fontWeight: FontWeight.w800)),
              const Spacer(),
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: _stateColor.withValues(alpha: 0.18),
                  borderRadius: BorderRadius.circular(99),
                  border: Border.all(color: _stateColor.withValues(alpha: 0.5)),
                ),
                child: Text(
                    isFree
                        ? (info.freeEnded ? 'Ended' : 'Free')
                        : _shortState(info.state),
                    style: GoogleFonts.inter(
                        color: _stateColor,
                        fontSize: 11.5,
                        fontWeight: FontWeight.w800)),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            isFree
                ? 'One free month per store'
                : info.vat.none
                    ? '${peso(info.monthlyPrice)} / month'
                    : info.vat.added
                        ? '${peso(info.monthlyPrice)} / month ${info.vat.label}'
                        : '${peso(info.monthlyPrice)} / month · VAT included',
            style: GoogleFonts.inter(
                color: Colors.white.withValues(alpha: 0.7), fontSize: 13),
          ),
          if (isFree) ...[
            const SizedBox(height: 14),
            Row(
              children: [
                _HeaderStat(
                    label: info.freeEnded ? 'Free ended on' : 'Free until',
                    value: prettyDate(info.freeEndsOn)),
                _HeaderStat(
                    label: 'Days left',
                    value:
                        info.freeEnded ? '0' : '${info.freeDaysLeft ?? '—'}'),
              ],
            ),
            const SizedBox(height: 12),
            Text(
                info.freeEnded
                    ? 'Your free month has ended. Choose Pro or Enterprise to open your store again.'
                    : 'After the free month, choose Pro or Enterprise to keep using SariSari Pro.',
                style: GoogleFonts.inter(
                    color: Colors.white.withValues(alpha: 0.85),
                    fontSize: 12.5)),
          ],
          if (!isFree) ...[
            const SizedBox(height: 14),
            Row(
              children: [
                _HeaderStat(
                    label: 'Next due date',
                    value: prettyDate(info.nextDueDate)),
                _HeaderStat(
                    label: paidUp ? 'Next payment' : 'Amount due',
                    value: peso(info.monthlyTotal)),
              ],
            ),
            const SizedBox(height: 12),
            Text(info.stateLabel,
                style: GoogleFonts.inter(
                    color: Colors.white.withValues(alpha: 0.85),
                    fontSize: 12.5)),
          ],
          const SizedBox(height: 16),
          Row(
            children: [
              if (showPay)
                Expanded(
                  child: ElevatedButton.icon(
                    onPressed: info.hasPendingPayment ? null : onPay,
                    icon: const Icon(Icons.payments_outlined, size: 18),
                    label: Text(
                        info.hasPendingPayment ? 'Payment sent' : 'Pay now'),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: OwnerTheme.primary,
                      disabledBackgroundColor:
                          Colors.white.withValues(alpha: 0.3),
                      disabledForegroundColor: Colors.white,
                    ),
                  ),
                ),
              if (showPay) const SizedBox(width: 10),
              Expanded(
                // While a payment waits for confirmation the plan can't be
                // changed. The disabled button keeps a readable label: the
                // default disabled text colour is dark and vanished on this
                // dark card, leaving an empty outline.
                child: OutlinedButton(
                  onPressed: info.hasPendingPayment ? null : onChangePlan,
                  style: OutlinedButton.styleFrom(
                    foregroundColor: Colors.white,
                    disabledForegroundColor:
                        Colors.white.withValues(alpha: 0.6),
                  ).copyWith(
                    side: WidgetStateProperty.resolveWith((states) =>
                        BorderSide(
                            color: Colors.white.withValues(
                                alpha: states.contains(WidgetState.disabled)
                                    ? 0.25
                                    : 0.5))),
                  ),
                  child: Text(info.hasPendingPayment && isFree
                      ? 'Payment sent'
                      : isFree
                          ? 'Upgrade plan'
                          : 'Change plan'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  static String _shortState(String state) =>
      const {
        'current': 'Paid up',
        'due_soon': 'Due soon',
        'due_today': 'Due today',
        'grace': 'Past due',
        'overdue': 'Overdue',
        'suspended': 'Suspended',
      }[state] ??
      'Active';
}

class _HeaderStat extends StatelessWidget {
  const _HeaderStat({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(value,
              style: GoogleFonts.inter(
                  color: Colors.white,
                  fontSize: 16,
                  fontWeight: FontWeight.w700)),
          Text(label,
              style: GoogleFonts.inter(
                  color: Colors.white.withValues(alpha: 0.6), fontSize: 11.5)),
        ]),
      );
}

class _SubmissionBanner extends StatelessWidget {
  const _SubmissionBanner({required this.submission, this.onRetry});
  final PaymentSubmission submission;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final rejected = submission.status == 'rejected';
    final color = rejected ? OwnerTheme.error : OwnerTheme.primary;
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.3)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
              rejected
                  ? Icons.error_outline_rounded
                  : Icons.hourglass_top_rounded,
              color: color),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                    rejected
                        ? 'Payment not accepted'
                        : 'Waiting for confirmation',
                    style: GoogleFonts.inter(
                        fontWeight: FontWeight.w800, color: color)),
                const SizedBox(height: 2),
                Text(
                  '${peso(submission.amount)} by ${submission.method} · ref ${submission.reference} · sent ${submission.sentOn}',
                  style: GoogleFonts.inter(
                      fontSize: 12.5, color: OwnerTheme.textSecondary),
                ),
                if (rejected && submission.reviewNote.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(submission.reviewNote,
                      style: GoogleFonts.inter(
                          fontSize: 12.5, color: OwnerTheme.textPrimary)),
                ],
                if (!rejected)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text('We usually confirm within one business day.',
                        style: GoogleFonts.inter(
                            fontSize: 12, color: OwnerTheme.textMuted)),
                  ),
                if (rejected && onRetry != null)
                  TextButton(
                      onPressed: onRetry, child: const Text('Send again')),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _PaymentTile extends StatelessWidget {
  const _PaymentTile({required this.payment});
  final SubscriptionPayment payment;

  @override
  Widget build(BuildContext context) {
    final p = payment;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: p.id.isEmpty
              ? null
              : () => Navigator.of(context).push(MaterialPageRoute(
                  builder: (_) => InvoiceScreen(payment: p))),
          child: Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: OwnerTheme.accent.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(Icons.receipt_long_rounded,
                color: OwnerTheme.accent),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                    '${p.tier[0].toUpperCase()}${p.tier.substring(1)} · ${p.months} month${p.months == 1 ? '' : 's'}',
                    style: GoogleFonts.inter(
                        fontWeight: FontWeight.w700, fontSize: 13.5)),
                Text(p.covers,
                    style: GoogleFonts.inter(
                        fontSize: 12, color: OwnerTheme.textSecondary)),
                Text(
                    'Paid ${p.paidOn} · ${p.method}${p.reference.isEmpty ? '' : ' · ${p.reference}'}',
                    style: GoogleFonts.inter(
                        fontSize: 11.5, color: OwnerTheme.textMuted)),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(peso(p.amount),
                  style: GoogleFonts.inter(fontWeight: FontWeight.w800)),
              Text(p.vat == 0 ? 'No VAT' : 'VAT ${peso(p.vat)}',
                  style: GoogleFonts.inter(
                      fontSize: 11, color: OwnerTheme.textMuted)),
              Text('Invoice ›',
                  style: GoogleFonts.inter(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: OwnerTheme.primary)),
            ],
          ),
        ],
      ),
          ),
        ),
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Text(text,
      style: GoogleFonts.inter(
          fontSize: 15,
          fontWeight: FontWeight.w700,
          color: OwnerTheme.textPrimary));
}

class _Empty extends StatelessWidget {
  const _Empty(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: Text(text,
            style:
                GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textMuted)),
      );
}
