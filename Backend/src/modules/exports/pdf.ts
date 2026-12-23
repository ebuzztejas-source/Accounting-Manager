import PDFDocument from 'pdfkit';
import { LRUCache } from 'lru-cache';
import { getStorage } from '../../lib/storage.js';
import { logger } from '../../logger.js';
import type { CompanyProfile, TableColumn, TableData } from './types.js';

interface LetterheadImage {
  image: Buffer | null;
  mime: string | null;
}

const letterheadCache = new LRUCache<string, LetterheadImage>({
  max: 200,
  ttl: 10 * 60 * 1000,
});

export function money(value: unknown, currency = 'TZS'): string {
  const num = Number(value ?? 0);
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(num) ? num : 0);
  return currency === 'TZS' ? `TSh ${formatted}` : `${currency} ${formatted}`;
}

async function letterheadFor(company: CompanyProfile): Promise<LetterheadImage> {
  const key = company.letterheadKey ?? company.logoKey;
  const cacheKey = `${company.name}${key ?? ''}`;
  const cached = letterheadCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const result: LetterheadImage = { image: null, mime: null };
  if (key) {
    try {
      const storage = getStorage();
      const head = await storage.head(key);
      const mime = head.mime ?? 'image/png';
      if (mime.startsWith('image/')) {
        result.image = await storage.get(key);
        result.mime = mime;
      }
    } catch (error) {
      logger.warn({ err: error, key }, 'letterhead fetch failed; using text header');
    }
  }
  letterheadCache.set(cacheKey, result);
  return result;
}

