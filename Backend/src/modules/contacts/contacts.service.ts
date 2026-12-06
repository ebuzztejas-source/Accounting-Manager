import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeNameCursor, encodeNameCursor, parseLimit } from '../../pagination.js';
import type { RequestMetadata } from '../auth/auth.types.js';

export interface ContactView {
  id: string;
  companyId: string;
  type: string;
  name: string;
  tin: string | null;
  vrn: string | null;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  paymentTermsDays: number;
  notes: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const contactTypes = new Set(['client', 'supplier', 'both']);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tinPattern = /^[0-9-]+$/;

const columns = `id, company_id AS "companyId", type, name, tin, vrn,
  contact_person AS "contactPerson", phone, email, address,
  payment_terms_days AS "paymentTermsDays", notes,
  is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"`;

function requireUuid(id: string, label = 'contact id'): void {
  if (!uuidPattern.test(id)) {
    throw new AppError('VALIDATION_ERROR', `A valid ${label} is required.`, {
      layer: 'route/validation',
    });
  }
}

function optionalText(value: unknown, field: string, max = 500): string | null {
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

function validateTin(value: string | null): string | null {
  if (value !== null && !tinPattern.test(value)) {
    throw new AppError('VALIDATION_ERROR', 'tin must contain only digits and dashes.', {
      layer: 'route/validation',
    });
  }
  return value;
}

async function tinWarnings(
  companyId: string,
  tin: string | null,
  excludeId: string | null,
  executor?: Queryable,
): Promise<string[]> {
  if (!tin) return [];
  const result = await query<{ count: number }>(
    `SELECT count(*)::int AS count FROM contacts
      WHERE company_id = $1 AND tin = $2 AND ($3::uuid IS NULL OR id <> $3)`,
    [companyId, tin, excludeId],
    executor,
  );
  return (result.rows[0]?.count ?? 0) > 0
    ? [`Another contact in this company already uses TIN ${tin}.`]
    : [];
}

export interface ContactFilters {
  type?: string;
  q?: string;
  active?: boolean;
}

export function parseContactQuery(input: Record<string, unknown>) {
  const filters: ContactFilters = {};
  if (input.type !== undefined) {
    if (typeof input.type !== 'string' || !contactTypes.has(input.type)) {
      throw new AppError('VALIDATION_ERROR', 'type must be client, supplier or both.', {
        layer: 'route/validation',
      });
    }
    filters.type = input.type;
  }
  if (input.q !== undefined) {
    if (typeof input.q !== 'string' || input.q.length > 200) {
      throw new AppError('VALIDATION_ERROR', 'q must be a string up to 200 chars.', {
        layer: 'route/validation',
      });
    }
    const q = input.q.trim();
    if (q) filters.q = q;
  }
  if (input.active !== undefined) {
    if (input.active !== 'true' && input.active !== 'false') {
      throw new AppError('VALIDATION_ERROR', 'active must be true or false.', {
        layer: 'route/validation',
      });
    }
    filters.active = input.active === 'true';
  }
  return { filters, limit: parseLimit(input.limit) };
}

export async function listContacts(
  companyId: string,
  filters: ContactFilters,
  limit: number,
  cursorInput: unknown,
): Promise<{ contacts: ContactView[]; nextCursor: string | null }> {
  const conditions = ['company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.type === 'client') {
    conditions.push(`type IN ('client', 'both')`);
  } else if (filters.type === 'supplier') {
    conditions.push(`type IN ('supplier', 'both')`);
  } else if (filters.type === 'both') {
    conditions.push(`type = 'both'`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(
      `(name ILIKE $${values.length} OR tin ILIKE $${values.length} OR phone ILIKE $${values.length})`,
    );
  }
  if (filters.active !== undefined) {
    values.push(filters.active);
    conditions.push(`is_active = $${values.length}`);
  }
  if (typeof cursorInput === 'string' && cursorInput) {
    const cursor = decodeNameCursor(cursorInput);
    values.push(cursor.name, cursor.id);
    conditions.push(`(name, id) > ($${values.length - 1}, $${values.length}::uuid)`);
  }
  values.push(limit + 1);
  const result = await query<ContactView>(
    `SELECT ${columns} FROM contacts
      WHERE ${conditions.join(' AND ')}
      ORDER BY name, id
      LIMIT $${values.length}`,
    values,
  );
  const hasMore = result.rows.length > limit;
  const contacts = result.rows.slice(0, limit);
  const last = contacts.at(-1);
  return {
    contacts,
    nextCursor: hasMore && last ? encodeNameCursor({ name: last.name, id: last.id }) : null,
  };
}

export async function getContact(companyId: string, contactId: string): Promise<ContactView> {
  requireUuid(contactId);
  const result = await query<ContactView>(
    `SELECT ${columns} FROM contacts WHERE id = $1 AND company_id = $2`,
    [contactId, companyId],
  );
  const contact = result.rows[0];
  if (!contact) {
    throw new AppError('NOT_FOUND', 'The contact was not found.', { layer: 'repository/SQL' });
  }
  return contact;
}

const writableFields = new Set([
  'type',
  'name',
  'tin',
  'vrn',
  'contactPerson',
  'phone',
  'email',
  'address',
  'paymentTermsDays',
  'notes',
]);

function contactValues(input: Record<string, unknown>, partial: boolean) {
  const values: Record<string, unknown> = {};
  if (input.type !== undefined || !partial) {
    if (typeof input.type !== 'string' || !contactTypes.has(input.type)) {
      throw new AppError('VALIDATION_ERROR', 'type must be client, supplier or both.', {
        layer: 'route/validation',
      });
    }
    values.type = input.type;
  }
  if (input.name !== undefined || !partial) {
    const name = optionalText(input.name, 'name', 200);
    if (!name) {
      throw new AppError('VALIDATION_ERROR', 'name is required.', { layer: 'route/validation' });
    }
    values.name = name;
  }
  if (input.tin !== undefined) values.tin = validateTin(optionalText(input.tin, 'tin', 50));
  if (input.vrn !== undefined) values.vrn = optionalText(input.vrn, 'vrn', 50);
  if (input.contactPerson !== undefined)
    values.contactPerson = optionalText(input.contactPerson, 'contactPerson', 200);
  if (input.phone !== undefined) values.phone = optionalText(input.phone, 'phone', 50);
  if (input.email !== undefined) values.email = optionalText(input.email, 'email', 254);
  if (input.address !== undefined) values.address = optionalText(input.address, 'address', 1000);
  if (input.notes !== undefined) values.notes = optionalText(input.notes, 'notes', 2000);
  if (input.paymentTermsDays !== undefined || !partial) {
    const days = Number(input.paymentTermsDays ?? 30);
    if (!Number.isInteger(days) || days < 0 || days > 3650) {
      throw new AppError('VALIDATION_ERROR', 'paymentTermsDays must be an integer 0-3650.', {
        layer: 'route/validation',
      });
    }
    values.paymentTermsDays = days;
  }
  return values;
}

const columnFor: Record<string, string> = {
  type: 'type',
  name: 'name',
  tin: 'tin',
  vrn: 'vrn',
  contactPerson: 'contact_person',
  phone: 'phone',
  email: 'email',
  address: 'address',
  paymentTermsDays: 'payment_terms_days',
  notes: 'notes',
};

export async function createContact(
  companyId: string,
  input: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<{ contact: ContactView; warnings: string[] }> {
  const values = contactValues(input, false);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const warnings = await tinWarnings(
        companyId,
        (values.tin as string | null) ?? null,
        null,
        client,
      );
      const result = await query<ContactView>(
        `INSERT INTO contacts (company_id, type, name, tin, vrn, contact_person, phone,
                               email, address, payment_terms_days, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING ${columns}`,
        [
          companyId,
          values.type,
          values.name,
          values.tin ?? null,
          values.vrn ?? null,
          values.contactPerson ?? null,
          values.phone ?? null,
          values.email ?? null,
          values.address ?? null,
          values.paymentTermsDays,
          values.notes ?? null,
        ],
        client,
      );
      const contact = result.rows[0];
      if (!contact) {
        throw new AppError('INTERNAL', 'The contact could not be created.', {
          layer: 'repository/SQL',
        });
      }
      return { contact, warnings };
    },
  );
}

export async function patchContact(
  companyId: string,
  contactId: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<{ contact: ContactView; warnings: string[] }> {
  requireUuid(contactId);
  const unknownKeys = Object.keys(changes).filter((key) => !writableFields.has(key));
  if (unknownKeys.length > 0) {
    throw new AppError('VALIDATION_ERROR', `Unsupported fields: ${unknownKeys.join(', ')}.`, {
      layer: 'route/validation',
    });
  }
  const values = contactValues(changes, true);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const assignments: string[] = [];
      const params: unknown[] = [contactId, companyId];
      for (const [key, column] of Object.entries(columnFor)) {
        if (values[key] === undefined) continue;
        params.push(values[key]);
        assignments.push(`${column} = $${params.length}`);
      }
      if (assignments.length === 0) {
        throw new AppError('VALIDATION_ERROR', 'No supported contact fields were provided.', {
          layer: 'route/validation',
        });
      }
      const warnings = await tinWarnings(
        companyId,
        values.tin === undefined ? null : ((values.tin as string | null) ?? null),
        contactId,
        client,
      );
      const result = await query<ContactView>(
        `UPDATE contacts SET ${assignments.join(', ')}, updated_at = now()
          WHERE id = $1 AND company_id = $2 RETURNING ${columns}`,
        params,
        client,
      );
      const contact = result.rows[0];
      if (!contact) {
        throw new AppError('NOT_FOUND', 'The contact was not found.', { layer: 'repository/SQL' });
      }
      return { contact, warnings };
    },
  );
}

export async function deactivateContact(
  companyId: string,
  contactId: string,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<ContactView> {
  requireUuid(contactId);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const result = await query<ContactView>(
        `UPDATE contacts SET is_active = FALSE, updated_at = now()
          WHERE id = $1 AND company_id = $2 RETURNING ${columns}`,
        [contactId, companyId],
        client,
      );
      const contact = result.rows[0];
      if (!contact) {
        throw new AppError('NOT_FOUND', 'The contact was not found.', { layer: 'repository/SQL' });
      }
      return contact;
    },
  );
}

