import fs from 'node:fs';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { formatDZD } from '../lib/money';
import { localDateKey } from '../lib/time';
import type { ReportColumn, ReportResult } from './reportService';

export type ExportLang = 'en' | 'fr' | 'ar';

const LABELS: Record<string, Record<ExportLang, string>> = {
  date: { en: 'Date', fr: 'Date', ar: 'التاريخ' },
  orders: { en: 'Orders', fr: 'Commandes', ar: 'الطلبات' },
  subtotalCentimes: { en: 'Subtotal', fr: 'Sous-total', ar: 'المجموع الفرعي' },
  discountCentimes: { en: 'Discount', fr: 'Remise', ar: 'الخصم' },
  totalCentimes: { en: 'Total', fr: 'Total', ar: 'المجموع' },
  name: { en: 'Name', fr: 'Nom', ar: 'الاسم' },
  qty: { en: 'Quantity', fr: 'Quantité', ar: 'الكمية' },
  invoiceNumber: { en: 'Invoice', fr: 'Facture', ar: 'الفاتورة' },
  orderNumber: { en: 'Order', fr: 'Commande', ar: 'الطلب' },
  market: { en: 'Market', fr: 'Magasin', ar: 'المحل' },
  method: { en: 'Method', fr: 'Mode', ar: 'الطريقة' },
  recordedBy: { en: 'Recorded by', fr: 'Enregistré par', ar: 'سجله' },
  amountCentimes: { en: 'Amount', fr: 'Montant', ar: 'المبلغ' },
  markets: { en: 'Markets', fr: 'Magasins', ar: 'المحلات' },
  invoices: { en: 'Invoices', fr: 'Factures', ar: 'الفواتير' },
  paidCentimes: { en: 'Paid', fr: 'Payé', ar: 'المدفوع' },
  balanceCentimes: { en: 'Balance', fr: 'Solde', ar: 'الرصيد' },
};

const TITLES: Record<string, Record<ExportLang, string>> = {
  sales: { en: 'Sales', fr: 'Ventes', ar: 'المبيعات' },
  sales_employee: { en: 'Sales by employee', fr: 'Ventes par employé', ar: 'المبيعات حسب الموظف' },
  sales_market: { en: 'Sales by market', fr: 'Ventes par magasin', ar: 'المبيعات حسب المحل' },
  top_products: { en: 'Top products', fr: 'Meilleurs produits', ar: 'أفضل المنتجات' },
  payments: { en: 'Payments', fr: 'Paiements', ar: 'المدفوعات' },
  debts: { en: 'Debts by market', fr: 'Dettes par magasin', ar: 'الديون حسب المحل' },
  debt_total: { en: 'Total debt', fr: 'Dette totale', ar: 'إجمالي الديون' },
  paid: { en: 'Paid invoices', fr: 'Factures payées', ar: 'الفواتير المدفوعة' },
  unpaid: { en: 'Unpaid invoices', fr: 'Factures impayées', ar: 'الفواتير غير المدفوعة' },
  partial: { en: 'Partially paid invoices', fr: 'Factures partiellement payées', ar: 'الفواتير المدفوعة جزئياً' },
};

const label = (key: string, lang: ExportLang) => LABELS[key]?.[lang] ?? key;

