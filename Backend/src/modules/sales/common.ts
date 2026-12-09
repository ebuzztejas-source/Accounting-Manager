import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, type Queryable } from '../../db.js';

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const currencyPattern = /^[A-Z]{3}$/;

export function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${field} must be a valid id.`, {
      layer: 'route/validation',
    });
  }
  return value;
}

export function optionalUuid(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return requireUuid(value, field);
}

export function optionalText(value: unknown, field: string, max = 2000): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION_ERROR', `${field} must be a string.`, {
      layer: 'route/validation',
    });
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new AppError('VALIDATION_ERROR', `${field} is too long.`, { layer: 'route/validation' });
  }
  return trimmed || null;
}

export function parseDate(value: unknown, field: string, required = false): string {
  if (value === undefined || value === null || value === '') {
    if (required) {
      throw new AppError('VALIDATION_ERROR', `${field} is required.`, { layer: 'route/validation' });
    }
    return new Date().toISOString().slice(0, 10);
  }
  if (typeof value !== 'string' || !datePattern.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${field} must be an ISO date (YYYY-MM-DD).`, {
      layer: 'route/validation',
    });
  }
  return value;
}

export function money(value: unknown, field: string): Decimal {
  if (value === undefined || value === null || value === '') {
    throw new AppError('VALIDATION_ERROR', `${field} is required.`, { layer: 'route/validation' });
  }
  let amount: Decimal;
  try {
    amount = new Decimal(typeof value === 'number' ? String(value) : (value as string));
  } catch {
    throw new AppError('VALIDATION_ERROR', `${field} must be a number.`, {
      layer: 'route/validation',
    });
  }
  if (!amount.isFinite()) {
    throw new AppError('VALIDATION_ERROR', `${field} must be a finite number.`, {
      layer: 'route/validation',
    });
  }
  return amount;
}

export function round2(value: Decimal): string {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function ledgerAmount(documentAmount: string, exchangeRate: string): string {
  return round2(new Decimal(documentAmount).times(exchangeRate));
}

export interface NormalizedItem {
  lineNo: number;
  description: string;
  quantity: string;
  unit: string | null;
  unitPrice: string;
  taxRate: string;
  lineSubtotal: string;
  lineTax: string;
  lineTotal: string;
  accountId: string | null;
}

export function computeLineValues(
  quantity: Decimal,
  unitPrice: Decimal,
  taxRate: Decimal,
): { lineSubtotal: string; lineTax: string; lineTotal: string } {
  const lineSubtotal = round2(quantity.times(unitPrice));
  const lineTax = round2(new Decimal(lineSubtotal).times(taxRate).dividedBy(100));
  const lineTotal = new Decimal(lineSubtotal).plus(lineTax).toFixed(2);
  return { lineSubtotal, lineTax, lineTotal };
}

export function parseDocItems(
  rawItems: unknown,
  options: { accountField?: 'income' | 'expense' } = {},
): NormalizedItem[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'At least one item is required.', {
      layer: 'route/validation',
    });
  }
  if (rawItems.length > 500) {
    throw new AppError('VALIDATION_ERROR', 'A document can have at most 500 items.', {
      layer: 'route/validation',
    });
  }
  return rawItems.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new AppError('VALIDATION_ERROR', `Item ${index + 1} must be an object.`, {
        layer: 'route/validation',
      });
    }
    const item = raw as Record<string, unknown>;
    const description = optionalText(item.description, `items[${index}].description`, 500);
    if (!description) {
      throw new AppError('VALIDATION_ERROR', `items[${index}].description is required.`, {
        layer: 'route/validation',
      });
    }
    const quantity = money(item.quantity, `items[${index}].quantity`);
    if (!quantity.greaterThan(0)) {
      throw new AppError('VALIDATION_ERROR', `items[${index}].quantity must be greater than zero.`, {
        layer: 'route/validation',
      });
    }
    const unitPrice = money(item.unitPrice ?? item.unit_price, `items[${index}].unitPrice`);
    if (unitPrice.isNegative()) {
      throw new AppError('VALIDATION_ERROR', `items[${index}].unitPrice cannot be negative.`, {
        layer: 'route/validation',
      });
    }
    const taxRate =
      item.taxRate === undefined && item.tax_rate === undefined
        ? new Decimal(18)
        : money(item.taxRate ?? item.tax_rate, `items[${index}].taxRate`);
    if (taxRate.isNegative() || taxRate.greaterThan(100)) {
      throw new AppError('VALIDATION_ERROR', `items[${index}].taxRate must be between 0 and 100.`, {
        layer: 'route/validation',
      });
    }
    const values = computeLineValues(quantity, unitPrice, taxRate);
    return {
      lineNo: index + 1,
      description,
      quantity: quantity.toFixed(4),
      unit: optionalText(item.unit, `items[${index}].unit`, 50),
      unitPrice: round2(unitPrice),
      taxRate: taxRate.toFixed(2),
      ...values,
      accountId: options.accountField
        ? optionalUuid(
            options.accountField === 'expense'
              ? (item.expenseAccountId ?? item.expense_account_id)
              : (item.incomeAccountId ?? item.income_account_id),
            `items[${index}].${options.accountField}AccountId`,
          )
        : null,
    };
  });
}

