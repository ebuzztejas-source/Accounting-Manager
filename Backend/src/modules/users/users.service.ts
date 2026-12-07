import { randomBytes } from 'node:crypto';
import { AppError } from '../../errors.js';
import { decodeCursor, encodeCursor, parseLimit } from '../../pagination.js';
import { query, withTx } from '../../db.js';
import { hashPassword } from '../auth/password.js';
import { invalidateMembershipCache } from '../auth/auth.middleware.js';
import type { CompanyRole, PublicUser, RequestMetadata } from '../auth/auth.types.js';

const roles = new Set<CompanyRole>([
  'owner',
  'accountant',
  'data_entry',
  'hr_payroll',
  'viewer',
]);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isCompanyRole(value: unknown): value is CompanyRole {
  return typeof value === 'string' && roles.has(value as CompanyRole);
}

export interface CompanyUserView extends PublicUser {
  role: CompanyRole;
  isActive: boolean;
  createdAt: Date;
}

export async function listCompanyUsers(
  companyId: string,
  limitInput: unknown,
  cursorInput: unknown,
): Promise<{ users: CompanyUserView[]; nextCursor: string | null }> {
  const limit = parseLimit(limitInput);
  const cursorText = typeof cursorInput === 'string' ? cursorInput : undefined;
  const cursor = cursorText ? decodeCursor(cursorText) : undefined;
  if (
    cursor &&
    (!Number.isFinite(Date.parse(cursor.createdAt)) || !uuidPattern.test(cursor.id))
  ) {
    throw new AppError('VALIDATION_ERROR', 'The pagination cursor is invalid.', {
      layer: 'route/validation',
    });
  }

  const baseSql = `SELECT u.id, u.email, u.full_name AS "fullName",
                          cu.role, cu.is_active AS "isActive", cu.created_at AS "createdAt"
                     FROM company_users cu
                     JOIN users u ON u.id = cu.user_id
                    WHERE cu.company_id = $1`;
  const result = cursor
    ? await query<CompanyUserView>(
        `${baseSql}
          AND (cu.created_at, cu.id) < ($3::timestamptz, $4::uuid)
          ORDER BY cu.created_at DESC, cu.id DESC
          LIMIT $2`,
        [companyId, limit + 1, cursor.createdAt, cursor.id],
      )
    : await query<CompanyUserView>(
        `${baseSql}
          ORDER BY cu.created_at DESC, cu.id DESC
          LIMIT $2`,
        [companyId, limit + 1],
      );

  const hasMore = result.rows.length > limit;
  const users = result.rows.slice(0, limit);
  const last = users.at(-1);
  const nextCursor =
    hasMore && last
      ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
      : null;
  return { users, nextCursor };
}

export async function inviteCompanyUser(
  companyId: string,
  input: { email: string; fullName: string; role: CompanyRole; password?: string | undefined },
  metadata: RequestMetadata & { actorUserId: string },
): Promise<CompanyUserView & { temporaryPassword: string | null }> {
  const email = input.email.trim().toLowerCase();
  const fullName = input.fullName.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new AppError('VALIDATION_ERROR', 'A valid email address is required.', {
      layer: 'route/validation',
    });
  }
  if (!fullName) {
    throw new AppError('VALIDATION_ERROR', 'fullName is required.', { layer: 'route/validation' });
  }
  if (!roles.has(input.role)) {
    throw new AppError('VALIDATION_ERROR', 'A valid company role is required.', {
      layer: 'route/validation',
    });
  }

  const suppliedPassword = input.password?.trim();
  if (suppliedPassword !== undefined && suppliedPassword.length < 8) {
    throw new AppError('VALIDATION_ERROR', 'Password must be at least 8 characters.', {
      layer: 'route/validation',
    });
  }
  const temporaryPassword = suppliedPassword || randomBytes(18).toString('base64url');
  const passwordHash = await hashPassword(temporaryPassword);
  const result = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await query('SELECT pg_advisory_xact_lock(hashtext($1))', [companyId], client);
      const existing = await query<{
        id: string;
        email: string;
        fullName: string;
        isActive: boolean;
      }>(
        `SELECT id, email, full_name AS "fullName", is_active AS "isActive"
           FROM users
          WHERE email = $1
          FOR UPDATE`,
        [email],
        client,
      );
      let user:
        | (PublicUser & { isActive: boolean })
        | undefined = existing.rows[0];
      let issuedPassword: string | null = null;
      if (user && !user.isActive) {
        throw new AppError('CONFLICT', 'The existing user account is deactivated.', {
          layer: 'service',
        });
      }
      if (!user) {
        const inserted = await query<PublicUser & { isActive: boolean }>(
          `INSERT INTO users (email, password_hash, full_name)
           VALUES ($1, $2, $3)
           RETURNING id, email, full_name AS "fullName", is_active AS "isActive"`,
          [email, passwordHash, fullName],
          client,
        );
        user = inserted.rows[0];
        if (!user) {
          throw new AppError('INTERNAL', 'The invited user could not be created.', {
            layer: 'repository/SQL',
          });
        }
        issuedPassword = suppliedPassword ? null : temporaryPassword;
      }

      const membership = await query<Pick<CompanyUserView, 'role' | 'isActive' | 'createdAt'>>(
        `INSERT INTO company_users (company_id, user_id, role)
         VALUES ($1, $2, $3)
         RETURNING role, is_active AS "isActive", created_at AS "createdAt"`,
        [companyId, user.id, input.role],
        client,
      );
      const row = membership.rows[0];
      if (!row) {
        throw new AppError('INTERNAL', 'The company membership could not be created.', {
          layer: 'repository/SQL',
        });
      }
      return {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        ...row,
        temporaryPassword: issuedPassword,
      };
    },
  );
  invalidateMembershipCache(result.id, companyId);
  return result;
}

