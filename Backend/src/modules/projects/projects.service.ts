import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeNameCursor, encodeNameCursor, parseLimit } from '../../pagination.js';
import type { RequestMetadata } from '../auth/auth.types.js';

export interface ProjectView {
  id: string;
  companyId: string;
  code: string;
  number: string | null;
  name: string;
  clientId: string | null;
  clientName?: string | null;
  status: string;
  startDate: string | null;
  endDate: string | null;
  budgetAmount: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SiteView {
  id: string;
  companyId: string;
  projectId: string;
  name: string;
  location: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const projectStatuses = new Set(['active', 'on_hold', 'completed', 'cancelled']);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

const projectColumns = `p.id, p.company_id AS "companyId", p.code, p.number, p.name,
  p.client_id AS "clientId", p.status,
  p.start_date::text AS "startDate", p.end_date::text AS "endDate",
  p.budget_amount::text AS "budgetAmount", p.notes,
  p.created_at AS "createdAt", p.updated_at AS "updatedAt"`;

const siteColumns = `id, company_id AS "companyId", project_id AS "projectId",
  name, location, is_active AS "isActive",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

function requireUuid(id: string, label = 'id'): void {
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

function optionalDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !datePattern.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${field} must be an ISO date (YYYY-MM-DD).`, {
      layer: 'route/validation',
    });
  }
  return value;
}

function optionalAmount(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new AppError('VALIDATION_ERROR', `${field} must be a non-negative number.`, {
      layer: 'route/validation',
    });
  }
  return new Decimal(amount).toFixed(2);
}

export interface ProjectFilters {
  status?: string;
  q?: string;
}

