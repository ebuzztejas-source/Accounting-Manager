import { Writable } from 'node:stream';
import ExcelJS from 'exceljs';
import type { TableData } from './types.js';

const MONEY_FORMAT = '#,##0.00';

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'export';
}

export function exportFileName(
  companyName: string,
  reportName: string,
  ext: string,
  from?: string,
  to?: string,
): string {
  const period = [from, to].filter(Boolean).join('_');
  const base = `${sanitizeFileName(companyName)}_${sanitizeFileName(reportName)}`;
  return `${period ? `${base}_${sanitizeFileName(period)}` : base}.${ext}`;
}

export async function tableToXlsx(data: TableData): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });
  const writer = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: sink, useStyles: true });

  const sheet = writer.addWorksheet(data.sheetName.slice(0, 31) || 'Report', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  const header = sheet.addRow(data.columns.map((column) => column.label));
  header.font = { bold: true };
  header.commit();

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: data.columns.length },
  };

  for (const row of data.rows) {
    const values = data.columns.map((column) => {
      const value = row[column.key];
      if (value === null || value === undefined) return null;
      if (column.type === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
        return new Date(`${value.slice(0, 10)}T00:00:00Z`);
      }
      if ((column.type === 'money' || column.type === 'number') && typeof value === 'string' && value !== '' && !Number.isNaN(Number(value))) {
        return Number(value);
      }
      return value;
    });
    const added = sheet.addRow(values);
    data.columns.forEach((column, index) => {
      const cell = added.getCell(index + 1);
      if (column.type === 'money' || column.type === 'number') {
        cell.numFmt = MONEY_FORMAT;
      } else if (column.type === 'date') {
        cell.numFmt = 'yyyy-mm-dd';
      }
    });
    added.commit();
  }

  if (data.totals) {
    const values = data.columns.map((column, index) => {
      if (index === 0) return data.totals!.label;
      const total = data.totals!.values[column.key];
      if (total === undefined || total === null) return null;
      if ((column.type === 'money' || column.type === 'number') && typeof total === 'string' && total !== '' && !Number.isNaN(Number(total))) {
        return Number(total);
      }
      return total;
    });
    const added = sheet.addRow(values);
    added.font = { bold: true };
    data.columns.forEach((column, index) => {
      if (column.type === 'money' || column.type === 'number') {
        added.getCell(index + 1).numFmt = MONEY_FORMAT;
      }
    });
    added.commit();
  }

  await writer.commit();
  return Buffer.concat(chunks);
}
