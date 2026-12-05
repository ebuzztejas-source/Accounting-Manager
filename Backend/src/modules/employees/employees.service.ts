import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { decodeCursor, encodeCursor, parseLimit } from '../../pagination.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  money,
  nextDocNumber,
  optionalText,
  optionalUuid,
  parseDate,
  requireUuid,
  round2,
} from '../sales/common.js';
import Decimal from 'decimal.js';

export interface EmployeeView {
  id: string;
  companyId: string;
  employeeNo: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  nidaNo: string | null;
  tin: string | null;
  nssfNo: string | null;
  jobTitle: string | null;
  department: string | null;
  employmentType: string;
  hireDate: string | null;
  terminationDate: string | null;
  basicSalary: string;
  bankName: string | null;
  bankAccount: string | null;
  projectId: string | null;
  siteId: string | null;
  isActive: boolean;
  createdAt: unknown;
  updatedAt: unknown;
}

const employeeColumns = `e.id, e.company_id AS "companyId", e.employee_no AS "employeeNo",
  e.full_name AS "fullName", e.phone, e.email, e.nida_no AS "nidaNo", e.tin,
  e.nssf_no AS "nssfNo", e.job_title AS "jobTitle", e.department,
  e.employment_type AS "employmentType", e.hire_date::text AS "hireDate",
  e.termination_date::text AS "terminationDate", e.basic_salary::text AS "basicSalary",
  e.bank_name AS "bankName", e.bank_account AS "bankAccount",
  e.project_id AS "projectId", e.site_id AS "siteId", e.is_active AS "isActive",
  e.created_at AS "createdAt", e.updated_at AS "updatedAt"`;

const employmentTypes = new Set(['permanent', 'contract', 'casual']);

export function parseEmployeeBody(body: Record<string, unknown>, partial: boolean) {
  const out: Record<string, unknown> = {};
  const set = (key: string, value: unknown) => {
    out[key] = value;
  };
  if (!partial || body.fullName !== undefined || body.full_name !== undefined) {
    const name = optionalText(body.fullName ?? body.full_name ?? body.name, 'fullName', 200);
    if (!partial && !name) {
      throw new AppError('VALIDATION_ERROR', 'fullName is required.', {
        layer: 'route/validation',
      });
    }
    if (name !== undefined && name !== null) set('fullName', name);
    else if (!partial) throw new AppError('VALIDATION_ERROR', 'fullName is required.', { layer: 'route/validation' });
  }
  const textFields: Array<[string, string, number]> = [
    ['phone', 'phone', 50],
    ['email', 'email', 200],
    ['nidaNo', 'nidaNo', 50],
    ['nida_no', 'nidaNo', 50],
    ['tin', 'tin', 50],
    ['nssfNo', 'nssfNo', 50],
    ['nssf_no', 'nssfNo', 50],
    ['jobTitle', 'jobTitle', 200],
    ['job_title', 'jobTitle', 200],
    ['department', 'department', 200],
    ['bankName', 'bankName', 200],
    ['bank_name', 'bankName', 200],
    ['bankAccount', 'bankAccount', 100],
    ['bank_account', 'bankAccount', 100],
  ];
  const seen = new Set<string>();
  for (const [bodyKey, field, max] of textFields) {
    if (seen.has(field) && body[bodyKey] === undefined) continue;
    if (body[bodyKey] !== undefined) {
      const value = optionalText(body[bodyKey], bodyKey, max);
      if (field === 'email' && value && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
        throw new AppError('VALIDATION_ERROR', 'email is not valid.', { layer: 'route/validation' });
      }
      set(field, value);
      seen.add(field);
    }
  }
  if (!partial || body.employmentType !== undefined || body.employment_type !== undefined) {
    const type = body.employmentType ?? body.employment_type ?? 'permanent';
    if (typeof type !== 'string' || !employmentTypes.has(type)) {
      throw new AppError('VALIDATION_ERROR', 'employmentType must be permanent, contract or casual.', {
        layer: 'route/validation',
      });
    }
    set('employmentType', type);
  }
  if (!partial || body.hireDate !== undefined || body.hire_date !== undefined) {
    const hire = body.hireDate ?? body.hire_date;
    if (hire !== undefined && hire !== null && hire !== '') {
      set('hireDate', parseDate(hire, 'hireDate', true));
    } else if (!partial) {
      set('hireDate', null);
    }
  }
  if (body.basicSalary !== undefined || body.basic_salary !== undefined) {
    const salary = money(body.basicSalary ?? body.basic_salary, 'basicSalary');
    if (salary.isNegative()) {
      throw new AppError('VALIDATION_ERROR', 'basicSalary cannot be negative.', {
        layer: 'route/validation',
      });
    }
    set('basicSalary', salary);
  } else if (!partial) {
    set('basicSalary', new Decimal(0));
  }
  for (const [bodyKey, field] of [
    ['projectId', 'projectId'],
    ['project_id', 'projectId'],
    ['siteId', 'siteId'],
    ['site_id', 'siteId'],
  ] as const) {
    if (body[bodyKey] !== undefined) {
      set(field, optionalUuid(body[bodyKey], field));
    }
  }
  if (body.isActive !== undefined || body.is_active !== undefined) {
    const value = body.isActive ?? body.is_active;
    if (typeof value !== 'boolean') {
      throw new AppError('VALIDATION_ERROR', 'isActive must be a boolean.', {
        layer: 'route/validation',
      });
    }
    set('isActive', value);
  }
  return out;
}

