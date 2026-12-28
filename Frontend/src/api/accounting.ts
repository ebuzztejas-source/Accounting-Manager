import { addMoney, cmpMoney, subMoney, sumMoney } from '../lib/money';
import { apiRequest, ApiClientError, isModuleMocked } from './client';
import {
  accountViewToAccount,
  journalViewToJournalEntry,
  ledgerLineToLedgerRow,
  type BackendAccountView,
  type BackendJournalEntryView,
  type BackendLedgerLineView,
} from './mappers';
import { assertPermission, mockDelay, throwNotFound, throwValidationError } from './mock/helpers';
import { appendAuditLog, mockDb, nextDocNumber } from './mock/store';
import type { Account, ApiResponse, JournalEntry, LedgerRow } from './types';

export interface ListAccountsParams {
  search?: string;
  active?: boolean;
  cursor?: string | null;
  limit?: number;
}

export async function listAccounts(companyId: string, params: ListAccountsParams = {}): Promise<Account[]> {
  const all: Account[] = [];
  let cursor: string | null = params.cursor ?? null;
  do {
    const res = await apiRequest<Account[], ListAccountsParams>({
      method: 'GET',
      url:
        `/api/v1/accounts?limit=${params.limit ?? 100}` +
        (params.search?.trim() ? `&q=${encodeURIComponent(params.search.trim())}` : '') +
        (params.active !== undefined ? `&active=${params.active}` : '') +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      mapResponse: (data) => (data as BackendAccountView[]).map(accountViewToAccount),
      mockHandler: async () => {
        await mockDelay();
        let list = mockDb.accounts.filter((a) => a.companyId === companyId);
        if (params.active !== undefined) list = list.filter((a) => a.active === params.active);
        if (params.search?.trim()) {
          const q = params.search.trim().toLowerCase();
          list = list.filter((a) => a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q));
        }
        list = [...list].sort((a, b) => a.code.localeCompare(b.code));
        return { data: list, meta: { nextCursor: null } };
      },
    });
    all.push(...res.data);
    cursor = res.meta?.nextCursor ?? null;
  } while (cursor);
  return all;
}

type AccountPayload = Omit<Account, 'companyId' | 'balance' | 'id'> & { id?: string };

function accountToBackendBody(p: AccountPayload): Record<string, unknown> {
  return {
    code: p.code,
    name: p.name,
    type: p.type,
    subtype: p.subType || null,
    parentId: null,
    isSystem: p.system ?? false,
    isActive: p.active,
    description: null,
  };
}

export async function saveAccount(
  companyId: string,
  payload: AccountPayload
): Promise<Account> {
  const res = await apiRequest<Account, AccountPayload>({
    method: payload.id ? 'PATCH' : 'POST',
    url: payload.id ? `/api/v1/accounts/${payload.id}` : '/api/v1/accounts',
    body: payload,
    mapRequest: (b) => accountToBackendBody(b),
    mapResponse: (data) => accountViewToAccount(data as BackendAccountView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_settings', requestId);
      if (payload.id) {
        const idx = mockDb.accounts.findIndex((a) => a.id === payload.id);
        if (idx < 0) throwNotFound('Account', payload.id, requestId);
        mockDb.accounts[idx] = { ...mockDb.accounts[idx], ...payload };
        return { data: mockDb.accounts[idx] };
      }
      const created: Account = {
        ...payload,
        id: `acc-${Date.now()}`,
        companyId,
        balance: '0.00',
      };
      mockDb.accounts.push(created);
      return { data: created };
    },
  });
  return res.data;
}

export interface AccountContactBalance {
  contactId: string;
  name: string;
  type: string;
  debit: string;
  credit: string;
}

