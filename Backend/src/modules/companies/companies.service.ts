import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { createCompanyCache } from '../../cache.js';
import { storageKeyFor, getStorage } from '../../lib/storage.js';
import type { CompanyRole, RequestMetadata } from '../auth/auth.types.js';

export const settingsCache = createCompanyCache<CompanySettings>({ ttl: 300_000 });

export interface CompanyView {
  id: string;
  name: string;
  legalName: string | null;
  tin: string | null;
  vrn: string | null;
  address: string | null;
  city: string | null;
  country: string;
  phone: string | null;
  email: string | null;
  logoKey: string | null;
  letterheadKey: string | null;
  baseCurrency: string;
  defaultVatRate: string;
  fiscalYearStartMonth: number;
  lockDate: string | null;
  requestToken?: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  role?: CompanyRole;
}

export interface CompanySettings {
  companyId: string;
  requireReceiptAbove: string;
  invoiceTerms: string;
  invoicePrefix: string;
  quotationPrefix: string;
  billPrefix: string;
  createdAt: Date;
  updatedAt: Date;
}

const companyColumns = `id, name, legal_name AS "legalName", tin, vrn, address, city,
  country, phone, email, logo_key AS "logoKey", letterhead_key AS "letterheadKey",
  base_currency AS "baseCurrency", default_vat_rate AS "defaultVatRate",
  fiscal_year_start_month AS "fiscalYearStartMonth", lock_date AS "lockDate",
  request_token AS "requestToken",
  is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"`;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const currencyPattern = /^[A-Z]{3}$/;

function requireUuid(id: string, label = 'company id'): void {
  if (!uuidPattern.test(id)) {
    throw new AppError('VALIDATION_ERROR', `A valid ${label} is required.`, {
      layer: 'route/validation',
    });
  }
}

function optionalString(value: unknown, field: string, max = 500): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION_ERROR', `${field} must be a string.`, {
      layer: 'route/validation',
    });
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new AppError('VALIDATION_ERROR', `${field} is too long.`, {
      layer: 'route/validation',
    });
  }
  return trimmed || null;
}

function toIsoDate(value: unknown): string {
  if (typeof value !== 'string' || !datePattern.test(value)) {
    throw new AppError('VALIDATION_ERROR', 'lockDate must be an ISO date (YYYY-MM-DD).', {
      layer: 'route/validation',
    });
  }
  return value;
}

function dbDateToIso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

const companyColumnsC = companyColumns
  .split(',')
  .map((part) => `c.${part.trim()}`)
  .join(', ');

export async function listMyCompanies(userId: string): Promise<CompanyView[]> {
  const result = await query<CompanyView>(
    `SELECT ${companyColumnsC}, cu.role
       FROM company_users cu
       JOIN companies c ON c.id = cu.company_id
      WHERE cu.user_id = $1 AND cu.is_active = TRUE AND c.is_active = TRUE
      ORDER BY c.name, c.id`,
    [userId],
  );
  return result.rows;
}

export async function getCompany(companyId: string): Promise<CompanyView> {
  requireUuid(companyId);
  const result = await query<CompanyView>(
    `SELECT ${companyColumns} FROM companies WHERE id = $1 AND is_active = TRUE`,
    [companyId],
  );
  const company = result.rows[0];
  if (!company) {
    throw new AppError('NOT_FOUND', 'The company was not found.', { layer: 'repository/SQL' });
  }
  return company;
}

