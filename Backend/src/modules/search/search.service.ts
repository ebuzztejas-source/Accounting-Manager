import { AppError } from '../../errors.js';
import { query } from '../../db.js';
import { hasPermission, type Permission } from '../../lib/permissions.js';
import type { CompanyRole } from '../auth/auth.types.js';

export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 200;
export const SEARCH_DEFAULT_LIMIT = 5;
export const SEARCH_MAX_LIMIT = 10;

export interface SearchResult {
  type: string;
  id: string;
  title: string;
  subtitle: string | null;
  amount: string | null;
  date: string | null;
  url: string;
}

export interface SearchGroup {
  type: string;
  results: SearchResult[];
}

interface SearchFilters {
  q: string;
  limit: number;
  canPayroll: boolean;
}

export function parseSearchQuery(input: Record<string, unknown>, role: CompanyRole | undefined): SearchFilters {
  const raw = input.q;
  if (typeof raw !== 'string') {
    throw new AppError('VALIDATION_ERROR', 'q must be a string.', { layer: 'route/validation' });
  }
  const q = raw.trim();
  if (q.length < SEARCH_MIN_LENGTH) {
    throw new AppError('VALIDATION_ERROR', `q must be at least ${SEARCH_MIN_LENGTH} characters.`, {
      layer: 'route/validation',
    });
  }
  if (q.length > SEARCH_MAX_LENGTH) {
    throw new AppError('VALIDATION_ERROR', `q must be at most ${SEARCH_MAX_LENGTH} characters.`, {
      layer: 'route/validation',
    });
  }
  let limit = SEARCH_DEFAULT_LIMIT;
  if (input.limit !== undefined && input.limit !== '') {
    const parsed = Number(input.limit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > SEARCH_MAX_LIMIT) {
      throw new AppError('VALIDATION_ERROR', `limit must be an integer from 1 to ${SEARCH_MAX_LIMIT}.`, {
        layer: 'route/validation',
      });
    }
    limit = parsed;
  }
  const canPayroll = role ? hasPermission(role, 'manage_payroll' satisfies Permission) : false;
  return { q, limit, canPayroll };
}