export function parseProjectQuery(input: Record<string, unknown>) {
  const filters: ProjectFilters = {};
  if (input.status !== undefined) {
    if (typeof input.status !== 'string' || !projectStatuses.has(input.status)) {
      throw new AppError('VALIDATION_ERROR', 'status must be a valid project status.', {
        layer: 'route/validation',
      });
    }
    filters.status = input.status;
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
  return { filters, limit: parseLimit(input.limit) };
}

export async function listProjects(
  companyId: string,
  filters: ProjectFilters,
  limit: number,
  cursorInput: unknown,
): Promise<{ projects: ProjectView[]; nextCursor: string | null }> {
  const conditions = ['p.company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.status) {
    values.push(filters.status);
    conditions.push(`p.status = $${values.length}`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(
      `(p.name ILIKE $${values.length} OR p.code ILIKE $${values.length})`,
    );
  }
  if (typeof cursorInput === 'string' && cursorInput) {
    const cursor = decodeNameCursor(cursorInput);
    values.push(cursor.name, cursor.id);
    conditions.push(`(p.name, p.id) > ($${values.length - 1}, $${values.length}::uuid)`);
  }
  values.push(limit + 1);
  const result = await query<ProjectView>(
    `SELECT ${projectColumns}, c.name AS "clientName"
       FROM projects p
       LEFT JOIN contacts c ON c.id = p.client_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY p.name, p.id
      LIMIT $${values.length}`,
    values,
  );
  const hasMore = result.rows.length > limit;
  const projects = result.rows.slice(0, limit);
  const last = projects.at(-1);
  return {
    projects,
    nextCursor: hasMore && last ? encodeNameCursor({ name: last.name, id: last.id }) : null,
  };
}

export async function getProject(companyId: string, projectId: string): Promise<ProjectView> {
  requireUuid(projectId, 'project id');
  const result = await query<ProjectView>(
    `SELECT ${projectColumns}, c.name AS "clientName"
       FROM projects p
       LEFT JOIN contacts c ON c.id = p.client_id
      WHERE p.id = $1 AND p.company_id = $2`,
    [projectId, companyId],
  );
  const project = result.rows[0];
  if (!project) {
    throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
  }
  return project;
}

async function assertClientInCompany(
  companyId: string,
  clientId: string | null,
  executor?: Queryable,
): Promise<void> {
  if (!clientId) return;
  const result = await query<{ id: string }>(
    `SELECT id FROM contacts WHERE id = $1 AND company_id = $2`,
    [clientId, companyId],
    executor,
  );
  if (!result.rows[0]) {
    throw new AppError('NOT_FOUND', 'The client contact was not found.', {
      layer: 'repository/SQL',
    });
  }
}

function projectInput(input: Record<string, unknown>, partial: boolean) {
  const values: Record<string, unknown> = {};
  if (input.code !== undefined || !partial) {
    const code = optionalText(input.code, 'code', 50);
    if (!code) {
      throw new AppError('VALIDATION_ERROR', 'code is required.', { layer: 'route/validation' });
    }
    values.code = code;
  }
  if (input.name !== undefined || !partial) {
    const name = optionalText(input.name, 'name', 200);
    if (!name) {
      throw new AppError('VALIDATION_ERROR', 'name is required.', { layer: 'route/validation' });
    }
    values.name = name;
  }
  if (input.clientId !== undefined) {
    if (input.clientId !== null && typeof input.clientId !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'clientId must be a uuid or null.', {
        layer: 'route/validation',
      });
    }
    if (typeof input.clientId === 'string') requireUuid(input.clientId, 'clientId');
    values.clientId = input.clientId;
  }
  if (input.status !== undefined) {
    if (typeof input.status !== 'string' || !projectStatuses.has(input.status)) {
      throw new AppError('VALIDATION_ERROR', 'status must be a valid project status.', {
        layer: 'route/validation',
      });
    }
    values.status = input.status;
  }
  if (input.startDate !== undefined) values.startDate = optionalDate(input.startDate, 'startDate');
  if (input.endDate !== undefined) values.endDate = optionalDate(input.endDate, 'endDate');
  if (input.budgetAmount !== undefined)
    values.budgetAmount = optionalAmount(input.budgetAmount, 'budgetAmount');
  if (input.notes !== undefined) values.notes = optionalText(input.notes, 'notes', 2000);
  return values;
}

export async function createProject(
  companyId: string,
  input: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<ProjectView> {
  const values = projectInput(input, false);
  await assertClientInCompany(companyId, (values.clientId as string | null) ?? null);
  const result = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const numResult = await query<{ no: string }>(
        `SELECT next_doc_number($1, 'project', 'PRJ', CURRENT_DATE) AS no`,
        [companyId],
        client,
      );
      const number = numResult.rows[0]?.no ?? null;
      const inserted = await query<{ id: string }>(
        `INSERT INTO projects (company_id, code, number, name, client_id, status,
                               start_date, end_date, budget_amount, notes)
         VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'active'), $7, $8, $9, $10)
         RETURNING id`,
        [
          companyId,
          values.code,
          number,
          values.name,
          values.clientId ?? null,
          values.status ?? null,
          values.startDate ?? null,
          values.endDate ?? null,
          values.budgetAmount ?? null,
          values.notes ?? null,
        ],
        client,
      );
      const project = inserted.rows[0];
      if (!project) {
        throw new AppError('INTERNAL', 'The project could not be created.', {
          layer: 'repository/SQL',
        });
      }
      return project.id;
    },
  );
  return getProject(companyId, result);
}

const projectPatchColumns: Record<string, string> = {
  code: 'code',
  name: 'name',
  clientId: 'client_id',
  status: 'status',
  startDate: 'start_date',
  endDate: 'end_date',
  budgetAmount: 'budget_amount',
  notes: 'notes',
};

