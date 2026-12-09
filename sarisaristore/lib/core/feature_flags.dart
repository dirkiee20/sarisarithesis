/// Features that are built but switched off.
class FeatureFlags {
  FeatureFlags._();

  /// Restock by photo (image recognition). On by default; build with
  /// `--dart-define=PHOTO_RESTOCK=false` to hide it (and set
  /// PHOTO_RESTOCK_ENABLED=false on the backend).
  static const bool photoRestock =
      bool.fromEnvironment('PHOTO_RESTOCK', defaultValue: true);
}
