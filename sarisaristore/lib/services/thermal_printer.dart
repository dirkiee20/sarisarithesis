import 'dart:io' show Socket;
import 'dart:typed_data';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:printing/printing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A printer belongs to this terminal and store. Never distribute an IP
/// address from the server to other terminals or across branches.
class ThermalPrinter {
  static const builtIn = 'sunmi';
  static const channel = MethodChannel('retailpro/terminal');
  static Future<bool> detected() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return false;
    try {
      return await channel.invokeMethod<bool>('available') == true;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  static String key(SharedPreferences p) =>
      'thermal_${p.getString("auth_tenant_id")}_${p.getString("auth_branch_id") ?? ""}';
  static Future<String> address() async {
    final prefs = await SharedPreferences.getInstance();
    // Preserve explicit system dialog and LAN choices on existing devices.
    final saved = prefs.getString(key(prefs));
    if (saved != null) return saved;
    return await detected() ? builtIn : '';
  }

  static bool local(String input) {
    final parts = input.split('.');
    if (parts.length != 4 ||
        parts.any((v) =>
            !RegExp(r'^(0|[1-9]\d{0,2})$').hasMatch(v) || int.parse(v) > 255))
      return false;
    final n = parts.map(int.parse).toList();
    return n.last != 255 &&
        (n.first == 10 ||
            (n.first == 192 && n[1] == 168) ||
            (n.first == 172 && n[1] >= 16 && n[1] <= 31));
  }

  static Future<void> configure(String address) async {
    if (address.isNotEmpty && address != builtIn && !local(address))
      throw ArgumentError('Enter a local printer IP address.');
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(key(prefs), address);
  }

  // Rasterize the same receipt as the PDF to preserve peso and Unicode glyphs.
  // GS v 0 accepts packed black pixels, most significant bit first.
  static Uint8List raster(Uint8List rgba, int width, int height) {
    final bytes = (width + 7) ~/ 8;
    final out = BytesBuilder();
    for (int top = 0; top < height; top += 128) {
      final rows = (height - top).clamp(1, 128);
      out.add([29, 118, 48, 0, bytes & 255, bytes >> 8, rows, 0]);
      final data = Uint8List(rows * bytes);
      for (int y = 0; y < rows; y++) {
        for (int x = 0; x < width; x++) {
          final i = ((top + y) * width + x) * 4;
          if (rgba[i + 3] > 127 && rgba[i] + rgba[i + 1] + rgba[i + 2] < 480) {
            data[y * bytes + (x >> 3)] |= 128 >> (x % 8);
          }
        }
      }
      out.add(data);
    }
    return out.takeBytes();
  }

  static Future<void> send(String ip, Uint8List pdf, int paper) async {
    if (ip == builtIn) {
      await channel.invokeMethod<void>('print', pdf);
      return;
    }
    if (!local(ip)) throw ArgumentError('Invalid printer IP.');
    final dots = paper == 58 ? 384 : 576;
    final result = BytesBuilder()..add([27, 64]);
    var pages = 0;
    await for (final page
        in Printing.raster(pdf, dpi: (dots - 1) * 25.4 / paper)) {
      if (page.width > dots) throw StateError('Check printer paper size.');
      result.add(raster(page.pixels, page.width, page.height));
      pages++;
    }
    if (pages == 0) throw StateError('No receipt to print.');
    result.add([27, 100, 4, 29, 86, 0]);
    await write(ip, result.takeBytes());
  }

  static Future<void> write(String ip, Uint8List bytes) async {
    if (!local(ip)) throw ArgumentError('Invalid printer IP.');
    final socket =
        await Socket.connect(ip, 9100, timeout: const Duration(seconds: 5));
    try {
      socket.add(bytes);
      await socket.flush().timeout(const Duration(seconds: 10));
      await socket.close();
    } finally {
      socket.destroy();
    }
  }
}
