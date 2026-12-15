import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sizer/sizer.dart';

import '../../core/owner_data_service.dart';
import '../../core/owner_assistant.dart';
import '../../core/assistant_routing.dart';
import '../../core/smart_assistant_service.dart';
import '../../theme/owner_theme.dart';
import 'assistant_cards.dart';

class AssistantScreen extends StatefulWidget {
  const AssistantScreen({super.key});

  @override
  State<AssistantScreen> createState() => _AssistantScreenState();
}

class _AssistantScreenState extends State<AssistantScreen> {
  final _assistant = const OwnerAssistant();
  final _dataService = const OwnerDataService();
  final _smart = const SmartAssistantService();
  bool _thinking = false;
  bool _toldUnavailable = false;
  final _inputController = TextEditingController();
  final _scrollController = ScrollController();

  BusinessSnapshot? _snapshot;
  List<_ChatMessage> _messages = const [];

  static const _quickPrompts = [
    _QuickPrompt(
      label: 'Utang',
      query: 'Who owes the most utang?',
      icon: Icons.people_alt_outlined,
    ),
    _QuickPrompt(
      label: 'Health',
      query: 'How is my business today?',
      icon: Icons.monitor_heart_outlined,
    ),
    _QuickPrompt(
      label: 'Sales',
      query: 'How much sales today?',
      icon: Icons.payments_outlined,
    ),
    _QuickPrompt(
      label: 'Low stock',
      needsProducts: true,
      query: 'What products are low stock?',
      icon: Icons.inventory_2_outlined,
    ),
    _QuickPrompt(
      label: 'Restock',
      needsProducts: true,
      query: 'What should I restock?',
      icon: Icons.add_shopping_cart_rounded,
    ),
    _QuickPrompt(
      label: 'Top items',
      needsProducts: true,
      query: 'What sold the most today?',
      icon: Icons.leaderboard_outlined,
    ),
    _QuickPrompt(
      label: 'Orders',
      query: 'Show pending orders',
      icon: Icons.receipt_long_outlined,
    ),
  ];

  @override
  void initState() {
    super.initState();
    _loadSnapshot();
  }

