import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

/// google_fonts looks for Inter in the app's assets before downloading it;
/// tests cannot download, so serve it (as Roboto from the Flutter SDK).
/// Call from setUpAll.
void serveInterFontForTests() {
  GoogleFonts.config.allowRuntimeFetching = false;
  const weights = ['Thin', 'ExtraLight', 'Light', 'Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black'];
  final root = Platform.environment['FLUTTER_ROOT'] ?? '';
  final font = File('$root/bin/cache/artifacts/material_fonts/Roboto-Regular.ttf');
  final bytes = font.existsSync() ? font.readAsBytesSync() : Uint8List(0);
  final manifest = {
    for (final w in weights) 'fonts/Inter-$w.ttf': [{'asset': 'fonts/Inter-$w.ttf'}],
  };
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMessageHandler('flutter/assets', (message) async {
    final key = Uri.decodeFull(utf8.decode(message!.buffer.asUint8List(message.offsetInBytes, message.lengthInBytes)));
    if (key == 'AssetManifest.bin') return const StandardMessageCodec().encodeMessage(manifest);
    if (key.startsWith('fonts/Inter-')) return ByteData.sublistView(bytes);
    return null;
  });
  rootBundle.clear();
}
