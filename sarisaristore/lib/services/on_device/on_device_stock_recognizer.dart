// The on-phone model uses TensorFlow Lite through dart:ffi, which browsers
// don't have. The web build gets a stand-in that always uses the cloud.
export 'on_device_stock_recognizer_stub.dart'
    if (dart.library.ffi) 'on_device_stock_recognizer_io.dart';
