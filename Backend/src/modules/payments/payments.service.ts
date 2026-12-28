import Decimal from 'decimal.js';
import { AppError } from '../../errors.js';
import { query, withTx, type Queryable } from '../../db.js';
import { runIdempotent } from '../../idempotency.js';
import { postJournal, reverseJournal } from '../../lib/posting.js';
import type { RequestMetadata } from '../auth/auth.types.js';
import {
  money,
  nextDocNumber,
  optionalText,
  optionalUuid,
  parseDate,
  requireUuid,
  round2,
} from '../sales/common.js';

export interface PaymentAllocationView {
  id: string;
  invoiceId: string | null;
  billId: string | null;
  invoiceNumber?: string | null;
  billNumber?: string | null;
  amount: string;
}

export interface PaymentView {
  id: string;
  companyId: string;
  number: string;
  direction: string;
  contactId: string;
  contactName?: string | null;
  accountId: string;
  accountName?: string | null;
  accountCode?: string | null;
  paymentDate: string;
  amount: string;
  method: string;
  reference: string | null;
  notes: string | null;
  status: string;
  journalEntryId: string | null;
  voidReason: string | null;
  allocations?: PaymentAllocationView[];
  createdAt: unknown;
}

const paymentColumns = `p.id, p.company_id AS "companyId", p.number, p.direction,
  p.contact_id AS "contactId", c.name AS "contactName",
  p.account_id AS "accountId", a.name AS "accountName", a.code AS "accountCode",
  p.payment_date::text AS "paymentDate", p.amount::text AS amount, p.method,
  p.reference, p.notes, p.status, p.journal_entry_id AS "journalEntryId",
  p.void_reason AS "voidReason", p.created_at AS "createdAt"`;

const methods = new Set(['cash', 'bank', 'mobile_money', 'cheque']);

function parseYearParam(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const y = Number(value);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) {
    throw new AppError('VALIDATION_ERROR', 'year must be a valid year.', {
      layer: 'route/validation',
    });
  }
  return y;
}

export async function listPayments(
  companyId: string,
  direction: unknown,
  yearInput?: unknown,
): Promise<PaymentView[]> {
  const dir = direction === undefined || direction === '' ? 'received' : direction;
  if (dir !== 'received' && dir !== 'paid') {
    throw new AppError('VALIDATION_ERROR', 'direction must be received or paid.', {
      layer: 'route/validation',
    });
  }
  const year = parseYearParam(yearInput);
  const payments = await query<PaymentView>(
    `SELECT ${paymentColumns}
       FROM payments p
       JOIN contacts c ON c.id = p.contact_id
       JOIN accounts a ON a.id = p.account_id
      WHERE p.company_id = $1 AND p.direction = $2
        ${year ? 'AND EXTRACT(YEAR FROM p.payment_date) = $3' : ''}
      ORDER BY p.payment_date DESC, p.created_at DESC, p.id DESC
      LIMIT 500`,
    year ? [companyId, dir, year] : [companyId, dir],
  );
  if (payments.rows.length === 0) return payments.rows;
  const allocations = await query<{
    paymentId: string;
    id: string;
    invoiceId: string | null;
    billId: string | null;
    invoiceNumber: string | null;
    billNumber: string | null;
    amount: string;
  }>(
    `SELECT pa.payment_id AS "paymentId", pa.id, pa.invoice_id AS "invoiceId",
            pa.bill_id AS "billId", i.number AS "invoiceNumber",
            bl.number AS "billNumber",
            pa.amount::text AS amount
       FROM payment_allocations pa
       LEFT JOIN invoices i ON i.id = pa.invoice_id
       LEFT JOIN bills bl ON bl.id = pa.bill_id
      WHERE pa.company_id = $1 AND pa.payment_id = ANY($2::uuid[])`,
    [companyId, payments.rows.map((p) => p.id)],
  );
  const byPayment = new Map<string, PaymentAllocationView[]>();
  for (const row of allocations.rows) {
    const list = byPayment.get(row.paymentId) ?? [];
    list.push({
      id: row.id,
      invoiceId: row.invoiceId,
      billId: row.billId,
      invoiceNumber: row.invoiceNumber,
      billNumber: row.billNumber,
      amount: row.amount,
    });
    byPayment.set(row.paymentId, list);
  }
  return payments.rows.map((payment) => ({
    ...payment,
    allocations: byPayment.get(payment.id) ?? [],
  }));
}

interface AllocationInput {
  invoiceId: string | null;
  billId: string | null;
  amount: Decimal;
}

interface PaymentInput {
  direction: 'received' | 'paid';
  contactId: string;
  accountId: string;
  date: string;
  amount: Decimal;
  method: string;
  reference: string | null;
  notes: string | null;
  allocations: AllocationInput[];
}