/** GET /accounts/:id/contact-balances — per-contact totals on an account (AP creditors, AR debtors). */
export async function listAccountContactBalances(accountId: string): Promise<AccountContactBalance[]> {
  const res = await apiRequest<AccountContactBalance[]>({
    method: 'GET',
    url: `/api/v1/accounts/${accountId}/contact-balances`,
    mockHandler: async () => {
      await mockDelay();
      return { data: [] };
    },
  });
  return res.data;
}

export async function deleteAccount(id: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'DELETE',
    url: `/api/v1/accounts/${id}`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'manage_settings', requestId);
      const idx = mockDb.accounts.findIndex((a) => a.id === id);
      if (idx < 0) throwNotFound('Account', id, requestId);
      if (mockDb.accounts[idx].system) {
        throwValidationError('System accounts cannot be deleted', requestId, { id: 'System account' });
      }
      const hasLines = mockDb.journals?.some((j) =>
        (j.lines ?? []).some((l) => l.accountId === id)
      );
      if (hasLines) {
        throw new ApiClientError(409, {
          code: 'CONFLICT',
          message: 'Accounts with ledger lines cannot be deleted; deactivate it instead.',
          requestId,
          layer: 'service',
        });
      }
      mockDb.accounts.splice(idx, 1);
      return { data: null };
    },
  });
}

export interface ListJournalEntriesParams {
  status?: string;
  search?: string;
  from?: string;
  to?: string;
  sourceType?: string;
}

export async function listJournalEntries(
  companyId: string,
  params: ListJournalEntriesParams = {},
): Promise<JournalEntry[]> {
  const all: JournalEntry[] = [];
  let cursor: string | null = null;
  const statusParam = params.status && params.status !== 'all' ? `&status=${encodeURIComponent(params.status)}` : '';
  const qParam = params.search?.trim() ? `&q=${encodeURIComponent(params.search.trim())}` : '';
  const fromParam = params.from ? `&from=${encodeURIComponent(params.from)}` : '';
  const toParam = params.to ? `&to=${encodeURIComponent(params.to)}` : '';
  const sourceParam = params.sourceType ? `&sourceType=${encodeURIComponent(params.sourceType)}` : '';
  do {
    const res = await apiRequest<JournalEntry[], Record<string, string>>({
      method: 'GET',
      url:
        `/api/v1/journal-entries?limit=100` +
        statusParam +
        qParam +
        fromParam +
        toParam +
        sourceParam +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      mapResponse: (data) => {
        const list = Array.isArray(data) ? data : (data as { entries?: BackendJournalEntryView[] }).entries ?? [];
        return list.map(journalViewToJournalEntry);
      },
      mockHandler: async () => {
        await mockDelay();
        let list = mockDb.journals.filter((j) => j.companyId === companyId);
        if (params.status && params.status !== 'all') {
          list = list.filter((j) => j.status === params.status);
        }
        if (params.search?.trim()) {
          const q = params.search.trim().toLowerCase();
          list = list.filter(
            (j) =>
              j.number.toLowerCase().includes(q) ||
              j.memo.toLowerCase().includes(q) ||
              j.reference.toLowerCase().includes(q),
          );
        }
        return { data: list };
      },
    });
    all.push(...res.data);
    const raw = res as unknown as { meta?: { nextCursor?: string | null } };
    cursor = raw.meta?.nextCursor ?? null;
    if (!cursor) break;
  } while (true);
  return all;
}

