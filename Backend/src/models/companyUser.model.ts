import { query, type Queryable } from '../db.js';

export interface ActiveCompanyMembership {
  companyId: string;
  role: string;
}

export async function findActiveCompanyMembership(
  userId: string,
  companyId: string,
  executor?: Queryable,
): Promise<ActiveCompanyMembership | null> {
  const result = await query<ActiveCompanyMembership>(
    `SELECT company_id AS "companyId", role
       FROM company_users
      WHERE user_id = $1 AND company_id = $2 AND is_active = TRUE`,
    [userId, companyId],
    executor,
  );
  return result.rows[0] ?? null;
}