export async function updateCompanyUser(
  companyId: string,
  userId: string,
  changes: { role?: CompanyRole; isActive?: boolean },
  metadata: RequestMetadata & { actorUserId: string },
): Promise<Pick<CompanyUserView, 'id' | 'role' | 'isActive'>> {
  if (!uuidPattern.test(userId)) {
    throw new AppError('VALIDATION_ERROR', 'A valid user id is required.', {
      layer: 'route/validation',
    });
  }
  if (changes.role === undefined && changes.isActive === undefined) {
    throw new AppError('VALIDATION_ERROR', 'Provide a role or isActive change.', {
      layer: 'route/validation',
    });
  }
  if (changes.role !== undefined && !roles.has(changes.role)) {
    throw new AppError('VALIDATION_ERROR', 'A valid company role is required.', {
      layer: 'route/validation',
    });
  }

  const result = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      await query('SELECT pg_advisory_xact_lock(hashtext($1))', [companyId], client);
      const existing = await query<{ role: CompanyRole; isActive: boolean }>(
        `SELECT role, is_active AS "isActive"
           FROM company_users
          WHERE company_id = $1 AND user_id = $2
          FOR UPDATE`,
        [companyId, userId],
        client,
      );
      const membership = existing.rows[0];
      if (!membership) {
        throw new AppError('NOT_FOUND', 'The company user was not found.', {
          layer: 'repository/SQL',
        });
      }

      const removingOwner =
        membership.role === 'owner' &&
        membership.isActive &&
        (changes.role !== undefined && changes.role !== 'owner' ||
          changes.isActive === false);
      if (removingOwner) {
        const count = await query<{ ownerCount: number }>(
          `SELECT count(*)::int AS "ownerCount"
             FROM company_users
            WHERE company_id = $1 AND role = 'owner' AND is_active = TRUE`,
          [companyId],
          client,
        );
        if ((count.rows[0]?.ownerCount ?? 0) <= 1) {
          throw new AppError('CONFLICT', 'A company must retain at least one active owner.', {
            layer: 'service',
          });
        }
      }

      const updated = await query<Pick<CompanyUserView, 'id' | 'role' | 'isActive'>>(
        `UPDATE company_users
            SET role = COALESCE($3, role),
                is_active = COALESCE($4, is_active),
                updated_at = now()
          WHERE company_id = $1 AND user_id = $2
          RETURNING user_id AS id, role, is_active AS "isActive"`,
        [companyId, userId, changes.role ?? null, changes.isActive ?? null],
        client,
      );
      const result = updated.rows[0];
      if (!result) {
        throw new AppError('NOT_FOUND', 'The company user was not found.', {
          layer: 'repository/SQL',
        });
      }
      return result;
    },
  );
  invalidateMembershipCache(userId, companyId);
  return result;
}