  @override
  void dispose() {
    _inputController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _loadSnapshot() async {
    try {
      final snapshot = await _dataService.loadAssistantSnapshot();
      final intro = _assistant.buildIntro(snapshot);

      if (!mounted) return;
      setState(() {
        _snapshot = snapshot;
        _messages = [
          _ChatMessage(
            text: intro.message,
            isAssistant: true,
            sentAt: DateTime.now(),
          ),
        ];
      });
      _loadBriefing();
    } catch (_) {
      if (!mounted) return;
      const snapshot = BusinessSnapshot(
        ownerName: 'Owner',
        storeName: 'My Store',
        todayRevenue: 0,
        todayProfit: 0,
        todayExpenses: 0,
        todayTransactions: 0,
        weeklyRevenue: 0,
        weeklyProfit: 0,
        weeklyExpenses: 0,
        pendingOrders: 0,
        products: [],
        topProducts: [],
      );
      setState(() {
        _snapshot = snapshot;
        _messages = [
          _ChatMessage(
            text:
                'I could not load the latest store data yet. Please check your connection and try again.',
            isAssistant: true,
            sentAt: DateTime.now(),
          ),
        ];
      });
    }
  }

  /// Today's summary and alerts from the server, when the plan has them.
  Future<void> _loadBriefing() async {
    final briefing = await _smart.briefing();
    if (!mounted || briefing == null) return;
    final lines = [briefing.summary, ...briefing.alerts.map((a) => '• $a')];
    setState(() {
      _messages = [
        ..._messages,
        _ChatMessage(text: lines.join('\n'), isAssistant: true, sentAt: DateTime.now()),
      ];
    });
  }

  Future<void> _send([String? prompt]) async {
    final text = (prompt ?? _inputController.text).trim();
    final snapshot = _snapshot;
    if (text.isEmpty || snapshot == null || _thinking) return;

    final local = _assistant.answer(text, snapshot);
    final history = _messages
        .skip(1)
        .map((m) => SmartTurn(m.text, fromUser: !m.isAssistant))
        .toList();
    setState(() {
      _messages = [
        ..._messages,
        _ChatMessage(text: text, isAssistant: false, sentAt: DateTime.now()),
      ];
      _inputController.clear();
    });
    _scrollToBottom();

    // The phone answers first. The server's assistant (the online AI) is
    // asked only for what the phone can't answer, like utang or past days.
    if (phoneCanAnswer(text, local.intent)) {
      _addReply(_ChatMessage(text: local.message, isAssistant: true, sentAt: DateTime.now()));
      return;
    }

    setState(() => _thinking = true);
    try {
      final reply = await _smart.ask(text, history);
      _addReply(_ChatMessage(
        text: reply.answer,
        isAssistant: true,
        sentAt: DateTime.now(),
        cards: reply.cards,
        actions: reply.actions,
      ));
    } on SmartAssistantUnavailable catch (e) {
      _addReply(_ChatMessage(
        text: '${_phoneFallback(text, local, e.reason)}${_unavailableNote(e)}',
        isAssistant: true,
        sentAt: DateTime.now(),
      ));
    } catch (_) {
      _addReply(_ChatMessage(text: _phoneFallback(text, local), isAssistant: true, sentAt: DateTime.now()));
    } finally {
      if (mounted) setState(() => _thinking = false);
    }
  }

  /// When the server can't be reached, the phone answers only what its own
  /// summary really holds, so it never passes off today's figures as an
  /// answer about utang or another day.
  String _phoneFallback(String text, AssistantReply local, [SmartUnavailableReason? reason]) {
    if (local.intent != AssistantIntent.unknown && !needsStoreLookup(text)) return local.message;
    final why = switch (reason) {
      SmartUnavailableReason.offline || null => "the store server can't be reached right now",
      SmartUnavailableReason.notSetUp => "the online assistant isn't set up on the server yet",
      _ => "the online assistant couldn't answer just now. Please try again in a moment",
    };
    return "I can't answer that from this phone's summary, and $why. "
        '${local.intent == AssistantIntent.unknown ? local.message : ''}'.trim();
  }

  String _unavailableNote(SmartAssistantUnavailable e) {
    if (e.reason == SmartUnavailableReason.limit) return '\n\n${e.message}';
    if (_toldUnavailable) return '';
    _toldUnavailable = true;
    switch (e.reason) {
      case SmartUnavailableReason.plan:
        return '\n\nQuestions about utang, customers and reports need the Pro plan.';
      case SmartUnavailableReason.offline:
        return '\n\nYou seem to be offline, so this answer is from the last synced summary.';
      default:
        return '';
    }
  }

  void _addReply(_ChatMessage message) {
    if (!mounted) return;
    setState(() => _messages = [..._messages, message]);
    _scrollToBottom();
  }

  void _scrollToBottom() {
    Future<void>.delayed(const Duration(milliseconds: 80), () {
      if (!_scrollController.hasClients) return;
      _scrollController.animateTo(
        _scrollController.position.maxScrollExtent + 120,
        duration: const Duration(milliseconds: 250),
        curve: Curves.easeOut,
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final snapshot = _snapshot;

    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Store Assistant'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: snapshot == null
          ? const Center(child: CircularProgressIndicator())
          : Column(
              children: [
                _AssistantSummary(snapshot: snapshot),
                Expanded(
                  child: ListView.builder(
                    controller: _scrollController,
                    padding: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 1.h),
                    itemCount: _messages.length + (_thinking ? 1 : 0),
                    itemBuilder: (context, index) {
                      if (index == _messages.length) return const _ThinkingBubble();
                      return _MessageBubble(message: _messages[index]);
                    },
                  ),
                ),
                _QuickPromptBar(
                  // Product chips only when the store has products, so the
                  // assistant never suggests checking stock that isn't there.
                  prompts: [
                    for (final p in _quickPrompts)
                      if (!p.needsProducts || snapshot.products.isNotEmpty) p,
                  ],
                  onSelected: _send,
                ),
                _Composer(
                  controller: _inputController,
                  onSend: () => _send(),
                ),
              ],
            ),
    );
  }
}

class _AssistantSummary extends StatelessWidget {
  const _AssistantSummary({required this.snapshot});

  final BusinessSnapshot snapshot;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 0),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Row(
        children: [
          Container(
            width: 42,
            height: 42,
            decoration: BoxDecoration(
              color: OwnerTheme.accent.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(
              Icons.auto_awesome_rounded,
              color: OwnerTheme.accent,
              size: 20,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  snapshot.healthLabel.toUpperCase(),
                  style: GoogleFonts.inter(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: OwnerTheme.accent,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  '${snapshot.todayTransactions} transactions today',
                  style: GoogleFonts.inter(
                    fontSize: 12,
                    color: OwnerTheme.textSecondary,
                  ),
                ),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                'PHP ${_formatAmount(snapshot.todayRevenue)}',
                style: GoogleFonts.inter(
                  fontSize: 14,
                  fontWeight: FontWeight.w800,
                  color: OwnerTheme.textPrimary,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                'Profit PHP ${_formatAmount(snapshot.todayProfit)}',
                style: GoogleFonts.inter(
                  fontSize: 11,
                  color: OwnerTheme.textMuted,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  String _formatAmount(int value) {
    final chars = value.toString().split('').reversed.toList();
    final groups = <String>[];
    for (var i = 0; i < chars.length; i += 3) {
      groups.add(chars.skip(i).take(3).toList().reversed.join());
    }
    return groups.reversed.join(',');
  }
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble({required this.message});

  final _ChatMessage message;

  @override
  Widget build(BuildContext context) {
    final isAssistant = message.isAssistant;
    return Align(
      alignment: isAssistant ? Alignment.centerLeft : Alignment.centerRight,
      child: Container(
        constraints: BoxConstraints(maxWidth: 78.w),
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        decoration: BoxDecoration(
          color: isAssistant ? Colors.white : OwnerTheme.primary,
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(14),
            topRight: const Radius.circular(14),
            bottomLeft: Radius.circular(isAssistant ? 4 : 14),
            bottomRight: Radius.circular(isAssistant ? 14 : 4),
          ),
          border: isAssistant ? Border.all(color: OwnerTheme.border) : null,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SelectableText(
              message.text,
              style: GoogleFonts.inter(
                fontSize: 13,
                height: 1.35,
                color: isAssistant ? OwnerTheme.textPrimary : Colors.white,
                fontWeight: FontWeight.w500,
              ),
            ),
            for (final card in message.cards) AssistantCard(card: card),
            if (message.actions.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: AssistantActions(actions: message.actions),
              ),
          ],
        ),
      ),
    );
  }
}

class _ThinkingBubble extends StatelessWidget {
  const _ThinkingBubble();

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)),
          const SizedBox(width: 10),
          Text('Checking the store data…', style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
        ]),
      ),
    );
  }
}