function parsePaymentBody(body: Record<string, unknown>): PaymentInput {
  const direction = body.direction === undefined || body.direction === '' ? 'received' : body.direction;
  if (direction !== 'received' && direction !== 'paid') {
    throw new AppError('VALIDATION_ERROR', 'direction must be received or paid.', {
      layer: 'route/validation',
    });
  }
  const contactId = requireUuid(body.contactId ?? body.contact_id, 'contactId');
  const accountId = requireUuid(body.accountId ?? body.account_id, 'accountId');
  const date = parseDate(body.date ?? body.paymentDate ?? body.payment_date, 'date', true);
  const amount = money(body.amount, 'amount');
  if (!amount.greaterThan(0)) {
    throw new AppError('VALIDATION_ERROR', 'amount must be greater than zero.', {
      layer: 'route/validation',
    });
  }
  const method = typeof body.method === 'string' ? body.method : 'bank';
  if (!methods.has(method)) {
    throw new AppError('VALIDATION_ERROR', 'method must be cash, bank, mobile_money or cheque.', {
      layer: 'route/validation',
    });
  }
  if (!Array.isArray(body.allocations) || body.allocations.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'At least one allocation is required.', {
      layer: 'route/validation',
    });
  }
  const allocations = body.allocations.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new AppError('VALIDATION_ERROR', `allocations[${index}] must be an object.`, {
        layer: 'route/validation',
      });
    }
    const alloc = raw as Record<string, unknown>;
    const invoiceId = optionalUuid(alloc.invoiceId ?? alloc.invoice_id, `allocations[${index}].invoiceId`);
    const billId = optionalUuid(alloc.billId ?? alloc.bill_id, `allocations[${index}].billId`);
    if ((invoiceId === null) === (billId === null)) {
      throw new AppError(
        'VALIDATION_ERROR',
        `allocations[${index}] must reference exactly one of invoiceId or billId.`,
        { layer: 'route/validation' },
      );
    }
    if (direction === 'received' && billId !== null) {
      throw new AppError('VALIDATION_ERROR', 'Received payments can only allocate to invoices.', {
        layer: 'route/validation',
      });
    }
    if (direction === 'paid' && invoiceId !== null) {
      throw new AppError('VALIDATION_ERROR', 'Paid payments can only allocate to bills.', {
        layer: 'route/validation',
      });
    }
    const allocAmount = money(alloc.amount, `allocations[${index}].amount`);
    if (!allocAmount.greaterThan(0)) {
      throw new AppError('VALIDATION_ERROR', `allocations[${index}].amount must be greater than zero.`, {
        layer: 'route/validation',
      });
    }
    return { invoiceId, billId, amount: allocAmount };
  });
  const sum = allocations.reduce((acc, a) => acc.plus(a.amount), new Decimal(0));
  if (!sum.equals(amount)) {
    throw new AppError('VALIDATION_ERROR', 'Allocations must add up to the payment amount.', {
      details: { allocated: sum.toFixed(2), amount: amount.toFixed(2) },
      layer: 'route/validation',
    });
  }
  return {
    direction,
    contactId,
    accountId,
    date,
    amount,
    method,
    reference: optionalText(body.reference, 'reference', 200),
    notes: optionalText(body.notes, 'notes', 4000),
    allocations,
  };
}

async function validatePaymentRefs(
  executor: Queryable,
  companyId: string,
  input: PaymentInput,
): Promise<void> {
  const contact = await query<{ id: string }>(
    `SELECT id FROM contacts WHERE id = $1 AND company_id = $2`,
    [input.contactId, companyId],
    executor,
  );
  if (!contact.rows[0]) {
    throw new AppError('NOT_FOUND', 'The contact was not found.', { layer: 'repository/SQL' });
  }
  const account = await query<{ id: string; type: string; subtype: string | null; isActive: boolean }>(
    `SELECT id, type, subtype, is_active AS "isActive" FROM accounts
      WHERE id = $1 AND company_id = $2`,
    [input.accountId, companyId],
    executor,
  );
  const acc = account.rows[0];
  if (!acc) {
    throw new AppError('NOT_FOUND', 'The account was not found.', { layer: 'repository/SQL' });
  }
  if (acc.type !== 'asset' || !['cash', 'bank'].includes(acc.subtype ?? '') || !acc.isActive) {
    throw new AppError('VALIDATION_ERROR', 'Payments must use an active cash or bank account.', {
      layer: 'service',
    });
  }
}