export async function createCompany(
  userId: string,
  input: Record<string, unknown>,
  metadata: RequestMetadata,
): Promise<CompanyView> {
  const name = optionalString(input.name, 'name', 200);
  if (!name) {
    throw new AppError('VALIDATION_ERROR', 'name is required.', { layer: 'route/validation' });
  }
  const baseCurrency = optionalString(input.baseCurrency, 'baseCurrency', 3);
  if (baseCurrency && !currencyPattern.test(baseCurrency.toUpperCase())) {
    throw new AppError('VALIDATION_ERROR', 'baseCurrency must be a 3-letter code.', {
      layer: 'route/validation',
    });
  }
  let defaultVatRate: string | null = null;
  if (input.defaultVatRate !== undefined && input.defaultVatRate !== null) {
    const rate = Number(input.defaultVatRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      throw new AppError('VALIDATION_ERROR', 'defaultVatRate must be between 0 and 100.', {
        layer: 'route/validation',
      });
    }
    defaultVatRate = String(rate);
  }
  let fiscalYearStartMonth: number | null = null;
  if (input.fiscalYearStartMonth !== undefined && input.fiscalYearStartMonth !== null) {
    const month = Number(input.fiscalYearStartMonth);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new AppError('VALIDATION_ERROR', 'fiscalYearStartMonth must be 1-12.', {
        layer: 'route/validation',
      });
    }
    fiscalYearStartMonth = month;
  }

  const allowed = new Set([
    'name',
    'legalName',
    'tin',
    'vrn',
    'address',
    'city',
    'country',
    'phone',
    'email',
    'baseCurrency',
    'defaultVatRate',
    'fiscalYearStartMonth',
  ]);
  const fields: Record<string, unknown> = {};
  for (const key of allowed) {
    if (input[key] !== undefined) fields[key] = input[key];
  }

  return withTx({ requestId: metadata.requestId, userId }, async (client) => {
    const inserted = await query<CompanyView>(
      `INSERT INTO companies
         (name, legal_name, tin, vrn, address, city, country, phone, email,
          base_currency, default_vat_rate, fiscal_year_start_month)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, 'Tanzania'), $8, $9,
               COALESCE($10, 'TZS'), COALESCE($11, 18.00), COALESCE($12, 1))
       RETURNING ${companyColumns}`,
      [
        name,
        optionalString(fields.legalName, 'legalName'),
        optionalString(fields.tin, 'tin', 50),
        optionalString(fields.vrn, 'vrn', 50),
        optionalString(fields.address, 'address', 1000),
        optionalString(fields.city, 'city', 200),
        optionalString(fields.country, 'country', 100),
        optionalString(fields.phone, 'phone', 50),
        optionalString(fields.email, 'email', 254),
        baseCurrency?.toUpperCase() ?? null,
        defaultVatRate,
        fiscalYearStartMonth,
      ],
      client,
    );
    const company = inserted.rows[0];
    if (!company) {
      throw new AppError('INTERNAL', 'The company could not be created.', {
        layer: 'repository/SQL',
      });
    }
    await query(
      `INSERT INTO company_users (company_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [company.id, userId],
      client,
    );
    await query(
      `INSERT INTO settings (company_id) VALUES ($1) ON CONFLICT (company_id) DO NOTHING`,
      [company.id],
      client,
    );
    settingsCache.bumpVersion(company.id);
    return { ...company, role: 'owner' };
  });
}

const patchableFields: Record<string, string> = {
  name: 'name',
  legalName: 'legal_name',
  tin: 'tin',
  vrn: 'vrn',
  address: 'address',
  city: 'city',
  country: 'country',
  phone: 'phone',
  email: 'email',
  baseCurrency: 'base_currency',
  defaultVatRate: 'default_vat_rate',
  fiscalYearStartMonth: 'fiscal_year_start_month',
};

export async function patchCompany(
  companyId: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<CompanyView> {
  requireUuid(companyId);
  const assignments: string[] = [];
  const values: unknown[] = [companyId];
  for (const [key, column] of Object.entries(patchableFields)) {
    if (changes[key] === undefined) continue;
    values.push(changes[key]);
    assignments.push(`${column} = $${values.length}`);
  }
  if (assignments.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'No supported company fields were provided.', {
      layer: 'route/validation',
    });
  }
  return withTx({ requestId: metadata.requestId, userId: metadata.actorUserId }, async (client) => {
    const result = await query<CompanyView>(
      `UPDATE companies SET ${assignments.join(', ')}, updated_at = now()
        WHERE id = $1 AND is_active = TRUE
        RETURNING ${companyColumns}`,
      values,
      client,
    );
    const company = result.rows[0];
    if (!company) {
      throw new AppError('NOT_FOUND', 'The company was not found.', { layer: 'repository/SQL' });
    }
    return company;
  });
}

export async function setLockDate(
  companyId: string,
  lockDate: string,
  reason: string | null,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<CompanyView> {
  requireUuid(companyId);
  const newDate = toIsoDate(lockDate);
  return withTx({ requestId: metadata.requestId, userId: metadata.actorUserId }, async (client) => {
    const current = await query<{ lockDate: unknown }>(
      `SELECT lock_date AS "lockDate" FROM companies WHERE id = $1 FOR UPDATE`,
      [companyId],
      client,
    );
    const row = current.rows[0];
    if (!row) {
      throw new AppError('NOT_FOUND', 'The company was not found.', { layer: 'repository/SQL' });
    }
    const previous = dbDateToIso(row.lockDate);
    const movingBackward = previous !== null && newDate < previous;
    if (movingBackward && !reason) {
      throw new AppError(
        'VALIDATION_ERROR',
        'A reason is required when moving the lock date backwards.',
        { layer: 'route/validation' },
      );
    }
    const updated = await query<CompanyView>(
      `UPDATE companies SET lock_date = $2, updated_at = now()
        WHERE id = $1 RETURNING ${companyColumns}`,
      [companyId, newDate],
      client,
    );
    const company = updated.rows[0];
    if (!company) {
      throw new AppError('NOT_FOUND', 'The company was not found.', { layer: 'repository/SQL' });
    }
    void movingBackward;
    return company;
  });
}

const LOGO_MIMES = new Set(['image/png', 'image/jpeg']);
const LETTERHEAD_MIMES = new Set(['image/png', 'image/jpeg', 'application/pdf']);
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LETTERHEAD_MAX_BYTES = 5 * 1024 * 1024;

export interface UploadedFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

async function storeCompanyFile(
  companyId: string,
  kind: 'logo' | 'letterhead',
  file: UploadedFile | undefined,
): Promise<CompanyView> {
  requireUuid(companyId);
  if (!file || file.buffer.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'A file is required.', { layer: 'route/validation' });
  }
  const allowed = kind === 'logo' ? LOGO_MIMES : LETTERHEAD_MIMES;
  const maxBytes = kind === 'logo' ? LOGO_MAX_BYTES : LETTERHEAD_MAX_BYTES;
  if (!allowed.has(file.mimetype)) {
    throw new AppError('VALIDATION_ERROR', 'The file type is not supported.', {
      layer: 'route/validation',
    });
  }
  if (file.size > maxBytes || file.buffer.length > maxBytes) {
    throw new AppError('VALIDATION_ERROR', 'The file exceeds the maximum size.', {
      layer: 'route/validation',
    });
  }
  const { key } = storageKeyFor(companyId, file.mimetype);
  await getStorage().put(key, file.buffer, file.mimetype);
  const column = kind === 'logo' ? 'logo_key' : 'letterhead_key';
  const result = await query<CompanyView>(
    `UPDATE companies SET ${column} = $2, updated_at = now()
      WHERE id = $1 AND is_active = TRUE RETURNING ${companyColumns}`,
    [companyId, key],
  );
  const company = result.rows[0];
  if (!company) {
    await getStorage().delete(key).catch(() => undefined);
    throw new AppError('NOT_FOUND', 'The company was not found.', { layer: 'repository/SQL' });
  }
  return company;
}

export function uploadCompanyLogo(companyId: string, file: UploadedFile | undefined) {
  return storeCompanyFile(companyId, 'logo', file);
}

export function uploadCompanyLetterhead(companyId: string, file: UploadedFile | undefined) {
  return storeCompanyFile(companyId, 'letterhead', file);
}

export interface CompanyImage {
  body: Buffer;
  mime: string;
}

export async function getCompanyImage(
  companyId: string,
  kind: 'logo' | 'letterhead',
): Promise<CompanyImage | null> {
  requireUuid(companyId);
  const column = kind === 'logo' ? 'logo_key' : 'letterhead_key';
  const result = await query<{ key: string | null }>(
    `SELECT ${column} AS key FROM companies WHERE id = $1 AND is_active = TRUE`,
    [companyId],
  );
  const key = result.rows[0]?.key;
  if (!key) return null;
  try {
    const storage = getStorage();
    const head = await storage.head(key);
    const mime = head.mime ?? 'application/octet-stream';
    if (!mime.startsWith('image/')) return null;
    return { body: await storage.get(key), mime };
  } catch {
    return null;
  }
}

async function loadSettings(companyId: string, executor?: Queryable): Promise<CompanySettings> {
  requireUuid(companyId);
  const cached = settingsCache.get(companyId, 'settings');
  if (cached) return cached;
  await query(
    `INSERT INTO settings (company_id) VALUES ($1) ON CONFLICT (company_id) DO NOTHING`,
    [companyId],
    executor,
  );
  const result = await query<CompanySettings>(
    `SELECT company_id AS "companyId", require_receipt_above AS "requireReceiptAbove",
            invoice_terms AS "invoiceTerms", invoice_prefix AS "invoicePrefix",
            quotation_prefix AS "quotationPrefix", bill_prefix AS "billPrefix",
            created_at AS "createdAt", updated_at AS "updatedAt"
       FROM settings WHERE company_id = $1`,
    [companyId],
    executor,
  );
  const settings = result.rows[0];
  if (!settings) {
    throw new AppError('NOT_FOUND', 'The company settings were not found.', {
      layer: 'repository/SQL',
    });
  }
  settingsCache.set(companyId, 'settings', settings);
  return settings;
}

export function getSettings(companyId: string): Promise<CompanySettings> {
  return loadSettings(companyId);
}

const settingsFields: Record<string, string> = {
  requireReceiptAbove: 'require_receipt_above',
  invoiceTerms: 'invoice_terms',
  invoicePrefix: 'invoice_prefix',
  quotationPrefix: 'quotation_prefix',
  billPrefix: 'bill_prefix',
};

export async function patchSettings(
  companyId: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata,
): Promise<CompanySettings> {
  requireUuid(companyId);
  const assignments: string[] = [];
  const values: unknown[] = [companyId];
  for (const [key, column] of Object.entries(settingsFields)) {
    if (changes[key] === undefined) continue;
    if (key === 'requireReceiptAbove') {
      const amount = Number(changes[key]);
      if (!Number.isFinite(amount) || amount < 0) {
        throw new AppError('VALIDATION_ERROR', 'requireReceiptAbove must be >= 0.', {
          layer: 'route/validation',
        });
      }
      values.push(String(amount));
    } else {
      if (typeof changes[key] !== 'string' || (changes[key] as string).length > 200) {
        throw new AppError('VALIDATION_ERROR', `${key} must be a string up to 200 chars.`, {
          layer: 'route/validation',
        });
      }
      values.push(changes[key]);
    }
    assignments.push(`${column} = $${values.length}`);
  }
  if (assignments.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'No supported settings fields were provided.', {
      layer: 'route/validation',
    });
  }
  await withTx({ requestId: metadata.requestId }, async (client) => {
    await query(
      `INSERT INTO settings (company_id) VALUES ($1) ON CONFLICT (company_id) DO NOTHING`,
      [companyId],
      client,
    );
    const result = await query<CompanySettings>(
      `UPDATE settings SET ${assignments.join(', ')}, updated_at = now()
        WHERE company_id = $1
        RETURNING company_id AS "companyId", require_receipt_above AS "requireReceiptAbove",
                  invoice_terms AS "invoiceTerms", invoice_prefix AS "invoicePrefix",
                  quotation_prefix AS "quotationPrefix", bill_prefix AS "billPrefix",
                  created_at AS "createdAt", updated_at AS "updatedAt"`,
      values,
      client,
    );
    if (!result.rows[0]) {
      throw new AppError('NOT_FOUND', 'The company settings were not found.', {
        layer: 'repository/SQL',
      });
    }
  });
  settingsCache.bumpVersion(companyId);
  return loadSettings(companyId);
}