const columnFor: Record<string, string> = {
  fullName: 'full_name',
  phone: 'phone',
  email: 'email',
  nidaNo: 'nida_no',
  tin: 'tin',
  nssfNo: 'nssf_no',
  jobTitle: 'job_title',
  department: 'department',
  employmentType: 'employment_type',
  hireDate: 'hire_date',
  basicSalary: 'basic_salary',
  bankName: 'bank_name',
  bankAccount: 'bank_account',
  projectId: 'project_id',
  siteId: 'site_id',
  isActive: 'is_active',
};

async function validateRefs(
  executor: Queryable,
  companyId: string,
  input: Record<string, unknown>,
): Promise<void> {
  const projectId = input.projectId as string | null | undefined;
  const siteId = input.siteId as string | null | undefined;
  if (projectId) {
    const project = await query<{ id: string }>(
      `SELECT id FROM projects WHERE id = $1 AND company_id = $2`,
      [projectId, companyId],
      executor,
    );
    if (!project.rows[0]) {
      throw new AppError('NOT_FOUND', 'The project was not found.', { layer: 'repository/SQL' });
    }
  }
  if (siteId) {
    const site = await query<{ id: string; projectId: string | null }>(
      `SELECT id, project_id AS "projectId" FROM sites WHERE id = $1 AND company_id = $2`,
      [siteId, companyId],
      executor,
    );
    const row = site.rows[0];
    if (!row) {
      throw new AppError('NOT_FOUND', 'The site was not found.', { layer: 'repository/SQL' });
    }
    if (projectId && row.projectId !== projectId) {
      throw new AppError('VALIDATION_ERROR', 'The site does not belong to the project.', {
        layer: 'service',
      });
    }
  }
}

export function parseEmployeeQuery(input: Record<string, unknown>) {
  const filters: { q?: string; isActive?: boolean; projectId?: string; siteId?: string } = {};
  if (typeof input.q === 'string' && input.q.trim()) filters.q = input.q.trim();
  if (input.isActive !== undefined && input.isActive !== '') {
    if (input.isActive === 'true' || input.isActive === true) filters.isActive = true;
    else if (input.isActive === 'false' || input.isActive === false) filters.isActive = false;
    else {
      throw new AppError('VALIDATION_ERROR', 'isActive must be true or false.', {
        layer: 'route/validation',
      });
    }
  }
  const projectId = optionalUuid(input.projectId ?? input.project_id, 'projectId');
  if (projectId) filters.projectId = projectId;
  const siteId = optionalUuid(input.siteId ?? input.site_id, 'siteId');
  if (siteId) filters.siteId = siteId;
  return { filters, limit: parseLimit(input.limit) };
}

