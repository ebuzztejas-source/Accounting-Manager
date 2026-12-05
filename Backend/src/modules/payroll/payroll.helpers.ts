import { AppError } from '../../errors.js';
import { query, type Queryable } from '../../db.js';

/** Resolves a bank_accounts.id or accounts.id (asset cash/bank) to its ledger account id. */
export async function getBankAccountRowForPayroll(
  executor: Queryable,
  companyId: string,
  bankAccountId: string,
): Promise<{ id: string; accountId: string }> {
  const bank = await query<{ id: string; accountId: string; isActive: boolean }>(
    `SELECT id, account_id AS "accountId", is_active AS "isActive"
       FROM bank_accounts WHERE id = $1 AND company_id = $2`,
    [bankAccountId, companyId],
    executor,
  );
  const row = bank.rows[0];
  if (row) {
    if (!row.isActive) {
      throw new AppError('VALIDATION_ERROR', 'The bank account is inactive.', {
        layer: 'service',
      });
    }
    return row;
  }
  const account = await query<{
    id: string;
    type: string;
    subtype: string | null;
    isActive: boolean;
  }>(
    `SELECT id, type, subtype, is_active AS "isActive" FROM accounts
      WHERE id = $1 AND company_id = $2`,
    [bankAccountId, companyId],
    executor,
  );
  const acc = account.rows[0];
  if (!acc) {
    throw new AppError('NOT_FOUND', 'The bank account was not found.', {
      layer: 'repository/SQL',
    });
  }
  if (acc.type !== 'asset' || !['cash', 'bank'].includes(acc.subtype ?? '') || !acc.isActive) {
    throw new AppError(
      'VALIDATION_ERROR',
      'bankAccountId must be an active cash or bank account.',
      { layer: 'service' },
    );
  }
  return { id: bankAccountId, accountId: acc.id };
}