async function unpostedDrafts(
  companyId: string,
  projectId: string,
  executor?: Queryable,
): Promise<Array<{ type: string; id: string; number: string }>> {
  const result = await query<{ type: string; id: string; number: string }>(
    `SELECT 'quotation' AS type, id, number FROM quotations
      WHERE company_id = $1 AND project_id = $2 AND status = 'draft'
     UNION ALL
     SELECT 'invoice', id, number FROM invoices
      WHERE company_id = $1 AND project_id = $2 AND status = 'draft'
     UNION ALL
     SELECT 'bill', id, number FROM bills
      WHERE company_id = $1 AND project_id = $2 AND status = 'draft'
     UNION ALL
     SELECT 'expense', id, number FROM expenses
      WHERE company_id = $1 AND project_id = $2 AND status = 'draft'
     UNION ALL
     SELECT 'cash_voucher', id, voucher_no FROM cash_vouchers
      WHERE company_id = $1 AND project_id = $2 AND status IN ('draft', 'approved')
     ORDER BY type, number`,
    [companyId, projectId],
    executor,
  );
  return result.rows;
}

export async function patchProject(
  companyId: string,
  projectId: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<ProjectView> {
  requireUuid(projectId, 'project id');
  const unknownKeys = Object.keys(changes).filter((key) => !(key in projectPatchColumns));
  if (unknownKeys.length > 0) {
    throw new AppError('VALIDATION_ERROR', `Unsupported fields: ${unknownKeys.join(', ')}.`, {
      layer: 'route/validation',
    });
  }
  const values = projectInput(changes, true);
  if (Object.keys(values).length === 0) {
    throw new AppError('VALIDATION_ERROR', 'No supported project fields were provided.', {
      layer: 'route/validation',
    });
  }
  if (values.clientId !== undefined) {
    await assertClientInCompany(
      companyId,
      values.clientId === null ? null : (values.clientId as string),
    );
  }
  await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ status: string }>(
        `SELECT status FROM projects WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [projectId, companyId],
        client,
      );
      if (!existing.rows[0]) {
        throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
      }
      if (values.status === 'completed') {
        const drafts = await unpostedDrafts(companyId, projectId, client);
        if (drafts.length > 0) {
          throw new AppError('CONFLICT', 'The project has unposted draft documents.', {
            details: { drafts },
            layer: 'service',
          });
        }
      }
      const assignments: string[] = [];
      const params: unknown[] = [projectId, companyId];
      for (const [key, column] of Object.entries(projectPatchColumns)) {
        if (values[key] === undefined) continue;
        params.push(values[key]);
        assignments.push(`${column} = $${params.length}`);
      }
      await query(
        `UPDATE projects SET ${assignments.join(', ')}, updated_at = now()
          WHERE id = $1 AND company_id = $2`,
        params,
        client,
      );
    },
  );
  return getProject(companyId, projectId);
}

export interface ProjectSummary {
  projectId: string;
  income: string;
  expenses: string;
  profit: string;
  budgetAmount: string | null;
  budgetUsedPct: string | null;
}

export async function projectSummary(
  companyId: string,
  projectId: string,
): Promise<ProjectSummary> {
  requireUuid(projectId, 'project id');
  const result = await query<{
    income: string;
    expenses: string;
    budgetAmount: string | null;
  }>(
    `SELECT
       COALESCE(SUM(CASE WHEN a.type = 'income' THEN l.credit - l.debit ELSE 0 END), 0)::text AS income,
       COALESCE(SUM(CASE WHEN a.type = 'expense' THEN l.debit - l.credit ELSE 0 END), 0)::text AS expenses,
       (SELECT budget_amount::text FROM projects WHERE id = $2 AND company_id = $1) AS "budgetAmount"
     FROM journal_lines l
     JOIN journal_entries e ON e.id = l.entry_id AND e.status = 'posted'
     JOIN accounts a ON a.id = l.account_id
     WHERE l.company_id = $1 AND l.project_id = $2`,
    [companyId, projectId],
  );
  const exists = await query<{ id: string }>(
    `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
    [projectId, companyId],
  );
  if (!exists.rows[0]) {
    throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
  }
  const row = result.rows[0];
  const income = row?.income ?? '0';
  const expenses = row?.expenses ?? '0';
  const profit = new Decimal(income).minus(expenses).toFixed(2);
  const budget = row?.budgetAmount ?? null;
  const budgetUsedPct =
    budget && Number(budget) > 0
      ? new Decimal(expenses).div(budget).mul(100).toDecimalPlaces(2).toFixed(2)
      : null;
  return {
    projectId,
    income,
    expenses,
    profit,
    budgetAmount: budget,
    budgetUsedPct,
  };
}