export async function listEmployees(
  companyId: string,
  filters: { q?: string; isActive?: boolean; projectId?: string; siteId?: string },
  limit: number,
  cursorValue: unknown,
): Promise<{ employees: EmployeeView[]; nextCursor: string | null }> {
  const conditions = ['e.company_id = $1'];
  const values: unknown[] = [companyId];
  if (filters.isActive !== undefined) {
    values.push(filters.isActive);
    conditions.push(`e.is_active = $${values.length}`);
  }
  if (filters.projectId) {
    values.push(filters.projectId);
    conditions.push(`e.project_id = $${values.length}::uuid`);
  }
  if (filters.siteId) {
    values.push(filters.siteId);
    conditions.push(`e.site_id = $${values.length}::uuid`);
  }
  if (filters.q) {
    values.push(`%${filters.q}%`);
    conditions.push(
      `(e.full_name ILIKE $${values.length} OR e.employee_no ILIKE $${values.length} OR e.nida_no ILIKE $${values.length})`,
    );
  }
  if (typeof cursorValue === 'string' && cursorValue) {
    const cursor = decodeCursor(cursorValue);
    values.push(cursor.createdAt, cursor.id);
    conditions.push(
      `(e.employee_no, e.id) > ($${values.length - 1}, $${values.length}::uuid)`,
    );
  }
  values.push(limit + 1);
  const result = await query<EmployeeView>(
    `SELECT ${employeeColumns} FROM employees e
      WHERE ${conditions.join(' AND ')}
      ORDER BY e.employee_no, e.id
      LIMIT $${values.length}`,
    values,
  );
  const rows = result.rows;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor({ createdAt: last.employeeNo, id: last.id }) : null;
  return { employees: page, nextCursor };
}

export async function getEmployee(
  companyId: string,
  id: string,
  executor?: Queryable,
): Promise<EmployeeView> {
  requireUuid(id, 'id');
  const result = await query<EmployeeView>(
    `SELECT ${employeeColumns} FROM employees e WHERE e.id = $1 AND e.company_id = $2`,
    [id, companyId],
    executor,
  );
  const row = result.rows[0];
  if (!row) {
    throw new AppError('NOT_FOUND', 'The employee was not found.', { layer: 'repository/SQL' });
  }
  return row;
}

export async function createEmployee(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<EmployeeView> {
  const input = parseEmployeeBody(body, false);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await validateRefs(client, companyId, input);
      const hireDate = (input.hireDate as string | null) ?? new Date().toISOString().slice(0, 10);
      const employeeNo =
        optionalText(body.employeeNo ?? body.employee_no, 'employeeNo', 50) ??
        (await nextDocNumber(client, companyId, 'employee', 'EMP', hireDate));
      try {
        const inserted = await query<{ id: string }>(
          `INSERT INTO employees
             (company_id, employee_no, full_name, phone, email, nida_no, tin, nssf_no,
              job_title, department, employment_type, hire_date, basic_salary,
              bank_name, bank_account, project_id, site_id, is_active)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::date,$13,$14,$15,$16,$17,true)
           RETURNING id`,
          [
            companyId,
            employeeNo,
            input.fullName,
            input.phone ?? null,
            input.email ?? null,
            input.nidaNo ?? null,
            input.tin ?? null,
            input.nssfNo ?? null,
            input.jobTitle ?? null,
            input.department ?? null,
            input.employmentType,
            hireDate,
            round2(input.basicSalary as Decimal),
            input.bankName ?? null,
            input.bankAccount ?? null,
            input.projectId ?? null,
            input.siteId ?? null,
          ],
          client,
        );
        const id = inserted.rows[0]?.id;
        if (!id) {
          throw new AppError('INTERNAL', 'The employee could not be created.', {
            layer: 'repository/SQL',
          });
        }
        return getEmployee(companyId, id, client);
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          throw new AppError('CONFLICT', 'An employee with this number already exists.', {
            layer: 'repository/SQL',
          });
        }
        throw error;
      }
    },
  );
}

