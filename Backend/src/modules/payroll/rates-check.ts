import { query } from '../../db.js';
import { logger } from '../../logger.js';

const STALE_MONTHS = 18;

/** Warns at startup when the newest PAYE statutory rate is older than 18 months. */
export async function warnIfStatutoryRatesStale(): Promise<void> {
  try {
    const result = await query<{ latest: string | null }>(
      `SELECT MAX(effective_from)::text AS latest
         FROM statutory_rates WHERE code = 'PAYE'`,
    );
    const latest = result.rows[0]?.latest;
    if (!latest) {
      logger.warn('No PAYE statutory rates are configured; payroll calculations will fail.');
      return;
    }
    const ageMs = Date.now() - new Date(`${latest}T00:00:00Z`).getTime();
    const ageMonths = ageMs / (1000 * 60 * 60 * 24 * 30.44);
    if (ageMonths > STALE_MONTHS) {
      logger.warn(
        { latestEffectiveFrom: latest, ageMonths: Math.round(ageMonths) },
        'PAYE statutory rates are older than 18 months; verify with TRA and update statutory_rates.',
      );
    }
  } catch (error) {
    logger.warn({ err: error }, 'Could not check statutory rate freshness at startup.');
  }
}
