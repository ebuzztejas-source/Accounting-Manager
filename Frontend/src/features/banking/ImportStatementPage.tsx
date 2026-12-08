import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, Upload } from 'lucide-react';
import {
  createReconciliation,
  importBankStatementCsv,
  importBankStatementLines,
  listBankAccounts,
  previewBankStatementCsv,
  type StatementPreviewResult,
} from '../../api/banking';
import { isModuleMocked } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { Stepper } from '../../components/Stepper';
import { useToast } from '../../components/Toast';
import { parseCsv } from '../../lib/csv';
import { parseMoneyInput } from '../../lib/money';

const SAMPLE_CSV = `Date,Description,Reference,Debit,Credit
2026-12-01,TISS CR MWAUWASA IPC-21,BOT-918201,,14500000.00
2026-12-02,EFT DR TWIGA CEMENT PLC,TWG-55812,6800000.00,
2026-12-03,CRDB SMS & ACCOUNT CHARGE,CHG-DEC01,25000.00,`;

export function ImportStatementPage() {
  const { companyId } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [step, setStep] = useState<'upload' | 'map' | 'confirm'>('upload');
  const [bankAccountId, setBankAccountId] = useState('');
  const [csvText, setCsvText] = useState('');
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<StatementPreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  // Real backend flow: CSV file → /bank/statements/preview → /bank/statements → reconciliation.
  // Mock flow keeps the parsed-lines import.
  const realBankFlow = !isModuleMocked('bank');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<string[][]>([]);

  const [dateCol, setDateCol] = useState(0);
  const [descCol, setDescCol] = useState(1);
  const [refCol, setRefCol] = useState(2);
  const [debitCol, setDebitCol] = useState(3);
  const [creditCol, setCreditCol] = useState(4);
  const [openingBalance, setOpeningBalance] = useState('');
  const [closingBalance, setClosingBalance] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: banks = [] } = useQuery({
    queryKey: ['bank-accounts', companyId],
    queryFn: () => listBankAccounts(companyId || 'comp-mlima'),
    enabled: !!companyId,
  });

  useEffect(() => {
    if (banks.length > 0 && !bankAccountId) {
      setBankAccountId(banks[0].id);
    }
  }, [banks, bankAccountId]);

  const loadCsvContent = (text: string, file: File | null = null) => {
    const parsed = parseCsv(text);
    setCsvText(text);
    setCsvFile(file);
    setHeaders(parsed.headers);
    setRawRows(parsed.rows);
    if (parsed.headers.length >= 4) {
      setStep('map');
      if (realBankFlow) void runServerPreview(file ?? new File([text], 'statement.csv', { type: 'text/csv' }));
    }
  };

  const handleFile = (file: File | undefined | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') loadCsvContent(reader.result, file);
    };
    reader.readAsText(file);
  };

  const runServerPreview = async (file: File | Blob) => {
    setPreviewLoading(true);
    setError(null);
    try {
      setPreview(await previewBankStatementCsv(file));
    } catch (err) {
      setPreview(null);
      setError(err);
    } finally {
      setPreviewLoading(false);
    }
  };

  const mappedLines = rawRows.map((row) => {
    const debitVal = parseMoneyInput(row[debitCol] ?? '0');
    const creditVal = parseMoneyInput(row[creditCol] ?? '0');
    const amount = Number(creditVal) > 0 ? creditVal : Number(debitVal) > 0 ? `-${debitVal}` : '0.00';
    return {
      date: row[dateCol] ?? '2026-12-04',
      description: row[descCol] ?? 'Bank line',
      reference: row[refCol] ?? '',
      amount,
    };
  });

  const handleConfirmImport = async () => {
    if (!companyId || !bankAccountId) return;
    setSaving(true);
    setError(null);
    try {
      if (realBankFlow) {
        const file = csvFile ?? new File([csvText], 'statement.csv', { type: 'text/csv' });
        const result = await importBankStatementCsv(file, {
          bankAccountId,
          fileName: file.name,
          mapping: {
            date: dateCol,
            description: descCol,
            reference: refCol,
            debit: debitCol,
            credit: creditCol,
          },
          openingBalance: openingBalance || undefined,
          closingBalance: closingBalance || undefined,
        });
        const rec = await createReconciliation({
          bankAccountId,
          statementId: result.statement.id,
          asOfDate: result.statement.periodEnd,
          statementBalance: result.statement.closingBalance,
        });
        await qc.invalidateQueries({ queryKey: ['reconciliations'] });
        pushToast({
          title: 'Statement imported',
          message: `${result.imported} imported · ${result.skippedDuplicates} duplicates skipped · ${result.failedRows} bad rows`,
          variant: result.failedRows > 0 ? 'warning' : 'success',
        });
        navigate(`/banking/reconcile/${rec.id}`);
        return;
      }
      const session = await importBankStatementLines(companyId, bankAccountId, mappedLines);
      await qc.invalidateQueries({ queryKey: ['reconciliations'] });
      pushToast({
        title: 'Statement imported',
        message: `${mappedLines.length} lines loaded into reconciliation`,
        variant: 'success',
      });
      navigate(`/banking/reconcile/${session.id}`);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Import Bank Statement"
        subtitle="3-step CSV import wizard for CRDB, NMB, or Stanbic statements"
        backTo="/banking/accounts"
        backLabel="Back to Bank Accounts"
      />

      <div className="card-surface p-4 mb-5">
        <Stepper
          currentStepId={step}
          steps={[
            { id: 'upload', label: '1. Upload CSV', caption: 'Choose account & file' },
            { id: 'map', label: '2. Map Columns', caption: 'Verify preview rows' },
            { id: 'confirm', label: '3. Confirm Import', caption: 'Stage for reconciliation' },
          ]}
        />
      </div>

      {error ? <ErrorBanner error={error} className="mb-4" /> : null}

      {step === 'upload' && (
        <div className="card-surface p-5 space-y-4 max-w-2xl">
          <div>
            <label htmlFor="imp-bank" className="block text-xs font-medium text-[#0F172A] mb-1">
              Target Bank Account
            </label>
            <select
              id="imp-bank"
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            >
              {banks.map((b) => (
                <option key={b.id} value={b.id}>{b.name} ({b.accountNumber})</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="imp-opening" className="block text-xs font-medium text-[#0F172A] mb-1">
                Opening Balance <span className="text-[#64748B] font-normal">(optional)</span>
              </label>
              <input
                id="imp-opening"
                type="text"
                inputMode="decimal"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                placeholder="Auto: last reconciled balance"
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
            <div>
              <label htmlFor="imp-closing" className="block text-xs font-medium text-[#0F172A] mb-1">
                Closing Balance <span className="text-[#64748B] font-normal">(optional)</span>
              </label>
              <input
                id="imp-closing"
                type="text"
                inputMode="decimal"
                value={closingBalance}
                onChange={(e) => setClosingBalance(e.target.value)}
                placeholder="Auto: opening + statement lines"
                className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
              />
            </div>
          </div>
          <p className="text-[11px] text-[#64748B] -mt-2">
            Leave blank to auto-calculate. Enter the real balances from your bank statement to reconcile against them.
          </p>

          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`border-2 border-dashed rounded-[6px] p-6 text-center cursor-pointer transition-colors ${
              dragging ? 'border-[#0F766E] bg-[#F0FDFA]' : 'border-[#CBD5E1] bg-slate-50/70 hover:border-[#0F766E] hover:bg-[#F8FAFC]'
            }`}
          >
            <Upload className="w-6 h-6 text-[#64748B] mx-auto mb-2" />
            <div className="text-sm font-medium text-[#0F172A] mb-1">
              {dragging ? 'Drop the CSV here' : 'Drag & drop your bank CSV here, or'}
            </div>
            {!dragging && (
              <div className="text-xs font-medium text-[#1E5AA8] hover:underline mb-1">
                click to browse files
              </div>
            )}
            <div className="text-[11px] text-[#64748B]">.csv files only</div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                handleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div className="mt-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  loadCsvContent(SAMPLE_CSV);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E5AA8] hover:underline"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Load sample CRDB CSV statement
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="imp-paste" className="block text-xs font-medium text-[#0F172A] mb-1">
              Or paste CSV text directly
            </label>
            <textarea
              id="imp-paste"
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Date,Description,Reference,Debit,Credit"
              className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] rounded-[6px]"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={!csvText.trim()}
              onClick={() => loadCsvContent(csvText)}
              className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-50"
            >
              Next: Map Columns
            </button>
          </div>
        </div>
      )}

      {step === 'map' && (
        <div className="space-y-4">
          {realBankFlow && (
            <div className="card-surface p-3 text-xs">
              {previewLoading ? (
                <span className="text-[#64748B]">Checking file with server preview…</span>
              ) : preview ? (
                <span className={preview.errors.length > 0 ? 'text-[#B45309]' : 'text-[#15803D]'}>
                  Server preview: {preview.totalRows} rows
                  {preview.errors.length > 0 &&
                    ` · ${preview.errors.length} row(s) failed: ${preview.errors
                      .slice(0, 3)
                      .map((er) => `row ${er.rowNumber}`)
                      .join(', ')}${preview.errors.length > 3 ? '…' : ''}`}
                </span>
              ) : (
                <span className="text-[#64748B]">Server preview unavailable — import will validate on upload.</span>
              )}
            </div>
          )}
          <div className="card-surface p-4 grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { label: 'Date Column', val: dateCol, set: setDateCol },
              { label: 'Description Column', val: descCol, set: setDescCol },
              { label: 'Reference Column', val: refCol, set: setRefCol },
              { label: 'Debit (Out) Column', val: debitCol, set: setDebitCol },
              { label: 'Credit (In) Column', val: creditCol, set: setCreditCol },
            ].map((m) => (
              <div key={m.label}>
                <label className="block text-xs font-medium text-[#0F172A] mb-1">{m.label}</label>
                <select
                  value={m.val}
                  onChange={(e) => m.set(Number(e.target.value))}
                  className="w-full h-9 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
                >
                  {headers.map((h, i) => (
                    <option key={i} value={i}>{h}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="card-surface overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-[#E2E8F0] text-xs font-semibold text-[#0F172A]">
              Mapped Preview ({mappedLines.length} rows)
            </div>
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                <tr>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Date</th>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Description</th>
                  <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Reference</th>
                  <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Net Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {mappedLines.map((l, idx) => (
                  <tr key={idx} className="h-[40px]">
                    <td className="px-3.5 py-2 tabular-nums">{l.date}</td>
                    <td className="px-3.5 py-2">{l.description}</td>
                    <td className="px-3.5 py-2 font-mono text-xs text-[#64748B]">{l.reference}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums font-medium">{l.amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-between">
            <button type="button" onClick={() => setStep('upload')} className="px-4 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Back
            </button>
            <button type="button" onClick={() => setStep('confirm')} className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px]">
              Next: Review & Confirm
            </button>
          </div>
        </div>
      )}

      {step === 'confirm' && (
        <div className="card-surface p-5 max-w-xl space-y-4">
          <h2 className="text-base font-semibold text-[#0F172A]">Confirm Statement Import</h2>
          <p className="text-sm text-[#64748B]">
            Ready to import <strong className="text-[#0F172A]">{mappedLines.length}</strong> statement lines into{' '}
            <strong className="text-[#0F172A]">{banks.find((b) => b.id === bankAccountId)?.name}</strong>.
          </p>
          <div className="flex justify-between pt-2">
            <button type="button" onClick={() => setStep('map')} className="px-4 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Back
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleConfirmImport}
              className="px-4 py-2 text-sm font-medium text-white bg-[#15803D] hover:bg-green-800 rounded-[6px]"
            >
              {saving ? 'Importing...' : 'Confirm & Open Reconciliation'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
