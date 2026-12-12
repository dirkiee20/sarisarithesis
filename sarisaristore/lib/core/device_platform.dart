import 'package:flutter/foundation.dart';

/// True in the Windows app (and any other desktop build). The desktop app
/// keeps its database on the computer and works offline like the phone app,
/// but it has no phone camera.
bool get isDesktopApp =>
    !kIsWeb &&
    (defaultTargetPlatform == TargetPlatform.windows ||
        defaultTargetPlatform == TargetPlatform.linux ||
        defaultTargetPlatform == TargetPlatform.macOS);

/// Phones (and the browser) take pictures with the camera. The desktop app
/// chooses a photo file from the computer instead.
bool get takesPhotosWithCamera => !isDesktopApp;

/// The bundled product model runs with TensorFlow Lite, which ships only
/// with the phone apps. Everywhere else the server recognizes products.
bool get canRunOnDeviceModel =>
    !kIsWeb &&
    (defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS);
