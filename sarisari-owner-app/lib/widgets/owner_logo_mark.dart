import 'package:flutter/material.dart';

/// The owner app's store mark: a white store on the purple gradient, as on
/// the sign-in screen. Fills the size its parent gives it.
class OwnerLogoMark extends StatelessWidget {
  const OwnerLogoMark({super.key});

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final side = constraints.biggest.shortestSide;
        return Container(
          decoration: BoxDecoration(
            gradient: const LinearGradient(
                colors: [Color(0xFF6366F1), Color(0xFF8B5CF6)]),
            borderRadius: BorderRadius.circular(side * 0.28),
            border: Border.all(
                color: Colors.white.withValues(alpha: 0.35), width: 1),
          ),
          child: Icon(Icons.store_rounded,
              color: Colors.white, size: side * 0.55),
        );
      },
    );
  }
}
