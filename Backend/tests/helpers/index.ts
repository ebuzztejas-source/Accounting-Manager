import { randomUUID } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import { pool, query, withTx } from '../../src/db.js';
import { AppError } from '../../src/errors.js';
import { createApp } from '../../src/app.js';
import { authMiddleware, requireRole, signTestToken, type CompanyRole } from '../../src/auth.js';
import { runIdempotent } from '../../src/idempotency.js';
import type { Queryable } from '../../src/db.js';

export interface TestCompany {
  userId: string;
  companyId: string;
  role: CompanyRole;
}

export async function createTestCompany(role: CompanyRole = 'owner'): Promise<TestCompany> {
  const client = await pool.connect();
  const userId = randomUUID();
  const email = `test-${randomUUID()}@example.test`;
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO users (id, email, password_hash, full_name)
       VALUES ($1, $2, $3, $4)`,
      [userId, email, 'test-hash-not-used-for-auth', 'Foundation Test User'],
    );
    const companyResult = await client.query<{ id: string }>(
      'INSERT INTO companies (name) VALUES ($1) RETURNING id',
      [`Foundation Test ${randomUUID()}`],
    );
    const companyId = companyResult.rows[0]?.id;
    if (!companyId) throw new Error('Test company insert returned no id.');
    await client.query(
      `INSERT INTO company_users (company_id, user_id, role)
       VALUES ($1, $2, $3)`,
      [companyId, userId, role],
    );
    await client.query('COMMIT');
    return { userId, companyId, role };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function createTestContact(companyId: string): Promise<string> {
  const result = await query<{ id: string }>(
    `INSERT INTO contacts (company_id, type, name)
     VALUES ($1, 'client', $2)
     RETURNING id`,
    [companyId, `Foundation Contact ${randomUUID()}`],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error('Test contact insert returned no id.');
  return id;
}

export async function loginAs(role: CompanyRole, userId: string): Promise<string> {
  return signTestToken(userId, role);
}

export function authHeaders(token: string, companyId: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'X-Company-Id': companyId,
  };
}

export function createTestApp(executor: Queryable = pool) {
  const router: Router = express.Router();

  router.get('/probe/owner', authMiddleware(executor), requireRole('owner'), (req, res) => {
    res.json({ data: { userId: req.auth?.userId }, meta: {} });
  });

  router.get('/probe/contacts/:id', authMiddleware(executor), async (req, res, next) => {
    try {
      const companyId = req.auth?.companyId;
      if (!companyId) {
        throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
      }
      const result = await query<{ id: string }>(
        'SELECT id FROM contacts WHERE id = $1 AND company_id = $2',
        [req.params.id, companyId],
        executor,
      );
      if (!result.rows[0]) {
        throw new AppError('NOT_FOUND', 'The requested record was not found.', {
          layer: 'repository/SQL',
        });
      }
      res.json({ data: result.rows[0], meta: {} });
    } catch (error) {
      next(error);
    }
  });

  router.post('/probe/idempotency', authMiddleware(executor), async (req, res, next) => {
    try {
      const companyId = req.auth?.companyId;
      const userId = req.auth?.userId;
      const key = req.header('Idempotency-Key');
      if (!companyId || !userId) {
        throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
      }
      if (!key) {
        throw new AppError('VALIDATION_ERROR', 'Idempotency-Key is required.', {
          layer: 'route/validation',
        });
      }
      const idempotentResponse = await withTx(
        { userId, requestId: randomUUID() },
        (client) => runIdempotent(client, companyId, key, req.body, async () => ({
          operationId: randomUUID(),
        })),
      );
      res.json({ data: idempotentResponse, meta: {} });
    } catch (error) {
      next(error);
    }
  });

  router.post('/probe/validate', (req: Request, _res: Response, next) => {
    if (typeof req.body?.amount !== 'string') {
      next(
        new AppError('VALIDATION_ERROR', 'amount must be a decimal string.', {
          layer: 'route/validation',
        }),
      );
      return;
    }
    next();
  }, (_req, res) => {
    res.json({ data: { accepted: true }, meta: {} });
  });

  router.get('/probe/error', (_req, _res, next) => {
    next(
      new AppError('VALIDATION_ERROR', 'Invalid test request.', {
        httpStatus: 422,
        details: { field: 'name' },
        layer: 'route/validation',
      }),
    );
  });

  router.get('/probe/pg-error/:code', (req, _res, next) => {
    const error = new Error('test database error') as Error & {
      code: string;
      constraint: string;
    };
    error.code = req.params.code;
    error.constraint = 'test_constraint';
    next(error);
  });

  return createApp({
    apiRouter: router,
    executor,
    storageProbe: async () => undefined,
  });
}

