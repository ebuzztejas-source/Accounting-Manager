import { apiRequest } from './client';
import {
  bankAccountViewToBankAccount,
  outstandingLineToLedgerTx,
  recItemToClearedLedgerTx,
  statementLineViewToBankStatementLine,
  transferViewToBankTransfer,
  type BackendBankAccountView,
  type BackendOutstandingLineView,
  type BackendReconItemView,
  type BackendRecSummary,
  type BackendStatementLineView,
  type BackendTransferView,
} from './mappers';
import { assertPermission, mockDelay, throwNotFound, throwValidationError } from './mock/helpers';
import { appendAuditLog, mockDb } from './mock/store';
import type { ApiResponse, BankAccount, BankStatementLine, BankTransfer, LedgerTransactionForRecon, ReconciliationSession } from './types';

export async function listBankAccounts(companyId: string): Promise<BankAccount[]> {
  const all: BankAccount[] = [];
  let cursor: string | null = null;
  do {
    const res: ApiResponse<BankAccount[]> = await apiRequest<BankAccount[], { cursor?: string; limit?: number }>({
      method: 'GET',
      url: `/api/v1/bank-accounts?limit=100` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      mapResponse: (data) => {
        const list = Array.isArray(data)
          ? (data as BackendBankAccountView[])
          : (data as { bankAccounts?: BackendBankAccountView[] }).bankAccounts ?? [];
        return list.map(bankAccountViewToBankAccount);
      },
      mockHandler: async () => {
        await mockDelay();
        return { data: mockDb.bankAccounts.filter((b) => b.companyId === companyId) };
      },
    });
    all.push(...res.data);
    cursor = (res as unknown as { meta?: { nextCursor?: string | null } }).meta?.nextCursor ?? null;
  } while (cursor);
  return all;
}

export interface BankAccountInput {
  bankName: string;
  accountName: string;
  accountNumber?: string;
  currency?: string;
}

