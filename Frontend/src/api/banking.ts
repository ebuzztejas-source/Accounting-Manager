import { addMoney, cmpMoney, isZeroMoney, subMoney, sumMoney } from '../lib/money';
import { apiRequest } from './client';
import { assertPermission, mockDelay, throwNotFound, throwValidationError } from './mock/helpers';
import { appendAuditLog, mockDb } from './mock/store';
import type { BankAccount, BankStatementLine, BankTransfer, ReconciliationSession } from './types';

export async function listBankAccounts(companyId: string): Promise<BankAccount[]> {
  const res = await apiRequest<BankAccount[]>({
    method: 'GET',
    url: `/api/v1/banking/accounts?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.bankAccounts.filter((b) => b.companyId === companyId) };
    },
  });
  return res.data;
}

export async function listBankTransfers(companyId: string): Promise<BankTransfer[]> {
  const res = await apiRequest<BankTransfer[]>({
    method: 'GET',
    url: `/api/v1/banking/transfers?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.bankTransfers.filter((t) => t.companyId === companyId) };
    },
  });
  return res.data;
}

export async function createBankTransfer(
  companyId: string,
  payload: Omit<BankTransfer, 'id' | 'companyId' | 'number'>
): Promise<BankTransfer> {
  const res = await apiRequest<BankTransfer>({
    method: 'POST',
    url: '/api/v1/banking/transfers',
    body: payload,
    financialDocument: true,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'post_document', requestId);
      if (payload.fromAccountId === payload.toAccountId) {
        throwValidationError('Source and destination bank accounts must differ.', requestId);
      }
      const fromAcc = mockDb.bankAccounts.find((b) => b.id === payload.fromAccountId);
      const toAcc = mockDb.bankAccounts.find((b) => b.id === payload.toAccountId);
      if (!fromAcc || !toAcc) throwNotFound('BankAccount', payload.fromAccountId, requestId);
      fromAcc.ledgerBalance = subMoney(fromAcc.ledgerBalance, payload.amount);
      toAcc.ledgerBalance = addMoney(toAcc.ledgerBalance, payload.amount);
      const created: BankTransfer = {
        ...payload,
        id: `trf-${Date.now()}`,
        companyId,
        number: `TRF-2026-${String(mockDb.bankTransfers.length + 1).padStart(3, '0')}`,
      };
      mockDb.bankTransfers.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}

export async function importBankStatementLines(
  companyId: string,
  bankAccountId: string,
  lines: Array<{ date: string; description: string; reference: string; amount: string }>
): Promise<ReconciliationSession> {
  const res = await apiRequest<ReconciliationSession>({
    method: 'POST',
    url: '/api/v1/banking/import',
    body: { bankAccountId, lines },
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'reconcile_bank', requestId);
      const bank = mockDb.bankAccounts.find((b) => b.id === bankAccountId);
      if (!bank) throwNotFound('BankAccount', bankAccountId, requestId);

      let session = mockDb.reconciliations.find(
        (r) => r.companyId === companyId && r.bankAccountId === bankAccountId && r.status === 'in_progress'
      );
      const newLines: BankStatementLine[] = lines.map((l, idx) => ({
        id: `sl-imp-${Date.now()}-${idx}`,
        bankAccountId,
        date: l.date,
        description: l.description,
        reference: l.reference,
        amount: l.amount,
        cleared: false,
      }));
      if (!session) {
        const net = sumMoney(newLines.map((l) => l.amount));
        session = {
          id: `rec-${Date.now()}`,
          companyId,
          bankAccountId,
          bankAccountName: bank.name,
          statementDate: '2026-12-04',
          statementEndingBalance: addMoney(bank.statementBalance, net),
          openingClearedBalance: bank.statementBalance,
          status: 'in_progress',
          statementLines: newLines,
          ledgerTransactions: [],
        };
        mockDb.reconciliations.unshift(session);
      } else {
        session.statementLines.push(...newLines);
      }
      return { data: session };
    },
  });
  return res.data;
}

export async function listReconciliations(companyId: string): Promise<ReconciliationSession[]> {
  const res = await apiRequest<ReconciliationSession[]>({
    method: 'GET',
    url: `/api/v1/banking/reconciliations?companyId=${companyId}`,
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.reconciliations.filter((r) => r.companyId === companyId) };
    },
  });
  return res.data;
}

