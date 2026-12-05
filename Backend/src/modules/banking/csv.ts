import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';

export type ColumnRole =
  | 'date'
  | 'description'
  | 'reference'
  | 'debit'
  | 'credit'
  | 'amount'
  | 'balance';

export interface ColumnMapping {
  date: number;
  description: number;
  reference: number;
  debit: number;
  credit: number;
  amount: number;
  balance: number;
}

export interface ParsedStatementRow {
  rowNumber: number;
  date: string;
  description: string | null;
  reference: string | null;
  amount: string;
  balance: string | null;
}

export interface StatementRowError {
  rowNumber: number;
  reason: string;
  raw: string;
}

const ROLE_MATCHERS: Array<{ role: ColumnRole; pattern: RegExp }> = [
  { role: 'date', pattern: /date|txn\s*date|value\s*date|posting/ },
  { role: 'description', pattern: /desc|narrative|details|particulars|transaction| particulars/ },
  { role: 'reference', pattern: /ref|reference| cheque|check\s*(no|number)/ },
  { role: 'debit', pattern: /debit|withdraw|money\s*out|paid\s*out|dr$/ },
  { role: 'credit', pattern: /credit|deposit|money\s*in|paid\s*in|cr$/ },
  { role: 'amount', pattern: /amount|value|sum|txn/ },
  { role: 'balance', pattern: /balance|running|ledger\s*bal/ },
];

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function parseCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  }
  return rows;
}

export function detectMapping(headers: string[]): ColumnMapping | null {
  const used = new Set<number>();
  const mapping: ColumnMapping = {
    date: -1,
    description: -1,
    reference: -1,
    debit: -1,
    credit: -1,
    amount: -1,
    balance: -1,
  };
  for (const { role, pattern } of ROLE_MATCHERS) {
    for (let i = 0; i < headers.length; i += 1) {
      if (used.has(i)) continue;
      if (pattern.test(normalizeHeader(headers[i] ?? ''))) {
        mapping[role] = i;
        used.add(i);
        break;
      }
    }
  }
  const hasAmountSide =
    mapping.amount >= 0 || (mapping.debit >= 0 && mapping.credit >= 0);
  if (mapping.date < 0 || !hasAmountSide) return null;
  return mapping;
}

/** Resolves a client-supplied mapping (column names or 0-based indexes) to indexes. */
export function resolveMapping(
  headers: string[],
  input: unknown,
): ColumnMapping | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const mapping: ColumnMapping = {
    date: -1,
    description: -1,
    reference: -1,
    debit: -1,
    credit: -1,
    amount: -1,
    balance: -1,
  };
  const roles: ColumnRole[] = [
    'date',
    'description',
    'reference',
    'debit',
    'credit',
    'amount',
    'balance',
  ];
  for (const role of roles) {
    const value = raw[role];
    if (value === undefined || value === null || value === '') continue;
    let index = -1;
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < headers.length) {
      index = value;
    } else if (typeof value === 'string') {
      const asNumber = Number(value);
      if (Number.isInteger(asNumber) && asNumber >= 0 && asNumber < headers.length) {
        index = asNumber;
      } else {
        const needle = normalizeHeader(value);
        index = headers.findIndex((h) => normalizeHeader(h) === needle);
        if (index < 0) {
          index = headers.findIndex((h) => normalizeHeader(h).includes(needle));
        }
      }
    }
    if (index >= 0) mapping[role] = index;
  }
  const hasAmountSide =
    mapping.amount >= 0 || (mapping.debit >= 0 && mapping.credit >= 0);
  if (mapping.date < 0 || !hasAmountSide) return null;
  return mapping;
}

export function mappingToJson(mapping: ColumnMapping): Record<string, string> {
  const out: Record<string, string> = {};
  for (const role of Object.keys(mapping) as ColumnRole[]) {
    const index = mapping[role];
    if (index >= 0) out[role] = String(index);
  }
  return out;
}

const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/;
const dmyDate = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/;

export function parseStatementDate(value: string): string | null {
  const text = value.trim();
  let year: number;
  let month: number;
  let day: number;
  const iso = isoDate.exec(text);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const dmy = dmyDate.exec(text);
    if (!dmy) return null;
    day = Number(dmy[1]);
    month = Number(dmy[2]);
    year = Number(dmy[3]);
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseStatementAmount(value: string): Decimal | null {
  const text = value.trim();
  if (!text) return null;
  let negative = false;
  let body = text;
  if (body.startsWith('(') && body.endsWith(')')) {
    negative = true;
    body = body.slice(1, -1);
  }
  body = body.replace(/[^\d.-]/g, '');
  if (!/^\d*\.?\d+$/.test(body) && !/^-?\d*\.?\d+$/.test(body)) return null;
  if (body.startsWith('-')) {
    negative = !negative;
    body = body.slice(1);
  }
  if (!/^\d*\.?\d+$/.test(body)) return null;
  try {
    const amount = new Decimal(body);
    return negative ? amount.negated() : amount;
  } catch {
    return null;
  }
}

function cell(row: string[], index: number): string {
  return index >= 0 ? (row[index] ?? '').trim() : '';
}

export function parseStatementRows(
  rows: string[][],
  mapping: ColumnMapping,
): { parsed: ParsedStatementRow[]; errors: StatementRowError[] } {
  const parsed: ParsedStatementRow[] = [];
  const errors: StatementRowError[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i]!;
    const rowNumber = i + 1;
    const raw = row.join(',');
    const date = parseStatementDate(cell(row, mapping.date));
    if (!date) {
      errors.push({ rowNumber, reason: 'The date could not be parsed.', raw });
      continue;
    }
    let amount: Decimal | null = null;
    if (mapping.amount >= 0) {
      amount = parseStatementAmount(cell(row, mapping.amount));
    } else {
      const debit = parseStatementAmount(cell(row, mapping.debit)) ?? new Decimal(0);
      const credit = parseStatementAmount(cell(row, mapping.credit)) ?? new Decimal(0);
      amount = credit.minus(debit);
    }
    if (amount === null) {
      errors.push({ rowNumber, reason: 'The amount could not be parsed.', raw });
      continue;
    }
    const balance =
      mapping.balance >= 0 ? parseStatementAmount(cell(row, mapping.balance)) : null;
    parsed.push({
      rowNumber,
      date,
      description: cell(row, mapping.description) || null,
      reference: cell(row, mapping.reference) || null,
      amount: amount.toFixed(2),
      balance: balance === null ? null : balance.toFixed(2),
    });
  }
  return { parsed, errors };
}

export function requireCsvFile(buffer: Buffer | undefined): string {
  if (!buffer || buffer.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'A CSV file is required.', {
      layer: 'route/validation',
    });
  }
  if (buffer.length > 5 * 1024 * 1024) {
    throw new AppError('VALIDATION_ERROR', 'The CSV file exceeds the maximum size.', {
      layer: 'route/validation',
    });
  }
  return buffer.toString('utf8');
}
