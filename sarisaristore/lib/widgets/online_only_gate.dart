import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// The browser version works online only (it keeps no database between
/// visits), so while the browser is offline it covers the app with a
/// message. The phone app works offline as before and never shows it.
class OnlineOnlyGate extends StatefulWidget {
  const OnlineOnlyGate({super.key, required this.child});

  final Widget child;

  @override
  State<OnlineOnlyGate> createState() => _OnlineOnlyGateState();
}

class _OnlineOnlyGateState extends State<OnlineOnlyGate> {
  bool _offline = false;
  StreamSubscription<List<ConnectivityResult>>? _subscription;

  @override
  void initState() {
    super.initState();
    if (!kIsWeb) return;
    Connectivity().checkConnectivity().then(_update).catchError((_) {});
    _subscription = Connectivity().onConnectivityChanged.listen(_update, onError: (_) {});
  }

  void _update(List<ConnectivityResult> results) {
    final offline = results.isEmpty || results.every((r) => r == ConnectivityResult.none);
    if (mounted && offline != _offline) setState(() => _offline = offline);
  }

  @override
  void dispose() {
    _subscription?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!kIsWeb) return widget.child;
    return Stack(
      children: [
        widget.child,
        if (_offline)
          Positioned.fill(
            child: Material(
              color: const Color(0xF2F8FAFC),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 420),
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.wifi_off_rounded, size: 48, color: Color(0xFF7F8C8D)),
                        const SizedBox(height: 16),
                        Text(
                          'You are offline',
                          style: GoogleFonts.inter(fontSize: 20, fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'The web version of SariSari Pro needs an internet connection. '
                          'It will continue when you are back online. To sell without '
                          'internet, use the phone app.',
                          textAlign: TextAlign.center,
                          style: GoogleFonts.inter(fontSize: 14, height: 1.45, color: const Color(0xFF475569)),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}