export async function getReconciliation(id: string): Promise<ReconciliationSession> {
  const res = await apiRequest<ReconciliationSession>({
    method: 'GET',
    url: `/api/v1/banking/reconciliations/${id}`,
    mockHandler: async ({ companyId, requestId }) => {
      await mockDelay();
      const direct = mockDb.reconciliations.find(
        (r) => (r.id === id || r.bankAccountId === id) && r.companyId === companyId
      );
      if (direct) return { data: direct };

      // If navigating to /banking/reconcile/rec-1 after switching companies, open that company's active session
      const companyFirstSession = mockDb.reconciliations.find((r) => r.companyId === companyId);
      if (id === 'rec-1' && companyFirstSession) {
        return { data: companyFirstSession };
      }

      const bank =
        mockDb.bankAccounts.find((b) => b.id === id && b.companyId === companyId) ??
        mockDb.bankAccounts.find((b) => b.companyId === companyId);
      if (bank) {
        const created: ReconciliationSession = {
          id: `rec-${bank.id}`,
          companyId,
          bankAccountId: bank.id,
          bankAccountName: bank.name,
          statementDate: '2026-12-04',
          statementEndingBalance: bank.statementBalance,
          openingClearedBalance: bank.statementBalance,
          status: 'in_progress',
          statementLines: [],
          ledgerTransactions: [],
        };
        mockDb.reconciliations.unshift(created);
        return { data: created };
      }

      const anyMatch = mockDb.reconciliations.find((r) => r.id === id || r.bankAccountId === id);
      if (!anyMatch) throwNotFound('ReconciliationSession', id, requestId);
      return { data: anyMatch };
    },
  });
  return res.data;
}

export async function matchReconciliationLines(
  sessionId: string,
  statementLineId: string,
  ledgerTxId: string
): Promise<ReconciliationSession> {
  const res = await apiRequest<ReconciliationSession>({
    method: 'POST',
    url: `/api/v1/banking/reconciliations/${sessionId}/match`,
    body: { statementLineId, ledgerTxId },
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'reconcile_bank', requestId);
      const session = mockDb.reconciliations.find((r) => r.id === sessionId);
      if (!session) throwNotFound('ReconciliationSession', sessionId, requestId);
      const st = session.statementLines.find((s) => s.id === statementLineId);
      const lt = session.ledgerTransactions.find((l) => l.id === ledgerTxId);
      if (!st || !lt) throwNotFound('Line', statementLineId, requestId);
      if (cmpMoney(st.amount, lt.amount) !== 0) {
        throwValidationError('Selected statement line and ledger transaction amounts do not match.', requestId);
      }
      st.cleared = true;
      st.matchedLedgerTxId = lt.id;
      lt.cleared = true;
      lt.matchedStatementLineId = st.id;
      return { data: { ...session } };
    },
  });
  return res.data;
}

export async function addBankAdjustment(
  sessionId: string,
  statementLineId: string,
  description: string,
  amount: string
): Promise<ReconciliationSession> {
  const res = await apiRequest<ReconciliationSession>({
    method: 'POST',
    url: `/api/v1/banking/reconciliations/${sessionId}/adjustment`,
    body: { statementLineId, description, amount },
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'reconcile_bank', requestId);
      const session = mockDb.reconciliations.find((r) => r.id === sessionId);
      if (!session) throwNotFound('ReconciliationSession', sessionId, requestId);
      const st = session.statementLines.find((s) => s.id === statementLineId);
      const ltId = `lt-adj-${Date.now()}`;
      session.ledgerTransactions.push({
        id: ltId,
        bankAccountId: session.bankAccountId,
        date: st?.date ?? session.statementDate,
        description: `Adjustment: ${description}`,
        reference: st?.reference ?? 'BANK-CHG',
        amount,
        cleared: true,
        matchedStatementLineId: st?.id,
      });
      if (st) {
        st.cleared = true;
        st.matchedLedgerTxId = ltId;
      }
      return { data: { ...session } };
    },
  });
  return res.data;
}

export async function completeReconciliation(sessionId: string): Promise<ReconciliationSession> {
  const res = await apiRequest<ReconciliationSession>({
    method: 'POST',
    url: `/api/v1/banking/reconciliations/${sessionId}/complete`,
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'reconcile_bank', requestId);
      const session = mockDb.reconciliations.find((r) => r.id === sessionId);
      if (!session) throwNotFound('ReconciliationSession', sessionId, requestId);
      const clearedSum = sumMoney(session.statementLines.filter((l) => l.cleared).map((l) => l.amount));
      const clearedBalance = addMoney(session.openingClearedBalance, clearedSum);
      const diff = subMoney(session.statementEndingBalance, clearedBalance);
      if (!isZeroMoney(diff)) {
        throwValidationError(`Cannot complete reconciliation while difference is TSh ${diff}.`, requestId);
      }
      session.status = 'completed';
      session.completedAt = new Date().toISOString();
      session.completedBy = 'Current User';
      const bank = mockDb.bankAccounts.find((b) => b.id === session.bankAccountId);
      if (bank) {
        bank.lastReconciledDate = session.statementDate;
        bank.ledgerBalance = session.statementEndingBalance;
        bank.statementBalance = session.statementEndingBalance;
      }
      appendAuditLog({
        companyId: session.companyId,
        userId: 'usr-1',
        userName: 'Current User',
        recordType: 'Reconciliation',
        recordId: session.id,
        recordLabel: session.bankAccountName,
        action: 'reconcile',
        summary: `Completed reconciliation for ${session.bankAccountName}`,
        changes: [{ field: 'status', before: 'in_progress', after: 'completed' }],
      });
      return { data: { ...session } };
    },
  });
  return res.data;
}