function collect(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

interface PdfMeta {
  company: CompanyProfile;
  title: string;
  subtitle?: string | undefined;
  generatedBy?: string | null | undefined;
  generatedAt?: string | undefined;
}

function newDoc(
  meta: PdfMeta,
  opts?: { size?: 'A4' | 'A5'; landscape?: boolean; margin?: number },
): { doc: PDFKit.PDFDocument; done: Promise<Buffer> } {
  // A5 landscape = 210mm x 148mm (same width as A4 portrait).
  const size = opts?.size === 'A5' && opts.landscape ? [595.28, 419.53] : (opts?.size ?? 'A4');
  const doc = new PDFDocument({ size, margin: opts?.margin ?? 50, bufferPages: true });
  const done = collect(doc);
  const drawFooter = (pageIndex: number) => {
    doc.switchToPage(pageIndex);
    doc.fontSize(8).fillColor('#666666');
    doc.text(`${meta.title} — page ${pageIndex + 1}`, 50, doc.page.height - 60, {
      width: doc.page.width - 100,
      align: 'center',
      lineBreak: false,
    });
    doc.fillColor('#000000');
  };
  doc.on('pageAdded', () => {
    const range = doc.bufferedPageRange();
    drawFooter(range.start + range.count - 1);
  });
  drawFooter(0);
  return { doc, done };
}

async function drawLetterhead(
  doc: PDFKit.PDFDocument,
  meta: PdfMeta,
): Promise<number> {
  const company = meta.company;
  const letterhead = await letterheadFor(company);
  let y = 50;
  if (letterhead.image) {
    try {
      doc.image(letterhead.image, 50, y, { fit: [250, 80] });
      y += 90;
    } catch {
      y = drawTextHeader(doc, meta, y);
    }
  } else {
    y = drawTextHeader(doc, meta, y);
  }
  doc.moveTo(50, y).lineTo(doc.page.width - 50, y).strokeColor('#999999').lineWidth(0.5).stroke();
  doc.strokeColor('#000000');
  return y + 20;
}

function drawTextHeader(doc: PDFKit.PDFDocument, meta: PdfMeta, y: number): number {
  const company = meta.company;
  doc.fontSize(16).font('Helvetica-Bold').text(company.legalName ?? company.name, 50, y);
  doc.fontSize(9).font('Helvetica');
  const lines = [
    company.tin ? `TIN: ${company.tin}` : null,
    company.vrn ? `VRN: ${company.vrn}` : null,
    [company.address, company.city].filter(Boolean).join(', ') || null,
    [company.phone, company.email].filter(Boolean).join(' | ') || null,
  ].filter(Boolean) as string[];
  for (const line of lines) doc.text(line, 50, doc.y + 2);
  return doc.y + 8;
}

function metaLine(doc: PDFKit.PDFDocument, label: string, value: unknown, y?: number) {
  doc.fontSize(9).font('Helvetica');
  if (y !== undefined) doc.y = y;
  doc.text(`${label}: `, { continued: true, lineBreak: false }).font('Helvetica-Bold').text(String(value ?? '—'));
  doc.font('Helvetica');
}

// ---------------- Report PDF ----------------

export async function renderReportPdf(data: TableData & PdfMeta & { period?: string | undefined }): Promise<Buffer> {
  const { doc, done } = newDoc(data);
  let y = await drawLetterhead(doc, data);
  doc.fontSize(14).font('Helvetica-Bold').text(data.title, 50, y);
  y = doc.y + 4;
  if (data.period) {
    metaLine(doc, 'Period', data.period, y);
    y = doc.y + 2;
  }
  if (data.subtitle) {
    metaLine(doc, 'Details', data.subtitle, y);
    y = doc.y + 2;
  }
  if (data.generatedBy) {
    metaLine(doc, 'Generated by', data.generatedBy, y);
    y = doc.y + 2;
  }
  metaLine(doc, 'Generated at', data.generatedAt ?? new Date().toISOString(), y);
  y = doc.y + 14;

  const columns: TableColumn[] = data.columns;
  const usable = doc.page.width - 100;
  const colWidth = usable / columns.length;
  const drawRow = (cells: string[], bold = false) => {
    if (y > doc.page.height - 80) {
      doc.addPage();
      y = 60;
    }
    doc.fontSize(8).font(bold ? 'Helvetica-Bold' : 'Helvetica');
    let x = 50;
    cells.forEach((cell) => {
      doc.text(cell, x, y, { width: colWidth - 4, lineBreak: false });
      x += colWidth;
    });
    y = doc.y + 4;
    doc.moveTo(50, y - 2).lineTo(doc.page.width - 50, y - 2).strokeColor('#dddddd').lineWidth(0.3).stroke();
    doc.strokeColor('#000000');
  };

  drawRow(columns.map((c) => c.label), true);
  for (const row of data.rows) {
    drawRow(
      columns.map((c) => {
        const value = row[c.key];
        if (value === null || value === undefined) return '';
        if (c.type === 'money') return money(value, data.company.baseCurrency);
        if (c.type === 'date' && typeof value === 'string') return value.slice(0, 10);
        return String(value);
      }),
    );
  }
  if (data.totals) {
    drawRow(
      columns.map((c, i) =>
        i === 0
          ? data.totals!.label
          : c.type === 'money'
            ? money(data.totals!.values[c.key] ?? 0, data.company.baseCurrency)
            : String(data.totals!.values[c.key] ?? ''),
      ),
      true,
    );
  }
  doc.end();
  return done;
}

// ---------------- Document PDF (invoice / quotation / bill / voucher / payslip) ----------------

export interface DocLine {
  description: string;
  quantity?: string | number | undefined;
  unit?: string | null | undefined;
  unitPrice?: string | number | undefined;
  taxRate?: string | number | undefined;
  amount?: string | number | undefined;
}

export interface DocSpec {
  kind: 'invoice' | 'quotation' | 'bill' | 'voucher' | 'payslip' | 'expense';
  number: string;
  dateLabel: string;
  dateValue: string;
  secondLabel?: string | undefined;
  secondValue?: string | undefined;
  partyLabel: string;
  partyName: string;
  partyMeta?: string[] | undefined;
  projectSite?: string | undefined;
  lines: DocLine[];
  columns: string[];
  lineCells: (line: DocLine) => string[];
  totals: Array<{ label: string; value: string }>;
  notes?: string | null | undefined;
  terms?: string | null | undefined;
  bankDetails?: string[] | undefined;
  signatureLabel?: string | undefined;
  extra?: Array<{ label: string; value: string }> | undefined;
}

export async function renderDocumentPdf(meta: PdfMeta, spec: DocSpec): Promise<Buffer> {
  const { doc, done } = newDoc(meta);
  let y = await drawLetterhead(doc, meta);
  doc.fontSize(16).font('Helvetica-Bold').text(spec.number, 50, y, { width: doc.page.width - 300 });
  doc.fontSize(10).font('Helvetica').text(spec.kind.toUpperCase(), doc.page.width - 250, y, {
    width: 200,
    align: 'right',
  });
  y = doc.y + 10;

  doc.fontSize(9).font('Helvetica');
  const left = [
    [spec.dateLabel, spec.dateValue],
    spec.secondLabel ? [spec.secondLabel, spec.secondValue ?? ''] : null,
  ].filter(Boolean) as Array<[string, string]>;
  for (const [label, value] of left) {
    metaLine(doc, label, value, y);
    y = doc.y + 2;
  }
  y += 6;

  doc.font('Helvetica-Bold').text(`${spec.partyLabel}: `, 50, y, { continued: true, lineBreak: false })
    .font('Helvetica').text(spec.partyName);
  y = doc.y + 2;
  for (const line of spec.partyMeta ?? []) {
    doc.text(line, 50, y);
    y = doc.y + 1;
  }
  if (spec.projectSite) {
    doc.text(spec.projectSite, 50, y);
    y = doc.y + 1;
  }
  for (const extra of spec.extra ?? []) {
    doc.text(`${extra.label}: ${extra.value}`, 50, y);
    y = doc.y + 1;
  }
  y += 10;

  // items table
  const usable = doc.page.width - 100;
  const colWidth = usable / spec.columns.length;
  const drawCells = (cells: string[], bold = false) => {
    if (y > doc.page.height - 140) {
      doc.addPage();
      y = 60;
    }
    doc.fontSize(8).font(bold ? 'Helvetica-Bold' : 'Helvetica');
    let x = 50;
    cells.forEach((cell) => {
      doc.text(cell, x, y, { width: colWidth - 4 });
      x += colWidth;
    });
    y = Math.max(doc.y, y + 12) + 2;
  };
  drawCells(spec.columns, true);
  for (const line of spec.lines) drawCells(spec.lineCells(line));
  y += 6;

  // totals (right aligned block)
  const totalX = doc.page.width - 250;
  for (const total of spec.totals) {
    if (y > doc.page.height - 120) {
      doc.addPage();
      y = 60;
    }
    doc.fontSize(9).font('Helvetica').text(total.label, totalX, y, { width: 110, align: 'right', lineBreak: false });
    doc.font('Helvetica-Bold').text(total.value, totalX + 115, y, { width: 110, align: 'right', lineBreak: false });
    y = doc.y + 4;
  }
  y += 8;

  if (spec.bankDetails?.length) {
    doc.fontSize(8).font('Helvetica').fillColor('#444444');
    doc.text('Bank details:', 50, y);
    y = doc.y + 2;
    for (const line of spec.bankDetails) {
      doc.text(line, 55, y);
      y = doc.y + 1;
    }
    doc.fillColor('#000000');
    y += 6;
  }
  if (spec.notes) {
    doc.fontSize(8).font('Helvetica').text(`Notes: ${spec.notes}`, 50, y, { width: usable });
    y = doc.y + 6;
  }
  if (spec.terms) {
    doc.fontSize(8).font('Helvetica').text(`Terms: ${spec.terms}`, 50, y, { width: usable });
    y = doc.y + 16;
  }
  // signature line
  const sigY = Math.min(y + 30, doc.page.height - 90);
  doc.moveTo(50, sigY).lineTo(220, sigY).stroke();
  doc.fontSize(8).text(spec.signatureLabel ?? 'Authorised signature', 50, sigY + 4, { width: 170 });
  doc.end();
  return done;
}

// ---------------- Tax invoice PDF (TRA-style layout) ----------------

export interface InvoicePdfLine {
  description: string;
  quantity: string;
  unit: string | null;
  unitPrice: string;
  /** Line amount before VAT (CTS column). */
  amount: string;
  /** Line VAT amount. */
  vat: string;
  /** Line total including VAT. */
  total: string;
}

export interface InvoicePdfSpec {
  number: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  clientName: string;
  clientTin?: string | null | undefined;
  clientMeta?: string[] | undefined;
  projectSite?: string | undefined;
  vatLabel: string;
  lines: InvoicePdfLine[];
  totals: Array<{ label: string; value: string; bold?: boolean | undefined }>;
  notes?: string | null | undefined;
  terms?: string | null | undefined;
}

function drawInvoiceCompanyBlock(
  doc: PDFKit.PDFDocument,
  company: CompanyProfile,
  y: number,
  width: number,
): number {
  doc.fontSize(14).font('Helvetica-Bold')
    .text(company.legalName ?? company.name, 50, y, { width });
  let cy = doc.y + 3;
  doc.fontSize(9).font('Helvetica');
  const address = [company.address, company.city].filter(Boolean).join(', ');
  if (address) {
    doc.text(address, 50, cy, { width });
    cy = doc.y + 1;
  }
  const tinVat = [
    company.tin ? `TIN: ${company.tin}` : null,
    company.vrn ? `VAT: ${company.vrn}` : null,
  ].filter(Boolean).join('   ');
  if (tinVat) {
    doc.font('Helvetica-Bold').text(tinVat, 50, cy, { width });
    cy = doc.y + 1;
  }
  const contact = [company.phone, company.email].filter(Boolean).join(' | ');
  if (contact) {
    doc.font('Helvetica').text(contact, 50, cy, { width });
    cy = doc.y;
  }
  return cy;
}

export async function renderInvoicePdf(meta: PdfMeta, spec: InvoicePdfSpec): Promise<Buffer> {
  const { doc, done } = newDoc(meta, { size: 'A5', landscape: true });
  const company = meta.company;
  const usable = doc.page.width - 100;
  const rightW = 190;
  const rightX = doc.page.width - 50 - rightW;

  // ---- Header: company block left, TAX INVOICE title right ----
  const letterhead = await letterheadFor(company);
  let leftBottom: number;
  if (letterhead.image) {
    try {
      doc.image(letterhead.image, 50, 50, { fit: [240, 90] });
      leftBottom = 148;
    } catch {
      leftBottom = drawInvoiceCompanyBlock(doc, company, 50, usable - rightW - 10);
    }
  } else {
    leftBottom = drawInvoiceCompanyBlock(doc, company, 50, usable - rightW - 10);
  }

  let ty = 50;
  doc.fontSize(17).font('Helvetica-Bold')
    .text('TAX INVOICE', rightX, ty, { width: rightW, align: 'right' });
  ty = doc.y + 2;
  doc.fontSize(10).font('Helvetica-Bold')
    .text(`No. ${spec.number}`, rightX, ty, { width: rightW, align: 'right' });
  ty = doc.y + 1;
  doc.fontSize(9).font('Helvetica')
    .text(`DATE: ${spec.issueDate}`, rightX, ty, { width: rightW, align: 'right' });
  ty = doc.y;
  doc.text(`Due: ${spec.dueDate}`, rightX, ty, { width: rightW, align: 'right' });
  const rightBottom = doc.y;

  let y = Math.max(leftBottom, rightBottom) + 12;
  doc.moveTo(50, y).lineTo(doc.page.width - 50, y).strokeColor('#0F2A43').lineWidth(1).stroke();
  doc.strokeColor('#000000');
  y += 12;

  // ---- Bill To ----
  doc.fontSize(9).font('Helvetica-Bold').text('Bill To:', 50, y);
  y = doc.y + 1;
  doc.fontSize(11).font('Helvetica-Bold')
    .text(spec.clientName, 50, y, { width: usable });
  y = doc.y + 1;
  doc.fontSize(9).font('Helvetica');
  for (const line of spec.clientMeta ?? []) {
    if (line) {
      doc.text(line, 50, y, { width: usable });
      y = doc.y;
    }
  }
  if (spec.clientTin) {
    doc.font('Helvetica-Bold').text(`TIN: ${spec.clientTin}`, 50, y, { width: usable });
    y = doc.y;
  }
  if (spec.projectSite) {
    doc.font('Helvetica').text(spec.projectSite, 50, y, { width: usable });
    y = doc.y;
  }
  y += 10;

  // ---- Items table ----
  const descW = usable - 40 - 80 - 80 - 64 - 80;
  const cols = [
    { label: 'QTY', w: 40, align: 'left' as const },
    { label: 'PARTICULARS', w: descW, align: 'left' as const },
    { label: `@ ${spec.currency}`, w: 80, align: 'right' as const },
    { label: 'CTS.', w: 80, align: 'right' as const },
    { label: spec.vatLabel, w: 64, align: 'right' as const },
    { label: 'TOTAL', w: 80, align: 'right' as const },
  ];
  const moneyOf = (v: string) => money(v, spec.currency);

  const drawHeader = () => {
    doc.fontSize(8).font('Helvetica-Bold');
    let x = 50;
    let h = 0;
    for (const col of cols) {
      h = Math.max(h, doc.heightOfString(col.label, { width: col.w - 4 }));
      x += col.w;
    }
    x = 50;
    for (const col of cols) {
      doc.text(col.label, x, y, { width: col.w - 4, align: col.align });
      x += col.w;
    }
    y += h + 3;
    doc.moveTo(50, y).lineTo(doc.page.width - 50, y).strokeColor('#0F2A43').lineWidth(0.8).stroke();
    doc.strokeColor('#000000');
    y += 4;
  };

  const drawRow = (cells: string[], bold = false) => {
    doc.fontSize(8).font(bold ? 'Helvetica-Bold' : 'Helvetica');
    let h = 0;
    cells.forEach((cell, i) => {
      h = Math.max(h, doc.heightOfString(cell, { width: cols[i]!.w - 4 }));
    });
    if (y + h + 4 > doc.page.height - 90) {
      doc.addPage();
      y = 60;
      drawHeader();
    }
    let x = 50;
    cells.forEach((cell, i) => {
      doc.text(cell, x, y, { width: cols[i]!.w - 4, align: cols[i]!.align });
      x += cols[i]!.w;
    });
    y += h + 5;
  };

  drawHeader();
  for (const line of spec.lines) {
    drawRow([
      line.quantity,
      line.description || line.unit || '',
      moneyOf(line.unitPrice),
      moneyOf(line.amount),
      moneyOf(line.vat),
      moneyOf(line.total),
    ]);
  }
  y += 4;

  // ---- Totals ----
  const totalX = doc.page.width - 50 - 190;
  for (const total of spec.totals) {
    if (y > doc.page.height - 120) {
      doc.addPage();
      y = 60;
    }
    doc.fontSize(9).font(total.bold ? 'Helvetica-Bold' : 'Helvetica');
    doc.text(total.label, totalX, y, { width: 100, align: 'right', lineBreak: false });
    doc.text(total.value, totalX + 105, y, { width: 80, align: 'right', lineBreak: false });
    y = doc.y + 4;
  }
  y += 6;

  // ---- Notes / terms ----
  if (spec.notes || spec.terms) {
    if (y > doc.page.height - 140) {
      doc.addPage();
      y = 60;
    }
    doc.fontSize(8).font('Helvetica');
    if (spec.notes) {
      doc.text(`Notes: ${spec.notes}`, 50, y, { width: usable });
      y = doc.y + 3;
    }
    if (spec.terms) {
      doc.text(`Terms: ${spec.terms}`, 50, y, { width: usable });
      y = doc.y + 4;
    }
  }

  // ---- Company contact footer (last page) ----
  // Must stay above the bottom margin: pdfkit moves text starting beyond
  // page.maxY (= height - margin) onto a new page, leaving a blank page.
  const contactBits = [company.name, company.phone ? `Tel: ${company.phone}` : null, company.email]
    .filter(Boolean) as string[];
  if (contactBits.length) {
    doc.fontSize(8).font('Helvetica').fillColor('#444444')
      .text(contactBits.join('  ·  '), 50, doc.page.height - 74, {
        width: usable,
        align: 'center',
        lineBreak: false,
      });
    doc.fillColor('#000000');
  }

  doc.end();
  return done;
}

// ---------------- Petty cash voucher PDF ----------------

export interface VoucherPdfSpec {
  number: string;
  date: string;
  payeeName: string;
  purpose: string;
  amount: string;
  currency: string;
  debitAccount?: string | null | undefined;
  projectSite?: string | undefined;
  preparedBy?: string | null | undefined;
  approvedBy?: string | null | undefined;
  notes?: string | null | undefined;
}

function splitMoney(value: string): { shs: string; cts: string } {
  const num = Number(value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const shs = Math.floor(abs);
  const cts = Math.round((abs - shs) * 100);
  const shsStr = new Intl.NumberFormat('en-US').format(shs);
  return { shs: `${negative ? '-' : ''}${shsStr}`, cts: String(cts).padStart(2, '0') };
}

export async function renderVoucherPdf(meta: PdfMeta, spec: VoucherPdfSpec): Promise<Buffer> {
  const { doc, done } = newDoc(meta, { size: 'A5', landscape: true });
  const company = meta.company;
  const usable = doc.page.width - 100;
  const rightW = 190;
  const rightX = doc.page.width - 50 - rightW;

  // ---- Header ----
  const letterhead = await letterheadFor(company);
  let leftBottom: number;
  if (letterhead.image) {
    try {
      doc.image(letterhead.image, 50, 50, { fit: [240, 90] });
      leftBottom = 148;
    } catch {
      leftBottom = drawInvoiceCompanyBlock(doc, company, 50, usable - rightW - 10);
    }
  } else {
    leftBottom = drawInvoiceCompanyBlock(doc, company, 50, usable - rightW - 10);
  }

  let ty = 50;
  doc.fontSize(17).font('Helvetica-Bold')
    .text('PETTY CASH VOUCHER', rightX, ty, { width: rightW, align: 'right' });
  ty = doc.y + 2;
  doc.fontSize(10).font('Helvetica-Bold')
    .text(`No. ${spec.number}`, rightX, ty, { width: rightW, align: 'right' });
  ty = doc.y + 1;
  doc.fontSize(9).font('Helvetica')
    .text(`Date: ${spec.date}`, rightX, ty, { width: rightW, align: 'right' });
  const rightBottom = doc.y;

  let y = Math.max(leftBottom, rightBottom) + 12;
  doc.moveTo(50, y).lineTo(doc.page.width - 50, y).strokeColor('#0F2A43').lineWidth(1).stroke();
  doc.strokeColor('#000000');
  y += 10;

  // ---- Paid-to meta ----
  doc.fontSize(9).font('Helvetica');
  doc.font('Helvetica-Bold').text('Paid To: ', 50, y, { lineBreak: false })
    .font('Helvetica').text(spec.payeeName || '—');
  y = doc.y + 1;
  if (spec.projectSite) {
    doc.text(spec.projectSite, 50, y);
    y = doc.y;
  }
  y += 8;

  // ---- Voucher table ----
  const cols = [
    { label: 'PARTICULARS', w: usable - 170 - 90 - 50 - 110, align: 'left' as const },
    { label: 'DEBIT ACCOUNT', w: 170, align: 'left' as const },
    { label: 'SHS.', w: 90, align: 'right' as const },
    { label: 'CTS.', w: 50, align: 'right' as const },
    { label: 'SIGNATURE', w: 110, align: 'left' as const },
  ];
  const { shs, cts } = splitMoney(spec.amount);

  const drawHeader = () => {
    doc.fontSize(8).font('Helvetica-Bold');
    let x = 50;
    let h = 0;
    for (const col of cols) h = Math.max(h, doc.heightOfString(col.label, { width: col.w - 4 }));
    x = 50;
    for (const col of cols) {
      doc.text(col.label, x, y, { width: col.w - 4, align: col.align });
      x += col.w;
    }
    y += h + 3;
    doc.moveTo(50, y).lineTo(doc.page.width - 50, y).strokeColor('#0F2A43').lineWidth(0.8).stroke();
    doc.strokeColor('#000000');
    y += 4;
  };

  drawHeader();
  const cells = [spec.purpose || '—', spec.debitAccount || '—', shs, cts, ''];
  doc.fontSize(9).font('Helvetica');
  let h = 0;
  cells.forEach((cell, i) => {
    h = Math.max(h, doc.heightOfString(cell, { width: cols[i]!.w - 4 }));
  });
  if (y + h + 4 > doc.page.height - 140) {
    doc.addPage();
    y = 60;
    drawHeader();
  }
  let x = 50;
  cells.forEach((cell, i) => {
    doc.text(cell, x, y, { width: cols[i]!.w - 4, align: cols[i]!.align });
    x += cols[i]!.w;
  });
  y += h + 6;
  doc.moveTo(50, y).lineTo(doc.page.width - 50, y).strokeColor('#0F2A43').lineWidth(0.8).stroke();
  doc.strokeColor('#000000');
  y += 4;

  // ---- TOTAL row ----
  doc.fontSize(9).font('Helvetica-Bold');
  doc.text('TOTAL', 50, y, { width: cols[0]!.w + cols[1]!.w - 4 });
  doc.text(shs, 50 + cols[0]!.w + cols[1]!.w, y, { width: cols[2]!.w - 4, align: 'right' });
  doc.text(cts, 50 + cols[0]!.w + cols[1]!.w + cols[2]!.w, y, { width: cols[3]!.w - 4, align: 'right' });
  y = doc.y + 10;

  if (spec.notes) {
    doc.fontSize(8).font('Helvetica').text(`Notes: ${spec.notes}`, 50, y, { width: usable });
    y = doc.y + 4;
  }

  // ---- Signature lines ----
  const sigY = Math.min(y + 40, doc.page.height - 110);
  const third = usable / 3;
  const sigLabels = ["Receiver's Signature", 'Phone Number', 'Debit approved by'];
  sigLabels.forEach((label, i) => {
    const sx = 50 + i * third;
    doc.moveTo(sx, sigY).lineTo(sx + third - 20, sigY).stroke();
    doc.fontSize(8).font('Helvetica')
      .text(label + (i === 2 && spec.approvedBy ? ` — ${spec.approvedBy}` : ''), sx, sigY + 4, {
        width: third - 20,
      });
  });
  if (spec.preparedBy) {
    doc.fontSize(8).text(`Prepared by: ${spec.preparedBy}`, 50, sigY + 24, { width: usable });
  }

  // ---- Company contact footer ----
  // Must stay above the bottom margin (see invoice renderer note).
  const contactBits = [company.name, company.phone ? `Tel: ${company.phone}` : null, company.email]
    .filter(Boolean) as string[];
  if (contactBits.length) {
    doc.fontSize(8).font('Helvetica').fillColor('#444444')
      .text(contactBits.join('  ·  '), 50, doc.page.height - 74, {
        width: usable,
        align: 'center',
        lineBreak: false,
      });
    doc.fillColor('#000000');
  }

  doc.end();
  return done;
}
