import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../errors.js';
import { query, withTx } from '../../db.js';
import { env } from '../../config/env.js';
import type { PublicUser, RequestMetadata, UserCompany } from './auth.types.js';
import {
  findLoginUser,
  findRefreshToken,
  findUserById,
  insertAuthAudit,
  listUserCompanies,
} from './auth.repository.js';
import { hashPassword, validatePassword, verifyPassword } from './password.js';
import { createAccessToken } from './token.js';

const invalidCredentialsMessage = 'Invalid email or password.';
const refreshTokenRequiredMessage = 'The refresh token is invalid or expired.';
const refreshLifetimeDays = 7;

export interface LoginInput {
  email: string;
  password: string;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
  companies: UserCompany[];
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function bootstrapTokenMatches(candidate: string, expected: string): boolean {
  const candidateBuffer = Buffer.from(candidate);
  const expectedBuffer = Buffer.from(expected);
  return (
    candidateBuffer.length === expectedBuffer.length &&
    timingSafeEqual(candidateBuffer, expectedBuffer)
  );
}

async function recordLoginFailure(
  userId: string | null,
  metadata: RequestMetadata,
  incrementFailures: boolean,
): Promise<void> {
  await withTx({ requestId: metadata.requestId, userId }, async (client) => {
    if (userId && incrementFailures) {
      await query(
        `UPDATE users
            SET failed_logins = failed_logins + 1,
                locked_until = CASE
                  WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes'
                  ELSE locked_until
                END,
                updated_at = now()
          WHERE id = $1`,
        [userId],
        client,
      );
    }
    await insertAuthAudit(client, 'login_failed', userId, metadata);
  });
}

export async function bootstrapOwner(
  input: { email: string; password: string; fullName: string },
  suppliedToken: string | undefined,
  metadata: RequestMetadata,
): Promise<PublicUser> {
  const configuredToken = env.bootstrapToken;
  if (!configuredToken) {
    throw new AppError('INTERNAL', 'BOOTSTRAP_TOKEN is not configured.', {
      layer: 'infrastructure',
    });
  }
  if (!suppliedToken || !bootstrapTokenMatches(suppliedToken, configuredToken)) {
    throw new AppError('FORBIDDEN', 'Bootstrap is not authorized.', { layer: 'auth' });
  }

  validatePassword(input.password);
  const passwordHash = await hashPassword(input.password);
  return withTx({ requestId: metadata.requestId }, async (client) => {
    await query("SELECT pg_advisory_xact_lock(hashtext('bootstrap-first-owner'))", undefined, client);
    const existing = await query<{ id: string }>('SELECT id FROM users LIMIT 1', undefined, client);
    if (existing.rows.length > 0) {
      throw new AppError('FORBIDDEN', 'Bootstrap is only available before the first user exists.', {
        layer: 'auth',
      });
    }
    const inserted = await query<PublicUser>(
      `INSERT INTO users (email, password_hash, full_name, is_super_admin)
       VALUES ($1, $2, $3, TRUE)
       RETURNING id, email, full_name AS "fullName"`,
      [normalizeEmail(input.email), passwordHash, input.fullName.trim()],
      client,
    );
    const user = inserted.rows[0];
    if (!user) {
      throw new AppError('INTERNAL', 'The bootstrap user could not be created.', {
        layer: 'repository/SQL',
      });
    }
    return user;
  });
}

export async function login(input: LoginInput, metadata: RequestMetadata): Promise<AuthResponse> {
  const user = await findLoginUser(normalizeEmail(input.email));
  if (!user) {
    await recordLoginFailure(null, metadata, false);
    throw new AppError('UNAUTHENTICATED', invalidCredentialsMessage, { layer: 'auth' });
  }

  if (!user.isActive) {
    await recordLoginFailure(user.id, metadata, false);
    throw new AppError('UNAUTHENTICATED', invalidCredentialsMessage, { layer: 'auth' });
  }

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    await recordLoginFailure(user.id, metadata, false);
    throw new AppError('UNAUTHENTICATED', invalidCredentialsMessage, { layer: 'auth' });
  }

  if (!(await verifyPassword(user.passwordHash, input.password))) {
    await recordLoginFailure(user.id, metadata, true);
    throw new AppError('UNAUTHENTICATED', invalidCredentialsMessage, { layer: 'auth' });
  }