// ---------- sites ----------

export async function listProjectSites(
  companyId: string,
  projectId: string,
): Promise<SiteView[]> {
  requireUuid(projectId, 'project id');
  const project = await query<{ id: string }>(
    `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
    [projectId, companyId],
  );
  if (!project.rows[0]) {
    throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
  }
  const result = await query<SiteView>(
    `SELECT ${siteColumns} FROM sites
      WHERE company_id = $1 AND project_id = $2 ORDER BY name, id`,
    [companyId, projectId],
  );
  return result.rows;
}

export async function createSite(
  companyId: string,
  projectId: string,
  input: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<SiteView> {
  requireUuid(projectId, 'project id');
  const name = optionalText(input.name, 'name', 200);
  if (!name) {
    throw new AppError('VALIDATION_ERROR', 'name is required.', { layer: 'route/validation' });
  }
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const project = await query<{ id: string }>(
        `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
        [projectId, companyId],
        client,
      );
      if (!project.rows[0]) {
        throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
      }
      const inserted = await query<SiteView>(
        `INSERT INTO sites (company_id, project_id, name, location)
         VALUES ($1, $2, $3, $4) RETURNING ${siteColumns}`,
        [companyId, projectId, name, optionalText(input.location, 'location', 300)],
        client,
      );
      const site = inserted.rows[0];
      if (!site) {
        throw new AppError('INTERNAL', 'The site could not be created.', {
          layer: 'repository/SQL',
        });
      }
      return site;
    },
  );
}

export async function patchSite(
  companyId: string,
  siteId: string,
  changes: Record<string, unknown>,
): Promise<SiteView> {
  requireUuid(siteId, 'site id');
  const allowed = new Set(['name', 'location', 'isActive']);
  const unknownKeys = Object.keys(changes).filter((key) => !allowed.has(key));
  if (unknownKeys.length > 0) {
    throw new AppError('VALIDATION_ERROR', `Unsupported fields: ${unknownKeys.join(', ')}.`, {
      layer: 'route/validation',
    });
  }
  const assignments: string[] = [];
  const params: unknown[] = [siteId, companyId];
  if (changes.name !== undefined) {
    const name = optionalText(changes.name, 'name', 200);
    if (!name) {
      throw new AppError('VALIDATION_ERROR', 'name cannot be empty.', {
        layer: 'route/validation',
      });
    }
    params.push(name);
    assignments.push(`name = $${params.length}`);
  }
  if (changes.location !== undefined) {
    params.push(optionalText(changes.location, 'location', 300));
    assignments.push(`location = $${params.length}`);
  }
  if (changes.isActive !== undefined) {
    if (typeof changes.isActive !== 'boolean') {
      throw new AppError('VALIDATION_ERROR', 'isActive must be a boolean.', {
        layer: 'route/validation',
      });
    }
    params.push(changes.isActive);
    assignments.push(`is_active = $${params.length}`);
  }
  if (assignments.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'No supported site fields were provided.', {
      layer: 'route/validation',
    });
  }
  const result = await query<SiteView>(
    `UPDATE sites SET ${assignments.join(', ')}, updated_at = now()
      WHERE id = $1 AND company_id = $2 RETURNING ${siteColumns}`,
    params,
  );
  const site = result.rows[0];
  if (!site) {
    throw new AppError('NOT_FOUND', 'The site was not found.', { layer: 'repository/SQL' });
  }
  return site;
}