function cellText(col: ReportColumn, value: unknown, tz: string): string {
  if (value === null || value === undefined) return '';
  if (col.kind === 'money') return formatDZD(Number(value));
  if (col.kind === 'date') {
    const s = String(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : localDateKey(new Date(s), tz);
  }
  return String(value);
}

export function reportFilename(report: ReportResult, ext: string): string {
  return `kallos-${report.type}-${report.from.slice(0, 10)}_${report.to.slice(0, 10)}.${ext}`;
}

export function toCsv(report: ReportResult, lang: ExportLang): Buffer {
  const esc = (s: string) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [report.columns.map((c) => esc(label(c.key, lang))).join(',')];
  for (const row of report.rows) {
    lines.push(
      report.columns
        .map((c) => {
          const v = row[c.key];
          if (c.kind === 'money') return (Number(v) / 100).toFixed(2);
          return esc(cellText(c, v, report.timezone));
        })
        .join(','),
    );
  }
  // UTF-8 BOM so spreadsheet tools detect Arabic/French characters correctly.
  return Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
}

export async function toXlsx(report: ReportResult, lang: ExportLang): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Kallos Distri';
  const ws = wb.addWorksheet(report.type.slice(0, 31), { views: [{ rightToLeft: lang === 'ar' }] });
  ws.addRow([`${TITLES[report.type]?.[lang] ?? report.type}`]);
  ws.addRow([`${report.from.slice(0, 10)} → ${report.to.slice(0, 10)} (${report.timezone})`]);
  ws.addRow([]);
  const header = ws.addRow(report.columns.map((c) => label(c.key, lang)));
  header.font = { bold: true };
  for (const row of report.rows) {
    ws.addRow(
      report.columns.map((c) => {
        const v = row[c.key];
        if (c.kind === 'money') return Number(v) / 100;
        if (c.kind === 'int') return Number(v);
        return cellText(c, v, report.timezone);
      }),
    );
  }
  report.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.kind === 'text' ? 28 : 16;
    if (c.kind === 'money') col.numFmt = '#,##0.00 "DA"';
  });
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

/**
 * PDF uses a TrueType font when one is available (PDF_FONT_PATH, then common
 * system fonts) so accented Latin text renders; otherwise Helvetica. Arabic
 * shaping/RTL is not supported by the PDF engine — use the XLSX export for
 * Arabic-heavy data (documented limitation).
 */
function pdfFont(): string | null {
  const candidates = [
    process.env.PDF_FONT_PATH,
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/dejavu/DejaVuSans.ttf',
    'C:\\Windows\\Fonts\\arial.ttf',
    '/Library/Fonts/Arial.ttf',
  ].filter((p): p is string => Boolean(p));
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export function toPdf(report: ReportResult, lang: ExportLang): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36, layout: report.columns.length > 5 ? 'landscape' : 'portrait' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const font = pdfFont();
    if (font) doc.font(font);
    const pdfLang: ExportLang = lang === 'ar' ? 'en' : lang;
    doc.fontSize(16).text(`Kallos Distri — ${TITLES[report.type]?.[pdfLang] ?? report.type}`);
    doc.fontSize(9).fillColor('#555').text(`${report.from.slice(0, 10)} → ${report.to.slice(0, 10)} (${report.timezone})`);
    doc.moveDown();
    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const colW = width / report.columns.length;
    const drawRow = (cells: string[], bold = false) => {
      const y = doc.y;
      if (y > doc.page.height - doc.page.margins.bottom - 20) doc.addPage();
      const top = doc.y;
      doc.fontSize(8).fillColor(bold ? '#000' : '#222');
      cells.forEach((text, i) => {
        const c = report.columns[i];
        doc.text(text, doc.page.margins.left + i * colW, top, {
          width: colW - 4,
          align: c.kind === 'text' || c.kind === 'date' ? 'left' : 'right',
          lineBreak: false,
          ellipsis: true,
        });
      });
      doc.y = top + 14;
      doc.x = doc.page.margins.left;
    };
    drawRow(report.columns.map((c) => label(c.key, pdfLang)), true);
    for (const row of report.rows) drawRow(report.columns.map((c) => cellText(c, row[c.key], report.timezone)));
    if (report.rows.length === 0) drawRow(['—']);
    const totals = report.columns.map((c, i) =>
      i === 0 ? 'Σ' : report.totals[c.key] !== undefined ? cellText(c, report.totals[c.key], report.timezone) : '',
    );
    drawRow(totals, true);
    doc.end();
  });
}