// Each branch emits: grp, type, id, title, subtitle, amount, date, url, rank, sim.
// rank 0 = exact, 1 = prefix, 2 = fuzzy; sim = trigram similarity for ordering.
const BRANCHES: Array<{ group: string; payrollOnly?: boolean; sql: string }> = [
  {
    group: 'contacts',
    sql: `SELECT 'contacts' AS grp, 'contact' AS type, c.id::text AS id,
             c.name AS title,
             COALESCE(NULLIF(c.phone, ''), c.email, c.tin) AS subtitle,
             NULL::text AS amount, c.created_at::date::text AS date,
             '/contacts/' || c.id AS url,
             CASE WHEN lower(c.name) = lower($2) THEN 0
                  WHEN c.name ILIKE ($2 || '%') THEN 1 ELSE 2 END AS rank,
             GREATEST(similarity(c.name, $2), similarity(COALESCE(c.tin,''), $2),
                      similarity(COALESCE(c.phone,''), $2)) AS sim
        FROM contacts c
       WHERE c.company_id = $1 AND c.is_active = TRUE
         AND (c.name ILIKE ('%' || $2 || '%') OR c.tin ILIKE ('%' || $2 || '%')
              OR c.phone ILIKE ('%' || $2 || '%')
              OR c.name % $2 OR c.tin % $2 OR c.phone % $2)`,
  },
  {
    group: 'invoices',
    sql: `SELECT 'invoices' AS grp, 'invoice' AS type, i.id::text AS id,
             i.number AS title, c.name AS subtitle,
             i.total::text AS amount, i.issue_date::text AS date,
             '/sales/invoices/' || i.id AS url,
             CASE WHEN lower(i.number) = lower($2) THEN 0
                  WHEN i.number ILIKE ($2 || '%') THEN 1 ELSE 2 END AS rank,
             GREATEST(similarity(i.number, $2), similarity(c.name, $2)) AS sim
        FROM invoices i JOIN contacts c ON c.id = i.contact_id AND c.company_id = $1
       WHERE i.company_id = $1 AND i.status <> 'void'
         AND (i.number ILIKE ('%' || $2 || '%') OR c.name ILIKE ('%' || $2 || '%')
              OR i.number % $2 OR c.name % $2)`,
  },
  {
    group: 'quotations',
    sql: `SELECT 'quotations' AS grp, 'quotation' AS type, q.id::text AS id,
             q.number AS title, c.name AS subtitle,
             q.total::text AS amount, q.issue_date::text AS date,
             '/sales/quotations/' || q.id AS url,
             CASE WHEN lower(q.number) = lower($2) THEN 0
                  WHEN q.number ILIKE ($2 || '%') THEN 1 ELSE 2 END AS rank,
             GREATEST(similarity(q.number, $2), similarity(c.name, $2)) AS sim
        FROM quotations q JOIN contacts c ON c.id = q.contact_id AND c.company_id = $1
       WHERE q.company_id = $1
         AND (q.number ILIKE ('%' || $2 || '%') OR c.name ILIKE ('%' || $2 || '%')
              OR q.number % $2 OR c.name % $2)`,
  },
  {
    group: 'bills',
    sql: `SELECT 'bills' AS grp, 'bill' AS type, b.id::text AS id,
             b.number AS title, c.name AS subtitle,
             b.total::text AS amount, b.bill_date::text AS date,
             '/purchases/bills/' || b.id AS url,
             CASE WHEN lower(b.number) = lower($2) OR lower(b.supplier_bill_no) = lower($2) THEN 0
                  WHEN b.number ILIKE ($2 || '%') OR b.supplier_bill_no ILIKE ($2 || '%') THEN 1
                  ELSE 2 END AS rank,
             GREATEST(similarity(b.number, $2), similarity(COALESCE(b.supplier_bill_no,''), $2),
                      similarity(c.name, $2)) AS sim
        FROM bills b JOIN contacts c ON c.id = b.contact_id AND c.company_id = $1
       WHERE b.company_id = $1 AND b.status <> 'void'
         AND (b.number ILIKE ('%' || $2 || '%') OR b.supplier_bill_no ILIKE ('%' || $2 || '%')
              OR c.name ILIKE ('%' || $2 || '%')
              OR b.number % $2 OR b.supplier_bill_no % $2 OR c.name % $2)`,
  },
  {
    group: 'expenses',
    sql: `SELECT 'expenses' AS grp, 'expense' AS type, e.id::text AS id,
             e.number AS title, COALESCE(e.payee_name, c.name) AS subtitle,
             e.total::text AS amount, e.expense_date::text AS date,
             '/expenses/' || e.id AS url,
             CASE WHEN lower(e.number) = lower($2) THEN 0
                  WHEN e.number ILIKE ($2 || '%') THEN 1 ELSE 2 END AS rank,
             GREATEST(similarity(e.number, $2), similarity(COALESCE(e.payee_name,''), $2),
                      similarity(COALESCE(e.reference,''), $2)) AS sim
        FROM expenses e LEFT JOIN contacts c ON c.id = e.payee_contact_id AND c.company_id = $1
       WHERE e.company_id = $1 AND e.status <> 'void'
         AND (e.number ILIKE ('%' || $2 || '%') OR e.payee_name ILIKE ('%' || $2 || '%')
              OR e.reference ILIKE ('%' || $2 || '%')
              OR e.number % $2 OR e.payee_name % $2 OR e.reference % $2)`,
  },
  {
    group: 'vouchers',
    sql: `SELECT 'vouchers' AS grp, 'voucher' AS type, v.id::text AS id,
             v.voucher_no AS title, v.payee_name AS subtitle,
             v.amount::text AS amount, v.voucher_date::text AS date,
             '/cash-vouchers/' || v.id AS url,
             CASE WHEN lower(v.voucher_no) = lower($2) THEN 0
                  WHEN v.voucher_no ILIKE ($2 || '%') THEN 1 ELSE 2 END AS rank,
             GREATEST(similarity(v.voucher_no, $2), similarity(v.payee_name, $2),
                      similarity(v.purpose, $2)) AS sim
        FROM cash_vouchers v
       WHERE v.company_id = $1 AND v.status <> 'void'
         AND (v.voucher_no ILIKE ('%' || $2 || '%') OR v.payee_name ILIKE ('%' || $2 || '%')
              OR v.purpose ILIKE ('%' || $2 || '%')
              OR v.voucher_no % $2 OR v.payee_name % $2 OR v.purpose % $2)`,
  },
  {
    group: 'employees',
    payrollOnly: true,
    sql: `SELECT 'employees' AS grp, 'employee' AS type, em.id::text AS id,
             em.full_name AS title, em.employee_no AS subtitle,
             em.basic_salary::text AS amount, em.hire_date::text AS date,
             '/payroll/employees/' || em.id AS url,
             CASE WHEN lower(em.full_name) = lower($2) OR lower(em.employee_no) = lower($2) THEN 0
                  WHEN em.full_name ILIKE ($2 || '%') OR em.employee_no ILIKE ($2 || '%') THEN 1
                  ELSE 2 END AS rank,
             GREATEST(similarity(em.full_name, $2), similarity(em.employee_no, $2)) AS sim
        FROM employees em
       WHERE em.company_id = $1 AND em.is_active = TRUE
         AND (em.full_name ILIKE ('%' || $2 || '%') OR em.employee_no ILIKE ('%' || $2 || '%')
              OR em.full_name % $2 OR em.employee_no % $2)`,
  },
  {
    group: 'projects',
    sql: `SELECT 'projects' AS grp, 'project' AS type, p.id::text AS id,
             p.name AS title, p.code AS subtitle,
             p.budget_amount::text AS amount, p.start_date::text AS date,
             '/projects/' || p.id AS url,
             CASE WHEN lower(p.name) = lower($2) OR lower(p.code) = lower($2) THEN 0
                  WHEN p.name ILIKE ($2 || '%') OR p.code ILIKE ($2 || '%') THEN 1
                  ELSE 2 END AS rank,
             GREATEST(similarity(p.name, $2), similarity(p.code, $2)) AS sim
        FROM projects p
       WHERE p.company_id = $1
         AND (p.name ILIKE ('%' || $2 || '%') OR p.code ILIKE ('%' || $2 || '%')
              OR p.name % $2 OR p.code % $2)`,
  },
];

