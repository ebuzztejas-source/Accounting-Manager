import { AppError } from '../../errors.js';
import { query, withTx } from '../../db.js';
import { createCompanyCache } from '../../cache.js';
import type { RequestMetadata } from '../auth/auth.types.js';

export const taxRatesCache = createCompanyCache<unknown[]>({ ttl: 300_000 });

export interface TaxRateView {
  id: string;
  companyId: string;
  name: string;
  rate: string;
  isDefault: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const columns = `id, company_id AS "companyId", name, rate::text AS rate,
  is_default AS "isDefault", is_active AS "isActive",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

function requireUuid(id: string): void {
  if (!uuidPattern.test(id)) {
    throw new AppError('VALIDATION_ERROR', 'A valid tax rate id is required.', {
      layer: 'route/validation',
    });
  }
}

export async function listTaxRates(companyId: string): Promise<TaxRateView[]> {
  const cached = taxRatesCache.get(companyId, 'all') as TaxRateView[] | undefined;
  if (cached) return cached;
  const result = await query<TaxRateView>(
    `SELECT ${columns} FROM tax_rates WHERE company_id = $1 ORDER BY name, id`,
    [companyId],
  );
  taxRatesCache.set(companyId, 'all', result.rows);
  return result.rows;
}

function validateRateInput(input: Record<string, unknown>, partial: boolean) {
  const values: { name?: string; rate?: string; isDefault?: boolean; isActive?: boolean } = {};
  if (input.name !== undefined || !partial) {
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 100) {
      throw new AppError('VALIDATION_ERROR', 'name is required and must be a string.', {
        layer: 'route/validation',
      });
    }
    values.name = input.name.trim();
  }
  if (input.rate !== undefined || !partial) {
    const rate = Number(input.rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      throw new AppError('VALIDATION_ERROR', 'rate must be a number between 0 and 100.', {
        layer: 'route/validation',
      });
    }
    values.rate = String(rate);
  }
  if (input.isDefault !== undefined) {
    if (typeof input.isDefault !== 'boolean') {
      throw new AppError('VALIDATION_ERROR', 'isDefault must be a boolean.', {
        layer: 'route/validation',
      });
    }
    values.isDefault = input.isDefault;
  }
  if (input.isActive !== undefined) {
    if (typeof input.isActive !== 'boolean') {
      throw new AppError('VALIDATION_ERROR', 'isActive must be a boolean.', {
        layer: 'route/validation',
      });
    }
    values.isActive = input.isActive;
  }
  return values;
}

export async function createTaxRate(
  companyId: string,
  input: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<TaxRateView> {
  const values = validateRateInput(input, false);
  const result = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      if (values.isDefault) {
        await query(
          `UPDATE tax_rates SET is_default = FALSE, updated_at = now()
            WHERE company_id = $1 AND is_default = TRUE`,
          [companyId],
          client,
        );
      }
      const inserted = await query<TaxRateView>(
        `INSERT INTO tax_rates (company_id, name, rate, is_default, is_active)
         VALUES ($1, $2, $3, COALESCE($4, false), COALESCE($5, true))
         RETURNING ${columns}`,
        [companyId, values.name, values.rate, values.isDefault ?? null, values.isActive ?? null],
        client,
      );
      const row = inserted.rows[0];
      if (!row) {
        throw new AppError('INTERNAL', 'The tax rate could not be created.', {
          layer: 'repository/SQL',
        });
      }
      return row;
    },
  );
  taxRatesCache.bumpVersion(companyId);
  return result;
}

export async function patchTaxRate(
  companyId: string,
  taxRateId: string,
  changes: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<TaxRateView> {
  requireUuid(taxRateId);
  const values = validateRateInput(changes, true);
  const hasChanges = Object.values(values).some((v) => v !== undefined);
  if (!hasChanges) {
    throw new AppError('VALIDATION_ERROR', 'No supported tax rate fields were provided.', {
      layer: 'route/validation',
    });
  }
  const result = await withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const existing = await query<{ id: string }>(
        `SELECT id FROM tax_rates WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [taxRateId, companyId],
        client,
      );
      if (!existing.rows[0]) {
        throw new AppError('NOT_FOUND', 'The tax rate was not found.', { layer: 'repository/SQL' });
      }
      if (values.isDefault === true) {
        await query(
          `UPDATE tax_rates SET is_default = FALSE, updated_at = now()
            WHERE company_id = $1 AND is_default = TRUE AND id <> $2`,
          [companyId, taxRateId],
          client,
        );
      }
      const assignments: string[] = [];
      const params: unknown[] = [taxRateId, companyId];
      const columnFor: Record<string, string> = {
        name: 'name',
        rate: 'rate',
        isDefault: 'is_default',
        isActive: 'is_active',
      };
      for (const [key, column] of Object.entries(columnFor)) {
        const value = (values as Record<string, unknown>)[key];
        if (value === undefined) continue;
        params.push(value);
        assignments.push(`${column} = $${params.length}`);
      }
      const updated = await query<TaxRateView>(
        `UPDATE tax_rates SET ${assignments.join(', ')}, updated_at = now()
          WHERE id = $1 AND company_id = $2 RETURNING ${columns}`,
        params,
        client,
      );
      const row = updated.rows[0];
      if (!row) {
        throw new AppError('NOT_FOUND', 'The tax rate was not found.', { layer: 'repository/SQL' });
      }
      return row;
    },
  );
  taxRatesCache.bumpVersion(companyId);
  return result;
}
