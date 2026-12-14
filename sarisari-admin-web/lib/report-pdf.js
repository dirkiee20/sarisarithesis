// Builds a PDF of a platform report (title, period, table and totals) in the
// browser, with no extra library: landscape A4 pages, Helvetica, the table
// header repeated on each page and page numbers in the footer.

const PAGE_WIDTH = 842; // A4 landscape, in points
const PAGE_HEIGHT = 595;
const MARGIN = 36;
const ROW_HEIGHT = 16;
const FONT_SIZE = 8.5;
const HEADER_SIZE = 8.5;

// PDF's standard fonts only cover Latin-1; swap what they can't show.
function clean(text) {
  return String(text ?? '')
    .replace(/₱\s?/g, 'PHP ')
    .replace(/[\u00a0\u2007\u2009\u202f]/g, ' ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
}

function escapePdf(text) {
  return clean(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

// Helvetica glyph widths (1/1000 em) for printable ASCII, from its metrics.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

function textWidth(text, size, bold = false) {
  let units = 0;
  for (const ch of clean(text)) {
    const code = ch.charCodeAt(0);
    const base = code >= 32 && code <= 126 ? HELVETICA[code - 32] : 556;
    // Bold digits keep their width; other bold glyphs run about 7% wider.
    units += bold && !(code >= 48 && code <= 57) ? base * 1.07 : base;
  }
  return (units / 1000) * size;
}

function fit(text, width, size, bold = false) {
  const value = clean(text);
  if (textWidth(value, size, bold) <= width) return value;
  let cut = value;
  while (cut.length > 1 && textWidth(`${cut}...`, size, bold) > width) cut = cut.slice(0, -1);
  return `${cut}...`;
}

function columnWidths(columns, cells, available) {
  const natural = columns.map((column, i) => {
    const longest = Math.max(
      textWidth(column.label, HEADER_SIZE, true) + 12,
      ...cells.slice(0, 200).map((row) => textWidth(row[i], FONT_SIZE) + 12)
    );
    return Math.min(Math.max(longest, 40), 240);
  });
  // Stretch or shrink the columns to fill the page width.
  const total = natural.reduce((sum, w) => sum + w, 0);
  return natural.map((w) => (w * available) / total);
}

/**
 * @param report   { title, columns: [{key,label,type}], rows, totals }
 * @param options  { brand, subtitle, formatCell(column, value) }
 * @returns Uint8Array holding the PDF file
 */
export function buildReportPdf(report, { brand = '', subtitle = '', formatCell = (_c, v) => String(v ?? '') } = {}) {
  const columns = report.columns || [];
  const isNumeric = (column) => ['money', 'number'].includes(column.type);
  const body = (report.rows || []).map((row) => columns.map((c) => formatCell(c, row[c.key])));
  const hasTotals = report.totals && Object.keys(report.totals).length > 0;
  const totalsRow = hasTotals
    ? columns.map((c, i) => (i === 0 ? 'Total' : c.key in report.totals ? formatCell(c, report.totals[c.key]) : ''))
    : null;

  const tableWidth = PAGE_WIDTH - MARGIN * 2;
  const widths = columnWidths(columns, totalsRow ? [...body, totalsRow] : body, tableWidth);

  const pages = [];
  let ops = [];
  let y = 0;

  const text = (x, yPos, value, { size = FONT_SIZE, bold = false } = {}) => {
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${yPos.toFixed(2)} Td (${escapePdf(value)}) Tj ET`);
  };
  const line = (x1, y1, x2, y2, gray = 0.8) => {
    ops.push(`${gray} G 0.5 w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  };
  const row = (cells, { bold = false, size = FONT_SIZE } = {}) => {
    let x = MARGIN;
    cells.forEach((cell, i) => {
      const w = widths[i];
      const value = fit(cell, w - 8, size, bold);
      const tx = isNumeric(columns[i]) ? x + w - 4 - textWidth(value, size, bold) : x + 4;
      text(tx, y, value, { size, bold });
      x += w;
    });
    line(MARGIN, y - 5, MARGIN + tableWidth, y - 5, bold ? 0.4 : 0.85);
    y -= ROW_HEIGHT;
  };
  const startPage = (first) => {
    ops = [];
    y = PAGE_HEIGHT - MARGIN;
    if (first) {
      if (brand) {
        text(MARGIN, y, brand, { size: 9 });
        y -= 20;
      }
      text(MARGIN, y, report.title || 'Report', { size: 16, bold: true });
      y -= 18;
      if (subtitle) {
        text(MARGIN, y, subtitle, { size: 9 });
        y -= 22;
      }
    } else {
      text(MARGIN, y, `${report.title || 'Report'} (continued)`, { size: 9 });
      y -= 22;
    }
    row(columns.map((c) => c.label), { bold: true, size: HEADER_SIZE });
  };
  const endPage = () => pages.push(ops);

  startPage(true);
  if (body.length === 0) {
    text(MARGIN + 3, y, 'No data for this period');
    y -= ROW_HEIGHT;
  }
  for (const cells of body) {
    if (y < MARGIN + 24) {
      endPage();
      startPage(false);
    }
    row(cells);
  }
  if (totalsRow) {
    if (y < MARGIN + 24) {
      endPage();
      startPage(false);
    }
    row(totalsRow, { bold: true });
  }
  endPage();

  // Page numbers.
  pages.forEach((pageOps, i) => {
    const label = `Page ${i + 1} of ${pages.length}`;
    pageOps.push(
      `BT /F1 8 Tf ${(PAGE_WIDTH - MARGIN - textWidth(label, 8)).toFixed(2)} ${(MARGIN - 14).toFixed(2)} Td (${label}) Tj ET`
    );
  });

  // Objects: 1 catalog, 2 page tree, 3 Helvetica, 4 Helvetica-Bold, then a
  // page and its content stream for each page.
  const objects = [];
  const pageIds = pages.map((_p, i) => 5 + i * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  pages.forEach((pageOps, i) => {
    const pageId = pageIds[i];
    const stream = `0 g\n${pageOps.join('\n')}`;
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = out.length;
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  // Every character is Latin-1 by now, so one byte each.
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i += 1) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}