  const accessToken = await createAccessToken(user.id, user.email);
  const refreshToken = randomBytes(64).toString('base64url');
  await withTx({ requestId: metadata.requestId, userId: user.id }, async (client) => {
    const updated = await query(
      `UPDATE users
          SET failed_logins = 0, locked_until = NULL, last_login_at = now(), updated_at = now()
        WHERE id = $1 AND is_active = TRUE`,
      [user.id],
      client,
    );
    if (updated.rowCount !== 1) {
      throw new AppError('UNAUTHENTICATED', invalidCredentialsMessage, { layer: 'auth' });
    }
    await query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip)
       VALUES ($1, $2, now() + ($3 * interval '1 day'), $4, $5)`,
      [user.id, hashRefreshToken(refreshToken), refreshLifetimeDays, metadata.userAgent, metadata.ip],
      client,
    );
    await insertAuthAudit(client, 'login', user.id, metadata);
  });

  return {
    accessToken,
    refreshToken,
    user: { id: user.id, email: user.email, fullName: user.fullName },
    companies: await listUserCompanies(user.id),
  };
}

type RefreshResult =
  | { kind: 'success'; user: PublicUser; accessToken: string }
  | { kind: 'invalid' | 'expired' | 'reused' };

export async function refresh(
  token: string,
  metadata: RequestMetadata,
): Promise<AuthResponse> {
  if (!token) {
    throw new AppError('UNAUTHENTICATED', refreshTokenRequiredMessage, { layer: 'auth' });
  }
  const replacementToken = randomBytes(64).toString('base64url');
  const replacementHash = hashRefreshToken(replacementToken);
  const result = await withTx({ requestId: metadata.requestId }, async (client): Promise<RefreshResult> => {
    const existing = await findRefreshToken(hashRefreshToken(token), client);
    if (!existing) return { kind: 'invalid' };
    if (existing.revokedAt) {
      await query(
        `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now())
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [existing.userId],
        client,
      );
      return { kind: 'reused' };
    }
    if (existing.expiresAt.getTime() <= Date.now()) {
      await query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
        [existing.id],
        client,
      );
      return { kind: 'expired' };
    }

    const user = await findUserById(existing.userId, client);
    if (!user || !user.isActive) {
      await query(
        `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now())
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [existing.userId],
        client,
      );
      return { kind: 'invalid' };
    }

    const accessToken = await createAccessToken(user.id, user.email);
    await query(
      `UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
      [existing.id],
      client,
    );
    await query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip)
       VALUES ($1, $2, now() + ($3 * interval '1 day'), $4, $5)`,
      [
        user.id,
        replacementHash,
        refreshLifetimeDays,
        metadata.userAgent,
        metadata.ip,
      ],
      client,
    );
    return {
      kind: 'success',
      user: { id: user.id, email: user.email, fullName: user.fullName },
      accessToken,
    };
  });

  if (result.kind !== 'success') {
    throw new AppError('UNAUTHENTICATED', refreshTokenRequiredMessage, { layer: 'auth' });
  }
  return {
    accessToken: result.accessToken,
    user: result.user,
    refreshToken: replacementToken,
    companies: await listUserCompanies(result.user.id),
  };
}

export async function logout(token: string, metadata: RequestMetadata): Promise<void> {
  if (!token) {
    throw new AppError('VALIDATION_ERROR', 'refreshToken is required.', {
      layer: 'route/validation',
    });
  }
  await withTx({ requestId: metadata.requestId }, async (client) => {
    await query(
      `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now())
        WHERE token_hash = $1 AND revoked_at IS NULL`,
      [hashRefreshToken(token)],
      client,
    );
  });
}

export async function getCurrentUser(userId: string): Promise<{
  user: PublicUser;
  companies: UserCompany[];
}> {
  const user = await findUserById(userId);
  if (!user || !user.isActive) {
    throw new AppError('UNAUTHENTICATED', 'The access token is invalid or expired.', {
      layer: 'auth',
    });
  }
  return {
    user: { id: user.id, email: user.email, fullName: user.fullName },
    companies: await listUserCompanies(user.id),
  };
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  metadata: RequestMetadata,
): Promise<void> {
  validatePassword(newPassword);
  const user = await findUserById(userId);
  if (!user || !user.isActive || !(await verifyPassword(user.passwordHash, currentPassword))) {
    throw new AppError('VALIDATION_ERROR', 'Current password is incorrect.', {
      layer: 'route/validation',
    });
  }
  const passwordHash = await hashPassword(newPassword);
  await withTx({ requestId: metadata.requestId, userId }, async (client) => {
    await query(
      `UPDATE users
          SET password_hash = $2, failed_logins = 0, locked_until = NULL, updated_at = now()
        WHERE id = $1 AND is_active = TRUE`,
      [userId, passwordHash],
      client,
    );
    await query(
      `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now())
        WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
      client,
    );
    await insertAuthAudit(client, 'password_change', userId, metadata);
  });
}

export { hashRefreshToken, validatePassword };
