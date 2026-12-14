import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// A report's text (the same CSV the download saves), read back into parts
/// so it can be shown on screen before it is downloaded.
///
/// The reports are laid out as: a title line, a few "Label: value" lines
/// (branch, period, generated), then sections. A section starts with an
/// upper-case line ending in ":" ("TOP PRODUCTS:") and holds either
/// "Label: value" lines or a table (a header row, then rows, comma separated
/// with "quotes" around cells that need them).
class ReportPreviewData {
  ReportPreviewData({required this.title, required this.meta, required this.sections});

  final String title;
  final List<MapEntry<String, String>> meta;
  final List<ReportSection> sections;

  /// "TOP PRODUCTS:" or "LOW STOCK ITEMS (≤10 units):", not "Note: text".
  static bool _isHeading(String line) {
    if (!line.endsWith(':') || line.contains(': ') || line.contains(',')) return false;
    final name = line.split('(').first.trim().replaceAll(':', '');
    return name.isNotEmpty && name == name.toUpperCase() && name.contains(RegExp('[A-Z]'));
  }

  factory ReportPreviewData.parse(String text) {
    final lines = text.replaceAll('\r\n', '\n').split('\n');
    var i = 0;
    while (i < lines.length && lines[i].trim().isEmpty) {
      i++;
    }
    final title = i < lines.length ? lines[i++].trim() : 'Report';
    final meta = <MapEntry<String, String>>[];
    final sections = <ReportSection>[];
    ReportSection? current;

    for (; i < lines.length; i++) {
      final line = lines[i].trim();
      if (line.isEmpty) {
        // A blank line ends a table; "Label: value" lines may follow.
        if (current != null) current.closed = true;
        continue;
      }
      if (_isHeading(line)) {
        current = ReportSection(line.substring(0, line.length - 1).trim());
        sections.add(current);
        continue;
      }
      final pair = _pair(line);
      if (current == null) {
        if (pair != null) {
          meta.add(pair);
        } else {
          meta.add(MapEntry('', line));
        }
        continue;
      }
      final inTable = current.header.isNotEmpty && !current.closed;
      if (!inTable && pair != null) {
        current.pairs.add(pair);
        continue;
      }
      if (!inTable && !line.contains(',')) {
        // A plain sentence (a note), not a table.
        current.pairs.add(MapEntry('', line));
        continue;
      }
      final cells = splitCsv(line);
      if (current.header.isEmpty || current.closed) {
        if (current.closed && current.header.isNotEmpty) {
          // A second table under the same heading: start a new section.
          current = ReportSection('');
          sections.add(current);
        }
        current.header = cells;
      } else {
        current.rows.add(cells);
      }
    }
    return ReportPreviewData(title: title, meta: meta, sections: sections);
  }

  /// "Total Revenue: ₱1,200.00" → (Total Revenue, ₱1,200.00). Not a CSV row.
  static MapEntry<String, String>? _pair(String line) {
    if (line.startsWith('"')) return null;
    final at = line.indexOf(': ');
    if (at <= 0) return null;
    final label = line.substring(0, at);
    if (label.contains(',')) return null;
    return MapEntry(label.trim(), line.substring(at + 2).trim());
  }

  /// One CSV line into cells ("a ""quoted"" cell" keeps its quotes).
  static List<String> splitCsv(String line) {
    final cells = <String>[];
    final cell = StringBuffer();
    var quoted = false;
    for (var i = 0; i < line.length; i++) {
      final c = line[i];
      if (quoted) {
        if (c == '"') {
          if (i + 1 < line.length && line[i + 1] == '"') {
            cell.write('"');
            i++;
          } else {
            quoted = false;
          }
        } else {
          cell.write(c);
        }
      } else if (c == '"') {
        quoted = true;
      } else if (c == ',') {
        cells.add(cell.toString().trim());
        cell.clear();
      } else {
        cell.write(c);
      }
    }
    cells.add(cell.toString().trim());
    return cells;
  }
}

class ReportSection {
  ReportSection(this.title);

  final String title;
  final List<MapEntry<String, String>> pairs = [];
  List<String> header = const [];
  final List<List<String>> rows = [];

  /// A blank line came after the table.
  bool closed = false;

  bool get hasTable => header.isNotEmpty;
}

/// Shows a report before it is downloaded: its summary figures and tables,
/// with Close and Download at the bottom and Share (where the phone can)
/// at the top right. Pops true when the person downloads it.
class ReportPreviewScreen extends StatefulWidget {
  const ReportPreviewScreen({
    super.key,
    required this.content,
    required this.fileName,
    required this.onDownload,
    this.onShare,
    this.accent = const Color(0xFF2C3E50),
  });

  /// The report text, exactly as the file will hold it.
  final String content;

  /// The file it will be saved as, shown under the title.
  final String fileName;

  /// Saves the file. Returns a line saying where, or null if it failed.
  final Future<String?> Function() onDownload;

  /// Shares the saved file or the text, where the phone can.
  final Future<void> Function()? onShare;

  final Color accent;

  @override
  State<ReportPreviewScreen> createState() => _ReportPreviewScreenState();
}

