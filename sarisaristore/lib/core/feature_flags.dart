/// Features that are built but switched off.
class FeatureFlags {
  FeatureFlags._();

  /// Restock by photo (image recognition). Off for now, on the thesis panel's
  /// recommendation; the code stays in place. To turn it back on, build with
  /// `--dart-define=PHOTO_RESTOCK=true` and set PHOTO_RESTOCK_ENABLED=true on
  /// the backend.
  static const bool photoRestock =
      bool.fromEnvironment('PHOTO_RESTOCK', defaultValue: false);
}