export async function createBankAccount(input: BankAccountInput): Promise<BankAccount> {
  const res = await apiRequest<BankAccount>({
    method: 'POST',
    url: '/api/v1/bank-accounts',
    body: input,
    mapResponse: (d) => bankAccountViewToBankAccount(d as BackendBankAccountView),
    mockHandler: async ({ role: actorRole, requestId }) => {
      await mockDelay();
      assertPermission(actorRole, 'manage_settings', requestId);
      const created: BankAccount = {
        id: `ba-${Date.now()}`,
        companyId: 'comp-mlima',
        name: input.accountName,
        bankName: input.bankName,
        accountNumber: input.accountNumber ?? '',
        currency: input.currency ?? 'TZS',
        glAccountId: `gl-${Date.now()}`,
        ledgerBalance: '0.00',
        statementBalance: '0.00',
        lastReconciledDate: null,
      };
      mockDb.bankAccounts.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}

function transferNamesPayload(payload: { fromAccountName?: string; toAccountName?: string; fromAccountId: string; toAccountId: string }): Map<string, string> {
  const names = new Map<string, string>();
  if (payload.fromAccountName) names.set(payload.fromAccountId, payload.fromAccountName);
  if (payload.toAccountName) names.set(payload.toAccountId, payload.toAccountName);
  return names;
}

export async function listBankTransfers(companyId: string, year?: number): Promise<BankTransfer[]> {
  const all: BankTransfer[] = [];
  let cursor: string | null = null;
  do {
    const res: ApiResponse<BankTransfer[]> = await apiRequest<BankTransfer[], { cursor?: string; limit?: number; year?: number }>({
      method: 'GET',
      url: `/api/v1/bank-transfers?limit=100` + (year ? `&year=${year}` : '') + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      mapResponse: (data) =>
        (data as BackendTransferView[]).map((v) => transferViewToBankTransfer(v)),
      mockHandler: async () => {
        await mockDelay();
        return { data: mockDb.bankTransfers.filter((t) => t.companyId === companyId) };
      },
    });
    all.push(...res.data);
    cursor = (res as unknown as { meta?: { nextCursor?: string | null } }).meta?.nextCursor ?? null;
  } while (cursor);
  return all;
}

export async function createBankTransfer(
  companyId: string,
  payload: Omit<BankTransfer, 'id' | 'companyId' | 'number'> & { fee?: string }
): Promise<BankTransfer> {
  const names = transferNamesPayload(payload);
  const res = await apiRequest<BankTransfer, Record<string, unknown>>({
    method: 'POST',
    url: '/api/v1/bank-transfers',
    body: payload,
    mapRequest: (p) => ({
      from: p.fromAccountId,
      to: p.toAccountId,
      amount: p.amount,
      fee: (p as { fee?: string }).fee ?? '0.00',
      date: p.date,
      reference: p.reference || undefined,
    }),
    mapResponse: (data) => transferViewToBankTransfer(data as unknown as BackendTransferView, names),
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
      fromAcc.ledgerBalance = (Number(fromAcc.ledgerBalance) - Number(payload.amount)).toFixed(2);
      toAcc.ledgerBalance = (Number(toAcc.ledgerBalance) + Number(payload.amount)).toFixed(2);
      const created: BankTransfer = {
        ...payload,
        id: `trf-${Date.now()}`,
        companyId,
        number: `TRF-2026-${String(mockDb.bankTransfers.length + 1).padStart(3, '0')}`,
        status: 'posted',
      };
      mockDb.bankTransfers.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}

export async function voidBankTransfer(id: string, reason: string): Promise<BankTransfer> {
  const res = await apiRequest<BankTransfer>({
    method: 'POST',
    url: `/api/v1/bank-transfers/${id}/void`,
    body: { reason },
    mapResponse: (data) => transferViewToBankTransfer(data as unknown as BackendTransferView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'void_document', requestId);
      const trf = mockDb.bankTransfers.find((t) => t.id === id);
      if (!trf) throwNotFound('BankTransfer', id, requestId);
      if (trf.status === 'void') {
        throwValidationError('Bank transfer is already cancelled.', requestId);
      }
      const fromAcc = mockDb.bankAccounts.find((b) => b.id === trf.fromAccountId);
      const toAcc = mockDb.bankAccounts.find((b) => b.id === trf.toAccountId);
      if (fromAcc) fromAcc.ledgerBalance = (Number(fromAcc.ledgerBalance) + Number(trf.amount)).toFixed(2);
      if (toAcc) toAcc.ledgerBalance = (Number(toAcc.ledgerBalance) - Number(trf.amount)).toFixed(2);
      trf.status = 'void';
      return { data: { ...trf } };
    },
  });
  return res.data;
}

// ---------- Statement import (real: CSV file → preview → import) ----------

export interface StatementPreviewResult {
  headers: string[];
  mapping: Record<string, string> | null;
  mode: 'amount' | 'debit_credit' | null;
  totalRows: number;
  rows: Array<{
    rowNumber: number;
    date: string;
    description: string | null;
    reference: string | null;
    amount: string;
    balance: string | null;
  }>;
  errors: Array<{ rowNumber: number; message: string }>;
}

export interface StatementImportResult {
  statement: {
    id: string;
    bankAccountId: string;
    periodStart: string;
    periodEnd: string;
    openingBalance: string;
    closingBalance: string;
  };
  imported: number;
  skippedDuplicates: number;
  failedRows: number;
}

function csvFormData(file: File | Blob, fields: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.append('file', file, file instanceof File ? file.name : 'statement.csv');
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

export async function previewBankStatementCsv(file: File | Blob): Promise<StatementPreviewResult> {
  const res = await apiRequest<StatementPreviewResult, FormData>({
    method: 'POST',
    url: '/api/v1/bank/statements/preview',
    body: csvFormData(file),
  });
  return res.data;
}

export async function importBankStatementCsv(
  file: File | Blob,
  fields: {
    bankAccountId: string;
    mapping?: Record<string, number | string>;
    fileName?: string;
    periodStart?: string;
    periodEnd?: string;
    openingBalance?: string;
    closingBalance?: string;
  },
): Promise<StatementImportResult> {
  const formFields: Record<string, string> = { bankAccountId: fields.bankAccountId };
  if (fields.mapping) formFields.mapping = JSON.stringify(fields.mapping);
  if (fields.fileName) formFields.fileName = fields.fileName;
  if (fields.periodStart) formFields.periodStart = fields.periodStart;
  if (fields.periodEnd) formFields.periodEnd = fields.periodEnd;
  if (fields.openingBalance !== undefined) formFields.openingBalance = fields.openingBalance;
  if (fields.closingBalance !== undefined) formFields.closingBalance = fields.closingBalance;
  const res = await apiRequest<StatementImportResult, FormData>({
    method: 'POST',
    url: '/api/v1/bank/statements',
    body: csvFormData(file, formFields),
  });
  return res.data;
}

// Kept for the mock path: parsed-lines import used by the wizard when mocked.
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
        const net = newLines.reduce((s, l) => s + Number(l.amount), 0).toFixed(2);
        session = {
          id: `rec-${Date.now()}`,
          companyId,
          bankAccountId,
          bankAccountName: bank.name,
          statementDate: '2026-12-04',
          statementEndingBalance: (Number(bank.statementBalance) + Number(net)).toFixed(2),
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

// ---------- Reconciliations ----------

function recSummaryToSession(s: BackendRecSummary, bankAccountName = ''): ReconciliationSession {
  return {
    id: s.id,
    companyId: s.companyId,
    bankAccountId: s.bankAccountId,
    bankAccountName,
    statementDate: s.asOfDate,
    statementEndingBalance: s.statementBalance,
    openingClearedBalance: '0.00',
    status: s.status === 'completed' ? 'completed' : 'in_progress',
    completedAt: typeof s.completedAt === 'string' ? s.completedAt : undefined,
    completedBy: s.completedBy ?? undefined,
    statementLines: [],
    ledgerTransactions: [],
    apiClearedBalance: s.clearedBalance,
    apiDifference: s.difference,
  };
}

export async function listReconciliations(companyId: string): Promise<ReconciliationSession[]> {
  const res = await apiRequest<ReconciliationSession[], BackendRecSummary[]>({
    method: 'GET',
    url: '/api/v1/bank/reconciliations',
    mapResponse: (data) => (data as BackendRecSummary[]).map((s) => recSummaryToSession(s)),
    mockHandler: async () => {
      await mockDelay();
      return { data: mockDb.reconciliations.filter((r) => r.companyId === companyId) };
    },
  });
  return res.data;
}

export async function createReconciliation(input: {
  bankAccountId: string;
  statementId?: string;
  asOfDate: string;
  statementBalance: string;
}): Promise<ReconciliationSession> {
  const res = await apiRequest<ReconciliationSession, Record<string, unknown>>({
    method: 'POST',
    url: '/api/v1/bank/reconciliations',
    body: input,
    mapResponse: (data) => recSummaryToSession(data as unknown as BackendRecSummary),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'reconcile_bank', requestId);
      const bank = mockDb.bankAccounts.find((b) => b.id === input.bankAccountId);
      if (!bank) throwNotFound('BankAccount', input.bankAccountId, requestId);
      const created: ReconciliationSession = {
        id: `rec-${Date.now()}`,
        companyId: bank.companyId,
        bankAccountId: bank.id,
        bankAccountName: bank.name,
        statementDate: input.asOfDate,
        statementEndingBalance: input.statementBalance,
        openingClearedBalance: '0.00',
        status: 'in_progress',
        statementLines: [],
        ledgerTransactions: [],
      };
      mockDb.reconciliations.unshift(created);
      return { data: created };
    },
  });
  return res.data;
}

interface ReconReport {
  reconciliation: BackendRecSummary;
  reconciledItems: BackendReconItemView[];
  outstandingLines: BackendOutstandingLineView[];
}

async function fetchAllStatementLines(statementId: string): Promise<BankStatementLine[]> {
  const all: BankStatementLine[] = [];
  let cursor: string | null = null;
  do {
    const res: ApiResponse<BankStatementLine[]> = await apiRequest<BankStatementLine[], { cursor?: string }>({
      method: 'GET',
      url: `/api/v1/bank/statements/${statementId}/lines?limit=100` +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
      mapResponse: (data) => {
        const list = Array.isArray(data)
          ? (data as BackendStatementLineView[])
          : (data as { lines?: BackendStatementLineView[] }).lines ?? [];
        return list.map(statementLineViewToBankStatementLine);
      },
    });
    all.push(...res.data);
    cursor = (res as unknown as { meta?: { nextCursor?: string | null } }).meta?.nextCursor ?? null;
  } while (cursor);
  return all;
}

export async function getReconciliation(id: string): Promise<ReconciliationSession> {
  const res = await apiRequest<ReconciliationSession, BackendRecSummary>({
    method: 'GET',
    url: `/api/v1/bank/reconciliations/${id}`,
    mapResponse: (data) => recSummaryToSession(data as BackendRecSummary),
    mockHandler: async ({ companyId, requestId }) => {
      await mockDelay();
      const direct = mockDb.reconciliations.find(
        (r) => (r.id === id || r.bankAccountId === id) && r.companyId === companyId
      );
      if (direct) return { data: direct };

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

  // Real path: compose the workspace from summary + report + statement lines.
  if (!res.data.statementLines.length && res.data.apiDifference !== undefined) {
    try {
      const summary = res.data;
      const [reportRes, bankRes] = await Promise.all([
        apiRequest<ReconReport>({ method: 'GET', url: `/api/v1/bank/reconciliations/${id}/report` }),
        apiRequest<BankAccount>({
          method: 'GET',
          url: `/api/v1/bank-accounts/${summary.bankAccountId}`,
          mapResponse: (d) => bankAccountViewToBankAccount(d as BackendBankAccountView),
        }),
      ]);
      const report = reportRes.data;
      const bankName = bankRes.data?.name ?? '';
      const statementLines = report.reconciliation.statementId
        ? await fetchAllStatementLines(report.reconciliation.statementId)
        : [];
      const clearedLedger: LedgerTransactionForRecon[] = (report.reconciledItems ?? [])
        .map((item) => recItemToClearedLedgerTx(item, summary.bankAccountId))
        .filter((t): t is LedgerTransactionForRecon => t !== null);
      const outstanding: LedgerTransactionForRecon[] = (report.outstandingLines ?? []).map((l) => ({
        ...outstandingLineToLedgerTx(l),
        bankAccountId: summary.bankAccountId,
      }));
      return {
        ...summary,
        bankAccountName: bankName,
        statementLines,
        ledgerTransactions: [...clearedLedger, ...outstanding],
      };
    } catch {
      // Fall through with summary-only session if detail fetch fails.
    }
  }
  return res.data;
}

export async function getReconciliationSuggestions(
  sessionId: string,
  autoApply = false,
): Promise<{ suggestions: unknown[]; applied: number }> {
  const res = await apiRequest<{ suggestions: unknown[]; applied: number }>({
    method: 'GET',
    url: `/api/v1/bank/reconciliations/${sessionId}/suggestions${autoApply ? '?autoApply=true' : ''}`,
  });
  return res.data;
}

export async function matchReconciliationLines(
  sessionId: string,
  statementLineId: string,
  ledgerTxId: string
): Promise<ReconciliationSession> {
  const res = await apiRequest<ReconciliationSession, Record<string, unknown>>({
    method: 'POST',
    url: `/api/v1/bank/reconciliations/${sessionId}/match`,
    body: { statementLineId, journalLineId: ledgerTxId },
    mapResponse: (data) => recSummaryToSession(data as BackendRecSummary),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'reconcile_bank', requestId);
      const session = mockDb.reconciliations.find((r) => r.id === sessionId);
      if (!session) throwNotFound('ReconciliationSession', sessionId, requestId);
      const st = session.statementLines.find((s) => s.id === statementLineId);
      const lt = session.ledgerTransactions.find((l) => l.id === ledgerTxId);
      if (!st || !lt) throwNotFound('Line', statementLineId, requestId);
      st.cleared = true;
      st.matchedLedgerTxId = lt.id;
      lt.cleared = true;
      lt.matchedStatementLineId = st.id;
      return { data: { ...session } };
    },
  });
  return res.data;
}

export async function unmatchReconciliationItem(
  sessionId: string,
  reconItemId: string
): Promise<ReconciliationSession> {
  const res = await apiRequest<ReconciliationSession>({
    method: 'DELETE',
    url: `/api/v1/bank/reconciliations/${sessionId}/match/${reconItemId}`,
    mapResponse: (data) => recSummaryToSession(data as BackendRecSummary),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'reconcile_bank', requestId);
      const session = mockDb.reconciliations.find((r) => r.id === sessionId);
      if (!session) throwNotFound('ReconciliationSession', sessionId, requestId);
      for (const st of session.statementLines) {
        if (st.matchedLedgerTxId) {
          st.cleared = false;
          st.matchedLedgerTxId = undefined;
        }
      }
      for (const lt of session.ledgerTransactions) {
        lt.cleared = false;
        lt.matchedStatementLineId = undefined;
      }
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
  const res = await apiRequest<ReconciliationSession, Record<string, unknown>>({
    method: 'POST',
    url: `/api/v1/bank/reconciliations/${sessionId}/adjustments`,
    body: { statementLineId, description },
    mapResponse: (data) => recSummaryToSession(data as BackendRecSummary),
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
    url: `/api/v1/bank/reconciliations/${sessionId}/complete`,
    mapResponse: (data) => recSummaryToSession(data as BackendRecSummary),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'reconcile_bank', requestId);
      const session = mockDb.reconciliations.find((r) => r.id === sessionId);
      if (!session) throwNotFound('ReconciliationSession', sessionId, requestId);
      const clearedSum = session.statementLines.filter((l) => l.cleared).reduce((s, l) => s + Number(l.amount), 0).toFixed(2);
      const clearedBalance = (Number(session.openingClearedBalance) + Number(clearedSum)).toFixed(2);
      const diff = (Number(session.statementEndingBalance) - Number(clearedBalance)).toFixed(2);
      if (Number(diff) !== 0) {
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
