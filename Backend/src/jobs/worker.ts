import { query } from '../db.js';
import { getStorage } from '../lib/storage.js';
import { processExportJob } from '../modules/exports/exports.service.js';
import { sendApprovalReminders } from '../modules/notifications/notifications.service.js';
import { logger } from '../logger.js';

const POLL_INTERVAL_MS = 2_000;
const MAX_CONCURRENT_JOBS = 2;
const MAX_ATTEMPTS = 3; // initial try + 2 retries
const JOB_TTL_HOURS = 24;

interface ClaimedJob {
  id: string;
  companyId: string;
  payload: { exportType: string; format: string; params: Record<string, unknown> };
  attempts: number;
}

/** Claims one queued export job using SKIP LOCKED so workers never collide. */
export async function claimExportJob(): Promise<ClaimedJob | null> {
  const result = await query<{
    id: string;
    companyId: string;
    payload: ClaimedJob['payload'];
    attempts: number;
  }>(
    `UPDATE jobs
        SET status = 'running', started_at = now(), attempts = attempts + 1
      WHERE id = (
        SELECT id FROM jobs
         WHERE type = 'export' AND status = 'queued'
         ORDER BY created_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1
      )
      RETURNING id, company_id AS "companyId", payload, attempts`,
  );
  return result.rows[0] ?? null;
}

export async function processClaimedJob(job: ClaimedJob): Promise<void> {
  try {
    const { key } = await processExportJob(job.companyId, job.payload);
    await query(
      `UPDATE jobs SET status = 'done', result_key = $2, finished_at = now(), error = NULL
        WHERE id = $1`,
      [job.id, key],
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ err: error, jobId: job.id }, 'export job failed');
    if (job.attempts < MAX_ATTEMPTS) {
      await query(
        `UPDATE jobs SET status = 'queued', error = $2 WHERE id = $1`,
        [job.id, message.slice(0, 2000)],
      );
    } else {
      await query(
        `UPDATE jobs SET status = 'failed', error = $2, finished_at = now() WHERE id = $1`,
        [job.id, message.slice(0, 2000)],
      );
    }
  }
}

/** Deletes export jobs older than 24h together with their stored files. */
export async function cleanupOldJobs(): Promise<number> {
  const old = await query<{ id: string; resultKey: string | null }>(
    `DELETE FROM jobs
      WHERE type = 'export'
        AND created_at < now() - interval '${JOB_TTL_HOURS} hours'
      RETURNING id, result_key AS "resultKey"`,
  );
  const storage = getStorage();
  for (const job of old.rows) {
    if (job.resultKey) {
      try {
        await storage.delete(job.resultKey);
      } catch (error) {
        logger.warn({ err: error, key: job.resultKey }, 'failed to delete export file');
      }
    }
  }
  return old.rows.length;
}

let running = 0;
let timer: NodeJS.Timeout | null = null;
let cleanupCounter = 0;
let lastReminderSweep = 0;
const REMINDER_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

async function tick(): Promise<void> {
  try {
    while (running < MAX_CONCURRENT_JOBS) {
      const job = await claimExportJob();
      if (!job) break;
      running += 1;
      void processClaimedJob(job).finally(() => {
        running -= 1;
      });
    }
    cleanupCounter += 1;
    if (cleanupCounter >= 30) {
      cleanupCounter = 0;
      await cleanupOldJobs();
    }
    if (Date.now() - lastReminderSweep >= REMINDER_SWEEP_INTERVAL_MS) {
      lastReminderSweep = Date.now();
      const reminders = await sendApprovalReminders();
      if (reminders > 0) {
        logger.info({ reminders }, 'approval reminders sent');
      }
    }
  } catch (error) {
    logger.error({ err: error }, 'export worker tick failed');
  }
}

export function startExportWorker(): void {
  if (timer) return;
  timer = setInterval(() => void tick(), POLL_INTERVAL_MS);
  timer.unref();
  void tick();
}

export function stopExportWorker(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