class _ReportPreviewScreenState extends State<ReportPreviewScreen> {
  late final ReportPreviewData _data = ReportPreviewData.parse(widget.content);
  bool _saving = false;
  String? _savedTo;

  Future<void> _download() async {
    setState(() => _saving = true);
    String? where;
    try {
      where = await widget.onDownload();
    } catch (e) {
      where = null;
    }
    if (!mounted) return;
    setState(() {
      _saving = false;
      _savedTo = where;
    });
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(where ?? 'Could not save the report. Check storage permission and try again.'),
      backgroundColor: where == null ? const Color(0xFFB91C1C) : const Color(0xFF15803D),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    return Scaffold(
      backgroundColor: const Color(0xFFF5F7FA),
      appBar: AppBar(
        title: const Text('Report preview'),
        // Share sits up here so the bottom bar keeps room for Close and
        // Download on a phone; three buttons there squeezed Share's label.
        actions: [
          if (widget.onShare != null)
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: TextButton.icon(
                key: const Key('report-preview-share'),
                onPressed: _saving ? null : () => widget.onShare!(),
                icon: const Icon(Icons.ios_share_rounded, size: 18),
                label: const Text('Share'),
              ),
            ),
        ],
      ),
      body: ListView(
        key: const Key('report-preview'),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(color: widget.accent, borderRadius: BorderRadius.circular(14)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(_titleCase(d.title),
                  style: GoogleFonts.inter(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800)),
              const SizedBox(height: 6),
              for (final m in d.meta)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(m.key.isEmpty ? m.value : '${m.key}: ${m.value}',
                      style: GoogleFonts.inter(color: Colors.white70, fontSize: 12.5)),
                ),
              const SizedBox(height: 6),
              Text(widget.fileName, style: GoogleFonts.inter(color: Colors.white54, fontSize: 11.5)),
            ]),
          ),
          for (final s in d.sections) _section(s),
          if (_savedTo != null) ...[
            const SizedBox(height: 12),
            Text(_savedTo!, style: GoogleFonts.inter(fontSize: 12.5, color: const Color(0xFF15803D))),
          ],
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: Row(children: [
            Expanded(
              child: OutlinedButton(
                onPressed: () => Navigator.of(context).pop(_savedTo != null),
                child: const Text('Close'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              flex: 2,
              child: FilledButton.icon(
                key: const Key('report-preview-download'),
                style: FilledButton.styleFrom(backgroundColor: widget.accent),
                onPressed: _saving ? null : _download,
                icon: const Icon(Icons.download_rounded, size: 18),
                label: Text(_saving ? 'Saving...' : (_savedTo == null ? 'Download CSV' : 'Download again')),
              ),
            ),
          ]),
        ),
      ),
    );
  }

  Widget _section(ReportSection s) {
    return Container(
      margin: const EdgeInsets.only(top: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (s.title.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(_titleCase(s.title),
                style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w800, color: const Color(0xFF0F172A))),
          ),
        for (final p in s.pairs)
          if (p.key.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Text(p.value, style: GoogleFonts.inter(fontSize: 12.5, color: const Color(0xFF64748B), height: 1.4)),
            )
          else
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(
                child: Text(p.key, style: GoogleFonts.inter(fontSize: 13, color: const Color(0xFF475569))),
              ),
              const SizedBox(width: 12),
              Flexible(
                child: Text(p.value,
                    textAlign: TextAlign.right,
                    style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w700, color: const Color(0xFF0F172A))),
              ),
            ]),
          ),
        if (s.hasTable) _table(s),
      ]),
    );
  }

  Widget _table(ReportSection s) {
    if (s.rows.isEmpty) {
      return Text('Nothing in this period.', style: GoogleFonts.inter(fontSize: 12.5, color: const Color(0xFF64748B)));
    }
    final columns = s.header.length;
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: DataTable(
        headingRowHeight: 34,
        dataRowMinHeight: 30,
        dataRowMaxHeight: 40,
        horizontalMargin: 4,
        columnSpacing: 18,
        headingTextStyle: GoogleFonts.inter(fontSize: 12, fontWeight: FontWeight.w700, color: const Color(0xFF475569)),
        dataTextStyle: GoogleFonts.inter(fontSize: 12.5, color: const Color(0xFF0F172A)),
        columns: [for (final h in s.header) DataColumn(label: Text(h))],
        rows: [
          for (final r in s.rows)
            DataRow(cells: [
              for (var c = 0; c < columns; c++) DataCell(Text(c < r.length ? r[c] : '')),
            ]),
        ],
      ),
    );
  }

  /// "TOP PRODUCTS" → "Top products", "LOW STOCK ITEMS (≤10 units)" →
  /// "Low stock items (≤10 units)"; leaves other titles alone.
  static String _titleCase(String s) {
    final cut = s.indexOf('(');
    final head = cut < 0 ? s : s.substring(0, cut);
    if (head != head.toUpperCase()) return s;
    final lower = head.toLowerCase();
    final rest = cut < 0 ? '' : s.substring(cut);
    return lower.isEmpty ? s : lower[0].toUpperCase() + lower.substring(1) + rest;
  }
}