export async function patchEmployee(
  companyId: string,
  id: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<EmployeeView> {
  requireUuid(id, 'id');
  const input = parseEmployeeBody(changes, true);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await getEmployee(companyId, id, client);
      await validateRefs(client, companyId, input);
      const sets: string[] = [];
      const values: unknown[] = [id, companyId];
      for (const [field, value] of Object.entries(input)) {
        const column = columnFor[field];
        if (!column) continue;
        // Decimal must be serialized explicitly: pg JSON.stringify's unknown
        // objects and Decimal.toJSON would inject quotes into numerics.
        values.push(value instanceof Decimal ? round2(value) : value);
        sets.push(
          column === 'hire_date' ? `${column} = $${values.length}::date` : `${column} = $${values.length}`,
        );
      }
      if (sets.length > 0) {
        await query(
          `UPDATE employees SET ${sets.join(', ')}, updated_at = now()
            WHERE id = $1 AND company_id = $2`,
          values,
          client,
        );
      }
      return getEmployee(companyId, id, client);
    },
  );
}

export async function terminateEmployee(
  companyId: string,
  id: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<EmployeeView> {
  requireUuid(id, 'id');
  const date = parseDate(body.date ?? body.terminationDate ?? body.termination_date, 'date', true);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await getEmployee(companyId, id, client);
      // termination_date drives payroll exclusion; is_active stays a manual flag
      // so future-dated terminations still pay for periods before that date.
      await query(
        `UPDATE employees SET termination_date = $3::date, updated_at = now()
          WHERE id = $1 AND company_id = $2`,
        [id, companyId, date],
        client,
      );
      return getEmployee(companyId, id, client);
    },
  );
}

// ---------- Pay items ----------

export interface PayItemView {
  id: string;
  employeeId: string;
  name: string;
  kind: string;
  amount: string;
  isTaxable: boolean;
  isActive: boolean;
  createdAt: unknown;
}

export async function listPayItems(
  companyId: string,
  employeeId: string,
): Promise<PayItemView[]> {
  requireUuid(employeeId, 'employeeId');
  await getEmployee(companyId, employeeId);
  const result = await query<PayItemView>(
    `SELECT id, employee_id AS "employeeId", name, kind, amount::text AS amount,
            is_taxable AS "isTaxable", is_active AS "isActive", created_at AS "createdAt"
       FROM employee_pay_items
      WHERE company_id = $1 AND employee_id = $2
      ORDER BY name, id`,
    [companyId, employeeId],
  );
  return result.rows;
}

export async function addPayItem(
  companyId: string,
  employeeId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PayItemView> {
  requireUuid(employeeId, 'employeeId');
  const name = optionalText(body.name, 'name', 200);
  if (!name) {
    throw new AppError('VALIDATION_ERROR', 'name is required.', { layer: 'route/validation' });
  }
  const kind = body.kind;
  if (kind !== 'allowance' && kind !== 'deduction') {
    throw new AppError('VALIDATION_ERROR', 'kind must be allowance or deduction.', {
      layer: 'route/validation',
    });
  }
  const amount = money(body.amount, 'amount');
  if (!amount.greaterThan(0)) {
    throw new AppError('VALIDATION_ERROR', 'amount must be greater than zero.', {
      layer: 'route/validation',
    });
  }
  const isTaxable = body.isTaxable === undefined ? true : body.isTaxable;
  if (typeof isTaxable !== 'boolean') {
    throw new AppError('VALIDATION_ERROR', 'isTaxable must be a boolean.', {
      layer: 'route/validation',
    });
  }
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await getEmployee(companyId, employeeId, client);
      const inserted = await query<PayItemView>(
        `INSERT INTO employee_pay_items
           (company_id, employee_id, name, kind, amount, is_taxable, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, true)
         RETURNING id, employee_id AS "employeeId", name, kind, amount::text AS amount,
                   is_taxable AS "isTaxable", is_active AS "isActive", created_at AS "createdAt"`,
        [companyId, employeeId, name, kind, round2(amount), isTaxable],
        client,
      );
      const row = inserted.rows[0];
      if (!row) {
        throw new AppError('INTERNAL', 'The pay item could not be created.', {
          layer: 'repository/SQL',
        });
      }
      return row;
    },
  );
}