export async function createPayment(
  companyId: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
  idempotencyKey?: string,
): Promise<{ paymentId: string; number: string }> {
  const input = parsePaymentBody(body);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const execute = async () => {
        await validatePaymentRefs(client, companyId, input);
        const number = await nextDocNumber(client, companyId, 'payment', 'PAY', input.date);
        const inserted = await query<{ id: string }>(
          `INSERT INTO payments
             (company_id, number, direction, contact_id, account_id, payment_date,
              amount, method, reference, notes, status, created_by)
           VALUES ($1,$2,$11,$3,$4,$5::date,$6,$7,$8,$9,'posted',$10)
           RETURNING id`,
          [
            companyId,
            number,
            input.contactId,
            input.accountId,
            input.date,
            round2(input.amount),
            input.method,
            input.reference,
            input.notes,
            metadata.actorUserId,
            input.direction,
          ],
          client,
        );
        const paymentId = inserted.rows[0]?.id;
        if (!paymentId) {
          throw new AppError('INTERNAL', 'The payment could not be created.', {
            layer: 'repository/SQL',
          });
        }
        const isReceived = input.direction === 'received';
        const docTable = isReceived ? 'invoices' : 'bills';
        const docIds = [
          ...new Set(
            input.allocations.map((a) => (isReceived ? a.invoiceId : a.billId) as string),
          ),
        ];
        const locked = await query<{
          id: string;
          status: string;
          total: string;
          amountPaid: string;
        }>(
          `SELECT id, status, total::text AS total, amount_paid::text AS "amountPaid"
             FROM ${docTable}
            WHERE company_id = $1 AND id = ANY($2::uuid[])
            ORDER BY id FOR UPDATE`,
          [companyId, docIds],
          client,
        );
        const byId = new Map(locked.rows.map((row) => [row.id, row]));
        for (const alloc of input.allocations) {
          const docId = (isReceived ? alloc.invoiceId : alloc.billId) as string;
          const invoice = byId.get(docId);
          if (!invoice) {
            throw new AppError('NOT_FOUND', `A document in the allocations was not found.`, {
              layer: 'repository/SQL',
            });
          }
          if (!['posted', 'partially_paid'].includes(invoice.status)) {
            throw new AppError('CONFLICT', 'Payments can only allocate to posted documents.', {
              details: { documentId: invoice.id, status: invoice.status },
              layer: 'service',
            });
          }
          const balance = new Decimal(invoice.total).minus(invoice.amountPaid);
          if (alloc.amount.greaterThan(balance)) {
            throw new AppError('CONFLICT', 'The allocation exceeds the document balance.', {
              details: {
                documentId: invoice.id,
                balance: balance.toFixed(2),
                amount: alloc.amount.toFixed(2),
              },
              layer: 'service',
            });
          }
        }
        for (const alloc of input.allocations) {
          await query(
            `INSERT INTO payment_allocations
               (company_id, payment_id, invoice_id, bill_id, amount)
             VALUES ($1, $2, $3, $4, $5)`,
            [
              companyId,
              paymentId,
              isReceived ? (alloc.invoiceId as string) : null,
              isReceived ? null : (alloc.billId as string),
              round2(alloc.amount),
            ],
            client,
          );
        }
        const totalsByDoc = new Map<string, Decimal>();
        for (const alloc of input.allocations) {
          const docId = (isReceived ? alloc.invoiceId : alloc.billId) as string;
          totalsByDoc.set(docId, (totalsByDoc.get(docId) ?? new Decimal(0)).plus(alloc.amount));
        }
        for (const [docId, paid] of totalsByDoc) {
          const doc = byId.get(docId)!;
          const newPaid = new Decimal(doc.amountPaid).plus(paid);
          const newTotal = new Decimal(doc.total);
          const status = newPaid.greaterThanOrEqualTo(newTotal) ? 'paid' : 'partially_paid';
          await query(
            `UPDATE ${docTable} SET amount_paid = $3, status = $4, updated_at = now()
              WHERE id = $1 AND company_id = $2`,
            [docId, companyId, round2(newPaid), status],
            client,
          );
        }
        const amount = round2(input.amount);
        const posted = await postJournal(client, {
          companyId,
          date: input.date,
          memo: `Payment ${number}`,
          sourceType: 'payment',
          sourceId: paymentId,
          userId: metadata.actorUserId,
          lines: isReceived
            ? [
                {
                  account: input.accountId,
                  debit: amount,
                  contactId: input.contactId,
                  description: 'Payment received',
                },
                {
                  systemKey: 'AR',
                  credit: amount,
                  contactId: input.contactId,
                  description: 'Receipt against receivable',
                },
              ]
            : [
                {
                  systemKey: 'AP',
                  debit: amount,
                  contactId: input.contactId,
                  description: 'Supplier payment',
                },
                {
                  account: input.accountId,
                  credit: amount,
                  contactId: input.contactId,
                  description: 'Payment made',
                },
              ],
        });
        await query(
          `UPDATE payments SET journal_entry_id = $2 WHERE id = $1`,
          [paymentId, posted.entryId],
          client,
        );
        return { paymentId, number };
      };
      if (idempotencyKey) {
        return runIdempotent(client, companyId, idempotencyKey, body, execute);
      }
      return execute();
    },
  );
}