export async function getJournalEntry(id: string): Promise<JournalEntry> {
  const res = await apiRequest<JournalEntry, BackendJournalEntryView>({
    method: 'GET',
    url: `/api/v1/journal-entries/${id}`,
    mapResponse: (data) => journalViewToJournalEntry(data as unknown as BackendJournalEntryView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.journals.find((j) => j.id === id);
      if (!found) throwNotFound('Journal Entry', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function saveJournalEntry(
  companyId: string,
  payload: Partial<JournalEntry> & { id?: string; postNow?: boolean }
): Promise<JournalEntry> {
  const isUpdate = Boolean(payload.id) && !isModuleMocked('journal-entries');
  const res = await apiRequest<JournalEntry>({
    method: isUpdate ? 'PATCH' : 'POST',
    url: isUpdate ? `/api/v1/journal-entries/${payload.id}` : '/api/v1/journal-entries',
    body: payload,
    mapRequest: (p) => {
      const pl = p as Partial<JournalEntry> & { id?: string; postNow?: boolean };
      return {
        date: pl.date,
        memo: [pl.reference, pl.memo].filter(Boolean).join(' — ') || undefined,
        ...(isUpdate ? {} : { status: pl.postNow ? 'posted' : 'draft' }),
        lines: (pl.lines ?? []).map((l) => ({
          account: l.accountId,
          debit: l.debit,
          credit: l.credit,
          description: l.description || undefined,
          projectId: l.projectId || undefined,
        })),
      };
    },
    mapResponse: (data) => journalViewToJournalEntry(data as unknown as BackendJournalEntryView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, payload.postNow ? 'post_document' : 'edit_journal', requestId);
      const lines = payload.lines ?? [];
      if (lines.length < (payload.postNow ? 2 : 1)) {
        throwValidationError(
          payload.postNow
            ? 'A journal entry requires at least two lines.'
            : 'At least one journal line is required.',
          requestId,
        );
      }
      const totalDebit = sumMoney(lines.map((l) => l.debit));
      const totalCredit = sumMoney(lines.map((l) => l.credit));
      if (payload.postNow && cmpMoney(totalDebit, totalCredit) !== 0) {
        throwValidationError('Debits must equal credits before posting a journal entry.', requestId);
      }

      if (payload.id) {
        const idx = mockDb.journals.findIndex((j) => j.id === payload.id);
        if (idx < 0) throwNotFound('Journal Entry', payload.id, requestId);
        const updated: JournalEntry = {
          ...mockDb.journals[idx],
          ...payload,
          lines,
          totalDebit,
          totalCredit,
          status: payload.postNow ? 'posted' : mockDb.journals[idx].status,
        };
        mockDb.journals[idx] = updated;
        return { data: updated };
      }

      const created: JournalEntry = {
        id: `jrn-${Date.now()}`,
        companyId,
        number: nextDocNumber(companyId, 'journal'),
        date: payload.date ?? '2026-12-04',
        reference: payload.reference ?? '',
        memo: payload.memo ?? '',
        status: payload.postNow ? 'posted' : 'draft',
        lines,
        totalDebit,
        totalCredit,
        createdBy: 'Current User',
        createdAt: new Date().toISOString(),
      };
      mockDb.journals.unshift(created);
      return { data: created };
    },
  });
  const saved = res.data;
  if (isUpdate && payload.postNow && saved?.id && saved.status === 'draft') {
    const posted = await apiRequest<JournalEntry>({
      method: 'POST',
      url: `/api/v1/journal-entries/${saved.id}/post`,
      mapResponse: (data) => journalViewToJournalEntry(data as unknown as BackendJournalEntryView),
      financialDocument: true,
    });
    return posted.data;
  }
  return saved;
}

export async function deleteJournalEntry(id: string): Promise<void> {
  await apiRequest<unknown>({
    method: 'DELETE',
    url: `/api/v1/journal-entries/${id}`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_journal', requestId);
      const idx = mockDb.journals.findIndex((j) => j.id === id);
      if (idx < 0) throwNotFound('Journal Entry', id, requestId);
      if (mockDb.journals[idx].status !== 'draft') {
        throw new ApiClientError(409, {
          code: 'CONFLICT',
          message: 'Only draft journal entries can be deleted; reverse posted entries instead.',
          requestId,
          layer: 'service',
        });
      }
      mockDb.journals.splice(idx, 1);
      return { data: null };
    },
  });
}

export async function reverseJournalEntry(id: string): Promise<JournalEntry> {
  const res = await apiRequest<JournalEntry>({
    method: 'POST',
    url: `/api/v1/journal-entries/${id}/reverse`,
    body: { date: new Date().toISOString().slice(0, 10), reason: 'Reversal' },
    mapResponse: (data) => journalViewToJournalEntry(data as unknown as BackendJournalEntryView),
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'reverse_journal', requestId);
      const orig = mockDb.journals.find((j) => j.id === id);
      if (!orig) throwNotFound('Journal Entry', id, requestId);
      const revLines = orig.lines.map((l, idx) => ({
        ...l,
        id: `jl-rev-${Date.now()}-${idx}`,
        debit: l.credit,
        credit: l.debit,
        description: `Reversal of ${orig.number}: ${l.description}`,
      }));
      const reversal: JournalEntry = {
        id: `jrn-${Date.now()}`,
        companyId: orig.companyId,
        number: nextDocNumber(orig.companyId, 'journal'),
        date: '2026-12-04',
        reference: `REV-${orig.number}`,
        memo: `Reversal of ${orig.number} (${orig.memo})`,
        status: 'posted',
        lines: revLines,
        totalDebit: orig.totalCredit,
        totalCredit: orig.totalDebit,
        createdBy: 'Current User',
        createdAt: new Date().toISOString(),
      };
      orig.status = 'reversed';
      orig.reversedByJournalId = reversal.id;
      mockDb.journals.unshift(reversal);
      appendAuditLog({
        companyId: orig.companyId,
        userId: 'usr-1',
        userName: 'Current User',
        recordType: 'JournalEntry',
        recordId: orig.id,
        recordLabel: orig.number,
        action: 'create',
        summary: `Reversed journal ${orig.number} via ${reversal.number}`,
        changes: [{ field: 'status', before: 'posted', after: 'reversed' }],
      });
      return { data: reversal };
    },
  });
  return res.data;
}

export interface LedgerQuery {
  companyId: string;
  entityType: 'account' | 'client' | 'supplier' | 'project';
  entityId: string;
  fromDate?: string;
  toDate?: string;
}

const LEDGER_ENDPOINTS: Record<LedgerQuery['entityType'], (id: string) => string> = {
  account: (id) => `/api/v1/ledger/accounts/${id}`,
  client: (id) => `/api/v1/ledger/contacts/${id}`,
  supplier: (id) => `/api/v1/ledger/contacts/${id}`,
  project: (id) => `/api/v1/ledger/projects/${id}`,
};

export async function getLedgerStatement(query: LedgerQuery): Promise<{
  openingBalance: string;
  closingBalance: string;
  rows: LedgerRow[];
}> {
  const rows: LedgerRow[] = [];
  let openingBalance = '0.00';
  let closingBalance = '0.00';
  let cursor: string | null = null;
  do {
    const res: ApiResponse<{
      openingBalance: string;
      closingBalance: string;
      rows: LedgerRow[];
    }> = await apiRequest<{
      openingBalance: string;
      closingBalance: string;
      rows: LedgerRow[];
    }, { from?: string; to?: string; limit?: number; cursor?: string }>({
      method: 'GET',
      url: `${LEDGER_ENDPOINTS[query.entityType](query.entityId)}?limit=100` +
        (query.fromDate ? `&from=${query.fromDate}` : '') +
        (query.toDate ? `&to=${query.toDate}` : '') +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      mapResponse: (data) => {
        const d = data as {
          openingBalance?: string;
          lines?: BackendLedgerLineView[];
          nextCursor?: string | null;
        };
        const pageRows = (d.lines ?? []).map(ledgerLineToLedgerRow);
        return {
          openingBalance: d.openingBalance ?? '0.00',
          closingBalance: pageRows.length > 0 ? pageRows[pageRows.length - 1].runningBalance : (d.openingBalance ?? '0.00'),
          rows: pageRows,
        };
      },
      mockHandler: async () => {
      await mockDelay();
      const rawRows: Omit<LedgerRow, 'runningBalance'>[] = [];
      let opening = '0.00';

      if (query.entityType === 'client') {
        opening = '12500000.00';
        for (const inv of mockDb.invoices.filter((i) => i.companyId === query.companyId && i.clientId === query.entityId && i.status !== 'void' && i.status !== 'draft')) {
          rawRows.push({
            id: `lr-i-${inv.id}`,
            date: inv.issueDate,
            sourceType: 'Invoice',
            sourceId: inv.id,
            sourceNumber: inv.number,
            description: `Tax Invoice — ${inv.projectName}`,
            projectName: inv.projectName,
            debit: inv.total,
            credit: '0.00',
          });
        }
        for (const pr of mockDb.paymentsReceived.filter((p) => p.companyId === query.companyId && p.clientId === query.entityId)) {
          rawRows.push({
            id: `lr-p-${pr.id}`,
            date: pr.date,
            sourceType: 'Payment',
            sourceId: pr.id,
            sourceNumber: pr.number,
            description: `Payment Received (${pr.reference})`,
            debit: '0.00',
            credit: pr.amount,
          });
        }
      } else if (query.entityType === 'supplier') {
        opening = '4200000.00';
        for (const bill of mockDb.bills.filter((b) => b.companyId === query.companyId && b.supplierId === query.entityId && b.status !== 'void' && b.status !== 'draft')) {
          rawRows.push({
            id: `lr-b-${bill.id}`,
            date: bill.issueDate,
            sourceType: 'Bill',
            sourceId: bill.id,
            sourceNumber: bill.number,
            description: `Supplier Bill ${bill.supplierBillNumber} — ${bill.projectName}`,
            projectName: bill.projectName,
            debit: '0.00',
            credit: bill.total,
          });
        }
        for (const pm of mockDb.paymentsMade.filter((p) => p.companyId === query.companyId && p.supplierId === query.entityId)) {
          rawRows.push({
            id: `lr-pm-${pm.id}`,
            date: pm.date,
            sourceType: 'Payment Made',
            sourceId: pm.id,
            sourceNumber: pm.number,
            description: `Supplier Payment (${pm.reference})`,
            debit: pm.amount,
            credit: '0.00',
          });
        }
      } else if (query.entityType === 'project') {
        opening = '0.00';
        for (const inv of mockDb.invoices.filter((i) => i.companyId === query.companyId && i.projectId === query.entityId && i.status !== 'void' && i.status !== 'draft')) {
          rawRows.push({
            id: `lr-pi-${inv.id}`,
            date: inv.issueDate,
            sourceType: 'Invoice',
            sourceId: inv.id,
            sourceNumber: inv.number,
            description: `Revenue: ${inv.clientName}`,
            projectName: inv.projectName,
            debit: '0.00',
            credit: inv.subtotal,
          });
        }
        for (const b of mockDb.bills.filter((bill) => bill.companyId === query.companyId && bill.projectId === query.entityId && bill.status !== 'void')) {
          rawRows.push({
            id: `lr-pb-${b.id}`,
            date: b.issueDate,
            sourceType: 'Bill',
            sourceId: b.id,
            sourceNumber: b.number,
            description: `Materials/Hire: ${b.supplierName}`,
            projectName: b.projectName,
            debit: b.subtotal,
            credit: '0.00',
          });
        }
        for (const e of mockDb.expenses.filter((exp) => exp.companyId === query.companyId && exp.projectId === query.entityId)) {
          rawRows.push({
            id: `lr-pe-${e.id}`,
            date: e.date,
            sourceType: 'Expense',
            sourceId: e.id,
            sourceNumber: e.number,
            description: e.description,
            projectName: e.projectName,
            debit: e.subtotal,
            credit: '0.00',
          });
        }
      } else {
        opening = '24500000.00';
        for (const j of mockDb.journals.filter((jr) => jr.companyId === query.companyId && jr.status === 'posted')) {
          for (const line of j.lines) {
            if (line.accountId === query.entityId) {
              rawRows.push({
                id: `lr-j-${line.id}`,
                date: j.date,
                sourceType: 'Journal',
                sourceId: j.id,
                sourceNumber: j.number,
                description: line.description || j.memo,
                projectName: line.projectName,
                debit: line.debit,
                credit: line.credit,
              });
            }
          }
        }
        for (const exp of mockDb.expenses.filter((e) => e.companyId === query.companyId && e.accountId === query.entityId)) {
          rawRows.push({
            id: `lr-ae-${exp.id}`,
            date: exp.date,
            sourceType: 'Expense',
            sourceId: exp.id,
            sourceNumber: exp.number,
            description: exp.description,
            projectName: exp.projectName,
            debit: exp.subtotal,
            credit: '0.00',
          });
        }
      }

      const sorted = rawRows
        .filter((r) => (!query.fromDate || r.date >= query.fromDate) && (!query.toDate || r.date <= query.toDate))
        .sort((a, b) => a.date.localeCompare(b.date));

      let running = opening;
      const rows: LedgerRow[] = sorted.map((r) => {
        running = subMoney(addMoney(running, r.debit), r.credit);
        return { ...r, runningBalance: running };
      });

      return { data: { openingBalance: opening, closingBalance: running, rows } };
      },
    });
    if (rows.length === 0) openingBalance = res.data.openingBalance;
    closingBalance = res.data.closingBalance;
    rows.push(...res.data.rows);
    cursor = (res as unknown as { meta?: { nextCursor?: string | null } }).meta?.nextCursor ?? null;
  } while (cursor);
  return { openingBalance, closingBalance, rows };
}

export interface OpeningBalanceLine {
  accountId: string;
  debit?: string;
  credit?: string;
}

/** POST /opening-balances — saves a draft or posts a dated journal; any Dr/Cr difference auto-posts to Opening Balance Equity. */
export async function postOpeningBalances(
  date: string,
  lines: OpeningBalanceLine[],
  status: 'draft' | 'posted' = 'posted',
  replace = false,
): Promise<{ id: string; entryNo: string }> {
  const res = await apiRequest<{ id: string; entryNo: string }, { date: string; status: string; replace: boolean; lines: Array<Record<string, unknown>> }>({
    method: 'POST',
    url: '/api/v1/opening-balances',
    body: {
      date,
      status,
      replace,
      lines: lines.map((l) => {
        const out: Record<string, unknown> = { account: l.accountId };
        if (l.debit && Number(l.debit) > 0) out.debit = l.debit;
        if (l.credit && Number(l.credit) > 0) out.credit = l.credit;
        return out;
      }),
    },
    financialDocument: true,
    mapResponse: (data) => {
      const d = data as { id?: string; entryId?: string; entryNo?: string; entry_no?: string };
      return { id: d.id ?? d.entryId ?? '', entryNo: d.entryNo ?? d.entry_no ?? '' };
    },
    mockHandler: async () => {
      await mockDelay();
      return { data: { id: `jrn-${Date.now()}`, entryNo: `OPEN-${Date.now()}` } };
    },
  });
  return res.data;
}

/** DELETE /opening-balances — removes draft opening entries and reverses posted ones. */
export async function deleteOpeningBalances(date?: string): Promise<{ cleared: number }> {
  const res = await apiRequest<{ cleared: number }, { date?: string }>({
    method: 'DELETE',
    url: '/api/v1/opening-balances',
    body: date ? { date } : {},
    financialDocument: true,
    mapResponse: (data) => {
      const d = data as { cleared?: number };
      return { cleared: d.cleared ?? 0 };
    },
    mockHandler: async () => {
      await mockDelay();
      return { data: { cleared: 1 } };
    },
  });
  return res.data;
}