export function totalsOf(items: NormalizedItem[]): {
  subtotal: string;
  taxTotal: string;
  total: string;
} {
  let subtotal = new Decimal(0);
  let taxTotal = new Decimal(0);
  let total = new Decimal(0);
  for (const item of items) {
    subtotal = subtotal.plus(item.lineSubtotal);
    taxTotal = taxTotal.plus(item.lineTax);
    total = total.plus(item.lineTotal);
  }
  return {
    subtotal: subtotal.toFixed(2),
    taxTotal: taxTotal.toFixed(2),
    total: total.toFixed(2),
  };
}

export function parseCurrency(value: unknown): string {
  if (value === undefined || value === null || value === '') return 'TZS';
  if (typeof value !== 'string' || !currencyPattern.test(value.trim().toUpperCase())) {
    throw new AppError('VALIDATION_ERROR', 'currency must be a 3-letter code.', {
      layer: 'route/validation',
    });
  }
  return value.trim().toUpperCase();
}

export function parseExchangeRate(value: unknown): string {
  if (value === undefined || value === null || value === '') return '1';
  const rate = money(value, 'exchangeRate');
  if (!rate.greaterThan(0)) {
    throw new AppError('VALIDATION_ERROR', 'exchangeRate must be greater than zero.', {
      layer: 'route/validation',
    });
  }
  return rate.toFixed(6);
}

