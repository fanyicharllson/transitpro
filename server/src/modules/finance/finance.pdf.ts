import PDFDocument from 'pdfkit';

// Small PDF toolkit for the monthly reports (PDFKit, built-in Helvetica: no font file to ship).
// The look follows the design's report page: agency line, big title, number boxes, light tables.

const INK = '#0e1726';
const MUTED = '#5b6576';
const LINE = '#dce2ec';
const BLUE = '#1e4fd8';
const RED = '#b42318';
const GREEN = '#146c43';
const M = 48; // page margin

export type Doc = PDFKit.PDFDocument;
export type Tone = 'red' | 'green';
const TONE_COLOR: Record<Tone, string> = { red: RED, green: GREEN };
const color = (tone?: Tone) => (tone ? TONE_COLOR[tone] : INK);

// Helvetica has no arrow: "Douala → Yaoundé" is printed "Douala - Yaoundé"
export const pdfText = (s: string) => [...s.replaceAll('→', '-')].filter((ch) => (ch.codePointAt(0) ?? 0) <= 0xff || ch === '•').join('');

export function newDoc(title: string): Doc {
  return new PDFDocument({ size: 'A4', margin: M, bufferPages: true, info: { Title: title, Author: 'TransitPro' } });
}

const width = (doc: Doc) => doc.page.width - 2 * M;

export function header(doc: Doc, agencyLine: string, title: string, subtitle: string) {
  doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED).text(pdfText(agencyLine.toUpperCase()), M, M, { width: width(doc) - 110 });
  doc.font('Helvetica-Bold').fontSize(16).fillColor(INK).text('Transit', doc.page.width - M - 100, M, { continued: true }).fillColor(BLUE).text('Pro');
  doc.font('Helvetica-Bold').fontSize(22).fillColor(INK).text(pdfText(title), M, M + 26, { width: width(doc) });
  doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(pdfText(subtitle), { width: width(doc) });
  doc.moveDown(0.6);
  doc.moveTo(M, doc.y).lineTo(doc.page.width - M, doc.y).lineWidth(1.5).strokeColor(INK).stroke();
  doc.moveDown(1);
}

// The row of number boxes: label, big value, small line under it
export function kpis(doc: Doc, boxes: { label: string; value: string; note: string; tone?: Tone }[]) {
  const gap = 10;
  const w = (width(doc) - gap * (boxes.length - 1)) / boxes.length;
  const top = doc.y;
  const h = 70;
  boxes.forEach((b, i) => {
    const x = M + i * (w + gap);
    doc.roundedRect(x, top, w, h, 8).lineWidth(0.8).strokeColor(LINE).stroke();
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(pdfText(b.label), x + 10, top + 9, { width: w - 20 });
    doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text(pdfText(b.value), x + 10, top + 23, { width: w - 20 });
    doc.font('Helvetica').fontSize(8).fillColor(color(b.tone)).text(pdfText(b.note), x + 10, top + 44, { width: w - 20 });
  });
  doc.y = top + h + 18;
  doc.x = M;
}

export function section(doc: Doc, title: string) {
  if (doc.y > doc.page.height - 140) doc.addPage();
  doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(pdfText(title), M, doc.y);
  doc.moveDown(0.5);
}

export interface Column {
  title: string;
  width: number; // share of the table width
  align?: 'left' | 'right';
}

// A table with a header rule; the last row can be a bold total. Long tables continue on the next page.
export function table(doc: Doc, columns: Column[], rows: { cells: string[]; tone?: (Tone | undefined)[]; bold?: boolean }[], x = M, w = width(doc)) {
  const total = columns.reduce((n, c) => n + c.width, 0);
  const widths = columns.map((c) => (c.width / total) * w);
  const drawHeader = () => {
    let cx = x;
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED);
    const y = doc.y;
    columns.forEach((c, i) => {
      doc.text(pdfText(c.title), cx + 3, y, { width: widths[i] - 6, align: c.align ?? 'left' });
      cx += widths[i];
    });
    doc.y = y + 14;
    doc.moveTo(x, doc.y).lineTo(x + w, doc.y).lineWidth(1).strokeColor(INK).stroke();
    doc.y += 5;
  };
  drawHeader();
  for (const r of rows) {
    if (doc.y > doc.page.height - 90) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    let cx = x;
    doc.font(r.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    const heights = r.cells.map((cell, i) => doc.heightOfString(pdfText(cell), { width: widths[i] - 6 }));
    r.cells.forEach((cell, i) => {
      doc.fillColor(color(r.tone?.[i])).text(pdfText(cell), cx + 3, y, { width: widths[i] - 6, align: columns[i].align ?? 'left' });
      cx += widths[i];
    });
    doc.y = y + Math.max(...heights) + 5;
    doc.moveTo(x, doc.y - 2).lineTo(x + w, doc.y - 2).lineWidth(0.5).strokeColor(LINE).stroke();
  }
  doc.x = M;
  doc.moveDown(0.8);
}

// Two small key / value lists side by side ("Parcels" and "Cash handed in")
export function pairs(doc: Doc, left: { title: string; rows: [string, string, Tone?][] }, right: { title: string; rows: [string, string, Tone?][] }) {
  if (doc.y > doc.page.height - 200) doc.addPage();
  const top = doc.y;
  const half = (width(doc) - 24) / 2;
  const list = (x: number, block: typeof left) => {
    doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(pdfText(block.title), x, top, { width: half });
    let y = top + 20;
    for (const [k, v, tone] of block.rows) {
      doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(pdfText(k), x, y, { width: half * 0.62 });
      doc.font('Helvetica-Bold').fontSize(9).fillColor(color(tone)).text(pdfText(v), x + half * 0.62, y, { width: half * 0.38, align: 'right' });
      y += 17;
      doc.moveTo(x, y - 4).lineTo(x + half, y - 4).lineWidth(0.5).strokeColor(LINE).stroke();
    }
    return y;
  };
  const end = Math.max(list(M, left), list(M + half + 24, right));
  doc.y = end + 12;
  doc.x = M;
}

export function note(doc: Doc, text: string) {
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(pdfText(text), M, doc.y, { width: width(doc) });
  doc.moveDown(0.6);
}

// "Amounts in FCFA..." and "Page 1 of 3" on every page, then the bytes
export function finish(doc: Doc, footer: string): Promise<Buffer> {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - M + 10;
    doc.page.margins.bottom = 0; // writing in the margin must not open a new page
    doc.moveTo(M, y - 8).lineTo(doc.page.width - M, y - 8).lineWidth(0.5).strokeColor(LINE).stroke();
    doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(pdfText(footer), M, y, { width: width(doc) - 80 });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, doc.page.width - M - 80, y, { width: 80, align: 'right' });
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}