interface HitRow extends SearchResult {
  grp: string;
  rank: number;
  sim: number;
  rn: number;
}

const GROUP_ORDER = BRANCHES.map((b) => b.group);

export function buildSearchSql(canPayroll: boolean): string {
  const branches = BRANCHES.filter((b) => !b.payrollOnly || canPayroll);
  const union = branches
    .map(
      (b) => `(${b.sql}
       ORDER BY rank, sim DESC, title, id
       LIMIT 200)`,
    )
    .join('\nUNION ALL\n');
  return `WITH hits AS (
       ${union}
     ), ranked AS (
       SELECT h.*, row_number() OVER (
         PARTITION BY h.grp ORDER BY h.rank, h.sim DESC, h.title, h.id
       ) AS rn
       FROM hits h
     )
     SELECT grp, type, id, title, subtitle, amount, date, url, rank, sim, rn
       FROM ranked
      WHERE rn <= $3::int
      ORDER BY grp, rn`;
}

export async function globalSearch(
  companyId: string,
  filters: SearchFilters,
): Promise<{ query: string; groups: SearchGroup[] }> {
  const result = await query<HitRow>(
    buildSearchSql(filters.canPayroll),
    [companyId, filters.q, filters.limit],
  );
  const byGroup = new Map<string, SearchResult[]>();
  for (const row of result.rows) {
    const list = byGroup.get(row.grp) ?? [];
    list.push({
      type: row.type,
      id: row.id,
      title: row.title,
      subtitle: row.subtitle,
      amount: row.amount,
      date: row.date,
      url: row.url,
    });
    byGroup.set(row.grp, list);
  }
  const groups = GROUP_ORDER.filter(
    (g) => BRANCHES.some((b) => b.group === g && (!b.payrollOnly || filters.canPayroll)),
  ).map((g) => ({
    type: g,
    results: byGroup.get(g) ?? [],
  }));
  return { query: filters.q, groups };
}