export async function voidPayment(
  companyId: string,
  id: string,
  body: Record<string, unknown>,
  metadata: RequestMetadata & { actorUserId: string },
): Promise<PaymentView> {
  requireUuid(id, 'id');
  const reason = optionalText(body.reason, 'reason', 500);
  if (!reason) {
    throw new AppError('VALIDATION_ERROR', 'A cancellation reason is required.', {
      layer: 'route/validation',
    });
  }
  const reversalDate =
    body.date === undefined || body.date === null || body.date === ''
      ? new Date().toISOString().slice(0, 10)
      : parseDate(body.date, 'date', true);
  return withTx(
    { requestId: metadata.requestId, userId: metadata.actorUserId },
    async (client) => {
      const locked = await query<{
        id: string;
        status: string;
        journalEntryId: string | null;
      }>(
        `SELECT id, status, journal_entry_id AS "journalEntryId"
           FROM payments WHERE id = $1 AND company_id = $2 FOR UPDATE`,
        [id, companyId],
        client,
      );
      const payment = locked.rows[0];
      if (!payment) {
        throw new AppError('NOT_FOUND', 'The payment was not found.', { layer: 'repository/SQL' });
      }
      if (payment.status !== 'posted') {
        throw new AppError('CONFLICT', 'Only posted payments can be cancelled.', {
          details: { status: payment.status },
          layer: 'service',
        });
      }
      const allocations = await query<{
        invoiceId: string | null;
        billId: string | null;
        amount: string;
      }>(
        `SELECT invoice_id AS "invoiceId", bill_id AS "billId",
                amount::text AS amount
           FROM payment_allocations WHERE payment_id = $1`,
        [id],
        client,
      );
      const docIdsByTable = {
        invoices: new Set<string>(),
        bills: new Set<string>(),
      };
      const restoredByTable = {
        invoices: new Map<string, Decimal>(),
        bills: new Map<string, Decimal>(),
      };
      for (const alloc of allocations.rows) {
        const table = alloc.invoiceId ? 'invoices' : 'bills';
        const docId = (alloc.invoiceId ?? alloc.billId) as string;
        docIdsByTable[table].add(docId);
        restoredByTable[table].set(
          docId,
          (restoredByTable[table].get(docId) ?? new Decimal(0)).plus(alloc.amount),
        );
      }
      const docTotals = new Map<string, Decimal>();
      for (const table of ['invoices', 'bills'] as const) {
        const ids = [...docIdsByTable[table]];
        if (ids.length === 0) continue;
        const docs = await query<{ id: string; total: string }>(
          `SELECT id, total::text AS total FROM ${table}
            WHERE company_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE`,
          [companyId, ids],
          client,
        );
        for (const doc of docs.rows) {
          docTotals.set(`${table}:${doc.id}`, new Decimal(doc.total));
        }
      }
      for (const table of ['invoices', 'bills'] as const) {
        for (const [docId, paid] of restoredByTable[table]) {
          const current = await query<{ amountPaid: string }>(
            `SELECT amount_paid::text AS "amountPaid" FROM ${table} WHERE id = $1`,
            [docId],
            client,
          );
          const newPaid = Decimal.max(
            new Decimal(current.rows[0]?.amountPaid ?? '0').minus(paid),
            0,
          );
          const total = docTotals.get(`${table}:${docId}`) ?? new Decimal(0);
          const status = newPaid.isZero()
            ? 'posted'
            : newPaid.greaterThanOrEqualTo(total)
              ? 'paid'
              : 'partially_paid';
          await query(
            `UPDATE ${table} SET amount_paid = $3, status = $4, updated_at = now()
              WHERE id = $1 AND company_id = $2`,
            [docId, companyId, round2(newPaid), status],
            client,
          );
        }
      }
      if (payment.journalEntryId) {
        await reverseJournal(client, payment.journalEntryId, {
          date: reversalDate,
          reason,
          userId: metadata.actorUserId,
        });
      }
      await query(
        `UPDATE payments SET status = 'void', void_reason = $3, updated_at = now()
          WHERE id = $1 AND company_id = $2`,
        [id, companyId, reason],
        client,
      );
      const result = await query<PaymentView>(
        `SELECT ${paymentColumns} FROM payments p
           JOIN contacts c ON c.id = p.contact_id
           JOIN accounts a ON a.id = p.account_id
          WHERE p.id = $1 AND p.company_id = $2`,
        [id, companyId],
        client,
      );
      return result.rows[0] as PaymentView;
    },
  );
}