class _QuickPromptBar extends StatelessWidget {
  const _QuickPromptBar({
    required this.prompts,
    required this.onSelected,
  });

  final List<_QuickPrompt> prompts;
  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 48,
      alignment: Alignment.centerLeft,
      child: ListView.separated(
        padding: EdgeInsets.symmetric(horizontal: 4.w),
        scrollDirection: Axis.horizontal,
        itemCount: prompts.length,
        separatorBuilder: (_, __) => const SizedBox(width: 8),
        itemBuilder: (context, index) {
          final prompt = prompts[index];
          return ActionChip(
            avatar: Icon(prompt.icon, size: 16, color: OwnerTheme.primary),
            label: Text(prompt.label),
            labelStyle: GoogleFonts.inter(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: OwnerTheme.primary,
            ),
            backgroundColor: OwnerTheme.primary.withValues(alpha: 0.08),
            side: BorderSide(color: OwnerTheme.primary.withValues(alpha: 0.18)),
            onPressed: () => onSelected(prompt.query),
          );
        },
      ),
    );
  }
}

class _Composer extends StatelessWidget {
  const _Composer({
    required this.controller,
    required this.onSend,
  });

  final TextEditingController controller;
  final VoidCallback onSend;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      child: Container(
        padding: EdgeInsets.fromLTRB(4.w, 8, 4.w, 10),
        decoration: const BoxDecoration(
          color: Colors.white,
          border: Border(top: BorderSide(color: OwnerTheme.border)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(
              child: TextField(
                controller: controller,
                minLines: 1,
                maxLines: 3,
                textInputAction: TextInputAction.send,
                onSubmitted: (_) => onSend(),
                style: GoogleFonts.inter(fontSize: 14),
                decoration: InputDecoration(
                  hintText: 'Message the assistant',
                  hintStyle: GoogleFonts.inter(
                    fontSize: 14,
                    color: OwnerTheme.textMuted,
                  ),
                  contentPadding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 12,
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            SizedBox(
              width: 46,
              height: 46,
              child: IconButton.filled(
                onPressed: onSend,
                icon: const Icon(Icons.send_rounded, size: 20),
                style: IconButton.styleFrom(
                  backgroundColor: OwnerTheme.primary,
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ChatMessage {
  const _ChatMessage({
    required this.text,
    required this.isAssistant,
    required this.sentAt,
    this.cards = const [],
    this.actions = const [],
  });

  final String text;
  final bool isAssistant;
  final DateTime sentAt;
  final List<Map<String, dynamic>> cards;
  final List<Map<String, dynamic>> actions;
}

class _QuickPrompt {
  const _QuickPrompt({
    required this.label,
    required this.query,
    required this.icon,
    this.needsProducts = false,
  });

  final String label;
  final String query;
  final IconData icon;

  /// Shown only when the store has products.
  final bool needsProducts;
}
