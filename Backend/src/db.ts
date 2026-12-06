import pg, { type QueryConfig, type QueryResult, type QueryResultRow } from 'pg';
import { env } from './config/env.js';
import { logger } from './logger.js';
import { requestStorage } from './requestContext.js';

const { Pool, types } = pg;
types.setTypeParser(1700, (value) => value);

export const pool = new Pool({
  connectionString: env.nodeEnv === 'test' ? env.testDatabaseUrl : env.databaseUrl,
  max: env.pgPoolMax,
  // Keep pooled connections alive: reconnecting through the Supabase pooler
  // costs hundreds of ms, which dominates report/dashboard latency.
  idleTimeoutMillis: 0,
  // Server-side guards: kill runaway queries and idle-in-transaction sessions.
  options: `-c statement_timeout=${env.statementTimeoutMs} -c idle_in_transaction_session_timeout=${env.idleInTransactionTimeoutMs}${
    env.nodeEnv === 'test' ? ' -c default_transaction_read_only=off' : ''
  }`,
});

// Supabase pooler may ignore startup `options`; enforce per-session in test mode.
if (env.nodeEnv === 'test') {
  pool.on('connect', (client) => {
    client.query('SET default_transaction_read_only = off').catch(() => undefined);
  });
}

export type QueryValues = QueryConfig['values'];
export interface Queryable {
  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: QueryValues,
  ): Promise<QueryResult<Row>>;
}

export async function query<Row extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: QueryValues,
  executor: Queryable = pool,
): Promise<QueryResult<Row>> {
  const state = requestStorage.getStore();
  const startedAt = performance.now();
  if (state) state.queryCount += 1;

  try {
    return await executor.query<Row>(text, values);
  } finally {
    const durationMs = performance.now() - startedAt;
    if (state) state.dbMs += durationMs;
    logger.debug(
      {
        sql: text,
        durationMs: Number(durationMs.toFixed(2)),
        params: values?.map(() => '[REDACTED]') ?? [],
      },
      'database query completed',
    );
    if (durationMs > 200) {
      logger.warn(
        { sql: text, durationMs: Number(durationMs.toFixed(2)), params: '[REDACTED]' },
        'slow database query',
      );
    }
  }
}

export interface TransactionContext {
  requestId: string;
  userId?: string | null;
}

export async function withTx<T>(
  ctx: TransactionContext,
  fn: (client: Queryable) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await query('BEGIN', undefined, client);
    await query(
      "SELECT set_config('app.user_id', $1, true), set_config('app.request_id', $2, true)",
      [ctx.userId ?? '', ctx.requestId],
      client,
    );
    const result = await fn(client);
    await query('COMMIT', undefined, client);
    return result;
  } catch (error) {
    try {
      await query('ROLLBACK', undefined, client);
    } catch (rollbackError) {
      logger.error({ err: rollbackError, requestId: ctx.requestId }, 'transaction rollback failed');
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}
