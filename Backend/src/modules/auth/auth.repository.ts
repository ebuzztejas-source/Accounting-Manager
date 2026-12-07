import { pool, query, type Queryable } from '../../db.js';
import type { PublicUser, UserCompany } from './auth.types.js';

export interface LoginUserRow extends PublicUser {
  passwordHash: string;
  isActive: boolean;
  failedLogins: number;
  lockedUntil: Date | null;
}

export interface RefreshTokenRow {
  id: string;
  userId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export async function findLoginUser(email: string): Promise<LoginUserRow | null> {
  const result = await query<LoginUserRow>(
    `SELECT id, email, full_name AS "fullName", password_hash AS "passwordHash",
            is_active AS "isActive", failed_logins AS "failedLogins", locked_until AS "lockedUntil"
       FROM users
      WHERE email = $1`,
    [email],
  );
  return result.rows[0] ?? null;
}

export async function findUserById(
  userId: string,
  executor: Queryable = pool,
): Promise<(PublicUser & { passwordHash: string; isActive: boolean }) | null> {
  const result = await query<PublicUser & { passwordHash: string; isActive: boolean }>(
    `SELECT id, email, full_name AS "fullName", password_hash AS "passwordHash",
            is_active AS "isActive"
       FROM users
      WHERE id = $1`,
    [userId],
    executor,
  );
  return result.rows[0] ?? null;
}

export async function listUserCompanies(userId: string): Promise<UserCompany[]> {
  const result = await query<UserCompany>(
    `SELECT c.id, c.name, cu.role
       FROM company_users cu
       JOIN companies c ON c.id = cu.company_id
      WHERE cu.user_id = $1 AND cu.is_active = TRUE AND c.is_active = TRUE
      ORDER BY c.name, c.id`,
    [userId],
  );
  return result.rows;
}

export async function findRefreshToken(
  tokenHash: string,
  executor: Queryable,
): Promise<RefreshTokenRow | null> {
  const result = await query<RefreshTokenRow>(
    `SELECT id, user_id AS "userId", expires_at AS "expiresAt", revoked_at AS "revokedAt"
       FROM refresh_tokens
      WHERE token_hash = $1
      FOR UPDATE`,
    [tokenHash],
    executor,
  );
  return result.rows[0] ?? null;
}
