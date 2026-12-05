import { addMoney, cmpMoney, subMoney, sumMoney } from '../lib/money';
import { apiRequest } from './client';
import { assertPermission, mockDelay, throwNotFound, throwValidationError } from './mock/helpers';
import { appendAuditLog, mockDb, nextDocNumber } from './mock/store';
import type { Account, JournalEntry, LedgerRow } from './types';

export async function listAccounts(companyId: string): Promise<Account[]> {
  const res = await apiRequest<Account[]>({
    method: 'GET',
    url: `/api/v1/accounting/accounts?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      const list = mockDb.accounts
        .filter((a) => a.companyId === companyId)
        .sort((a, b) => a.code.localeCompare(b.code));
      return { data: list };
    },
  });
  return res.data;
}

export async function saveAccount(
  companyId: string,
  payload: Omit<Account, 'companyId' | 'balance' | 'id'> & { id?: string }
): Promise<Account> {
  const res = await apiRequest<Account>({
    method: payload.id ? 'PUT' : 'POST',
    url: payload.id ? `/api/v1/accounting/accounts/${payload.id}` : '/api/v1/accounting/accounts',
    body: payload,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_journal', requestId);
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

export async function listJournalEntries(companyId: string): Promise<JournalEntry[]> {
  const res = await apiRequest<JournalEntry[]>({
    method: 'GET',
    url: `/api/v1/accounting/journals?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.journals.filter((j) => j.companyId === companyId) };
    },
  });
  return res.data;
}

export async function getJournalEntry(id: string): Promise<JournalEntry> {
  const res = await apiRequest<JournalEntry>({
    method: 'GET',
    url: `/api/v1/accounting/journals/${id}`,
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
  const res = await apiRequest<JournalEntry>({
    method: payload.id ? 'PUT' : 'POST',
    url: payload.id ? `/api/v1/accounting/journals/${payload.id}` : '/api/v1/accounting/journals',
    body: payload,
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, payload.postNow ? 'post_document' : 'edit_journal', requestId);
      const lines = payload.lines ?? [];
      if (lines.length < 2) {
        throwValidationError('A journal entry requires at least two lines.', requestId);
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
  return res.data;
}

export async function reverseJournalEntry(id: string): Promise<JournalEntry> {
  const res = await apiRequest<JournalEntry>({
    method: 'POST',
    url: `/api/v1/accounting/journals/${id}/reverse`,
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

export async function getLedgerStatement(query: LedgerQuery): Promise<{
  openingBalance: string;
  closingBalance: string;
  rows: LedgerRow[];
}> {
  const res = await apiRequest<{ openingBalance: string; closingBalance: string; rows: LedgerRow[] }>({
    method: 'GET',
    url: `/api/v1/accounting/ledger?type=${query.entityType}&id=${query.entityId}`,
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
  return res.data;
}