export interface ContactSummary {
  contactId: string;
  outstandingBalance: string;
  overdueBalance: string;
  receivableOutstanding: string;
  payableOutstanding: string;
  lastDocuments: Array<{
    kind: string;
    id: string;
    number: string;
    date: string;
    balance: string;
    daysOverdue: number;
  }>;
}

export async function contactSummary(
  companyId: string,
  contactId: string,
): Promise<ContactSummary> {
  requireUuid(contactId);
  const exists = await query<{ id: string }>(
    `SELECT id FROM contacts WHERE id = $1 AND company_id = $2`,
    [contactId, companyId],
  );
  if (!exists.rows[0]) {
    throw new AppError('NOT_FOUND', 'The contact was not found.', { layer: 'repository/SQL' });
  }
  const result = await query<{
    receivableOutstanding: string;
    payableOutstanding: string;
    receivableOverdue: string;
    payableOverdue: string;
    documents: ContactSummary['lastDocuments'];
  }>(
    `WITH recv AS (
       SELECT invoice_id, number, due_date, balance, days_overdue FROM v_receivables
        WHERE company_id = $1 AND contact_id = $2
     ), pay AS (
       SELECT bill_id, number, due_date, balance, days_overdue FROM v_payables
        WHERE company_id = $1 AND contact_id = $2
     ), docs AS (
       SELECT kind, ref_id, number, doc_date, balance, days_overdue FROM (
         SELECT 'invoice' AS kind, invoice_id AS ref_id, number, due_date AS doc_date,
                balance, days_overdue FROM recv
         UNION ALL
         SELECT 'bill', bill_id, number, due_date, balance, days_overdue FROM pay
       ) d
       ORDER BY doc_date DESC, ref_id DESC
       LIMIT 5
     )
     SELECT
       (SELECT COALESCE(SUM(balance), 0)::text FROM recv) AS "receivableOutstanding",
       (SELECT COALESCE(SUM(balance), 0)::text FROM pay)   AS "payableOutstanding",
       (SELECT COALESCE(SUM(balance), 0)::text FROM recv WHERE days_overdue > 0) AS "receivableOverdue",
       (SELECT COALESCE(SUM(balance), 0)::text FROM pay   WHERE days_overdue > 0) AS "payableOverdue",
       (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'kind', kind, 'id', ref_id, 'number', number, 'date', doc_date,
          'balance', balance::text, 'daysOverdue', days_overdue)
          ORDER BY doc_date DESC, ref_id DESC), '[]'::jsonb) FROM docs) AS documents`,
    [companyId, contactId],
  );
  const row = result.rows[0];
  const receivable = row?.receivableOutstanding ?? '0';
  const payable = row?.payableOutstanding ?? '0';
  const receivableOverdue = row?.receivableOverdue ?? '0';
  const payableOverdue = row?.payableOverdue ?? '0';
  const net = (a: string, b: string) => new Decimal(a).minus(b).toFixed(2);
  return {
    contactId,
    receivableOutstanding: receivable,
    payableOutstanding: payable,
    outstandingBalance: net(receivable, payable),
    overdueBalance: net(receivableOverdue, payableOverdue),
    lastDocuments: row?.documents ?? [],
  };
}