export async function validateDocRefs(
  executor: Queryable,
  companyId: string,
  input: { contactId: string; projectId: string | null; siteId: string | null },
): Promise<void> {
  const contact = await query<{ id: string }>(
    `SELECT id FROM contacts WHERE id = $1 AND company_id = $2`,
    [input.contactId, companyId],
    executor,
  );
  if (!contact.rows[0]) {
    throw new AppError('NOT_FOUND', 'The contact was not found.', { layer: 'repository/SQL' });
  }
  if (input.projectId) {
    const project = await query<{ id: string }>(
      `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
      [input.projectId, companyId],
      executor,
    );
    if (!project.rows[0]) {
      throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
    }
  }
  if (input.siteId) {
    const site = await query<{ id: string }>(
      `SELECT id FROM sites WHERE id = $1 AND company_id = $2`,
      [input.siteId, companyId],
      executor,
    );
    if (!site.rows[0]) {
      throw new AppError('NOT_FOUND', 'The site was not found.', { layer: 'repository/SQL' });
    }
  }
}

export async function insertDocumentItems(
  executor: Queryable,
  table: 'quotation_items' | 'invoice_items' | 'bill_items',
  parentColumn: 'quotation_id' | 'invoice_id' | 'bill_id',
  parentId: string,
  companyId: string,
  items: NormalizedItem[],
): Promise<void> {
  const accountColumn =
    table === 'invoice_items'
      ? 'income_account_id'
      : table === 'bill_items'
        ? 'expense_account_id'
        : null;
  for (const item of items) {
    const params: unknown[] = [
      companyId,
      parentId,
      item.lineNo,
      item.description,
      item.quantity,
      item.unit,
      item.unitPrice,
      item.taxRate,
      item.lineSubtotal,
      item.lineTax,
      item.lineTotal,
    ];
    let incomeColumn = '';
    if (accountColumn) {
      incomeColumn = `, ${accountColumn}`;
      params.push(item.accountId);
    }
    await query(
      `INSERT INTO ${table}
         (company_id, ${parentColumn}, line_no, description, quantity, unit,
          unit_price, tax_rate, line_subtotal, line_tax, line_total${incomeColumn})
       VALUES (${params.map((_, i) => `$${i + 1}`).join(', ')})`,
      params,
      executor,
    );
  }
}

export interface DocPrefixes {
  invoice: string;
  quotation: string;
  bill: string;
}

export async function getDocPrefixes(executor: Queryable, companyId: string): Promise<DocPrefixes> {
  await query(
    `INSERT INTO settings (company_id) VALUES ($1) ON CONFLICT (company_id) DO NOTHING`,
    [companyId],
    executor,
  );
  const result = await query<{
    invoicePrefix: string;
    quotationPrefix: string;
    billPrefix: string;
  }>(
    `SELECT invoice_prefix AS "invoicePrefix", quotation_prefix AS "quotationPrefix",
            bill_prefix AS "billPrefix"
       FROM settings WHERE company_id = $1`,
    [companyId],
    executor,
  );
  const row = result.rows[0];
  return {
    invoice: (row?.invoicePrefix ?? 'INV-').replace(/-+$/, ''),
    quotation: (row?.quotationPrefix ?? 'QUO-').replace(/-+$/, ''),
    bill: (row?.billPrefix ?? 'BILL-').replace(/-+$/, ''),
  };
}

export async function nextDocNumber(
  executor: Queryable,
  companyId: string,
  docType: string,
  prefix: string,
  date: string,
): Promise<string> {
  const result = await query<{ no: string }>(
    `SELECT next_doc_number($1, $2, $3, $4::date) AS no`,
    [companyId, docType, prefix, date],
    executor,
  );
  const no = result.rows[0]?.no;
  if (!no) {
    throw new AppError('INTERNAL', 'The document number could not be generated.', {
      layer: 'repository/SQL',
    });
  }
  return no;
}

export async function deleteDraftRecord(
  executor: Queryable,
  opts: {
    table: 'quotations' | 'invoices' | 'bills' | 'expenses' | 'cash_vouchers' | 'payroll_runs';
    label: string;
    attachmentType?: string;
    companyId: string;
    id: string;
  },
): Promise<void> {
  const existing = await query<{ status: string }>(
    `SELECT status FROM ${opts.table} WHERE id = $1 AND company_id = $2 FOR UPDATE`,
    [opts.id, opts.companyId],
    executor,
  );
  const row = existing.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', `The ${opts.label} was not found.`, {
      layer: 'repository/SQL',
    });
  }
  if (row.status !== 'draft') {
    throw new AppError('CONFLICT', `Only draft ${opts.label}s can be deleted.`, {
      details: { status: row.status },
      layer: 'service',
    });
  }
  if (opts.attachmentType) {
    await query(
      `DELETE FROM attachments WHERE company_id = $1 AND entity_type = $2 AND entity_id = $3`,
      [opts.companyId, opts.attachmentType, opts.id],
      executor,
    );
  }
  await query(
    `DELETE FROM ${opts.table} WHERE id = $1 AND company_id = $2`,
    [opts.id, opts.companyId],
    executor,
  );
}
