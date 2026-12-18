import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { listAccounts } from '../../api/accounting';
import { createContact, listContacts } from '../../api/contacts';
import { importBillDraft } from '../../api/purchases';
import { listProjectSites, listProjects } from '../../api/projects';
import type { Account, Contact, Project, Site } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ErrorBanner } from '../../components/ErrorBanner';
import { PageHeader } from '../../components/PageHeader';
import { Stepper } from '../../components/Stepper';
import { useToast } from '../../components/Toast';
import { parseCsv } from '../../lib/csv';
import { parseMoneyInput } from '../../lib/money';

const SAMPLE_CSV = `Supplier,Bill No,Bill Date,Due Date,Description,Quantity,Unit Price,Tax Rate %,Project,Site,Expense Account
Majani Hardware Supplies,MHS-INV-1042,2026-12-03,2026-12-17,Cement 50kg bags,200,45000,18,Testing Bagamoyo Project,Main Site,5100
Sample Supplier Ltd,SUP-778,05/12/2026,19/12/2026,Site safety gear,1,1200000,18,,,`;

type BillColumnRole =
  | 'supplier'
  | 'billNo'
  | 'billDate'
  | 'dueDate'
  | 'description'
  | 'quantity'
  | 'unitPrice'
  | 'taxRate'
  | 'project'
  | 'site'
  | 'expenseAccount'
  | 'notes';

const COLUMN_ROLES: { key: BillColumnRole; label: string; required?: boolean }[] = [
  { key: 'supplier', label: 'Supplier', required: true },
  { key: 'billNo', label: 'Supplier Bill No' },
  { key: 'billDate', label: 'Bill Date', required: true },
  { key: 'dueDate', label: 'Due Date' },
  { key: 'description', label: 'Description', required: true },
  { key: 'quantity', label: 'Quantity' },
  { key: 'unitPrice', label: 'Unit Price', required: true },
  { key: 'taxRate', label: 'Tax Rate %' },
  { key: 'project', label: 'Project' },
  { key: 'site', label: 'Site' },
  { key: 'expenseAccount', label: 'Expense Account' },
  { key: 'notes', label: 'Notes' },
];

const UNMAPPED = -1;

const ROLE_PATTERNS: Record<BillColumnRole, RegExp> = {
  supplier: /supplier|vendor|billed by|payee|sold by/,
  billNo: /bill\s*(no|number|num|#)|invoice\s*(no|number|num|#)|supplier\s*(bill|invoice|ref)|reference|eft\s*ref/,
  billDate: /bill.*date|invoice.*date|document.*date|^date$|bill date/,
  dueDate: /due.*date|payment.*date/,
  description: /desc|item|particulars|details|narrative|product|service/,
  quantity: /qty|quantity|units|amount\s*qty/,
  unitPrice: /unit\s*price|unit\s*cost|price|^amount$|rate\s*per/,
  taxRate: /tax|vat/,
  project: /project|contract|job\s*(no|name|ref)/,
  site: /site|location/,
  expenseAccount: /account|ledger|expense\s*acc/,
  notes: /note|remark|comment/,
};

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function guessMapping(headers: string[]): Record<BillColumnRole, number> {
  const mapping = Object.fromEntries(
    COLUMN_ROLES.map((r) => [r.key, UNMAPPED]),
  ) as Record<BillColumnRole, number>;
  const used = new Set<number>();
  // Most specific roles first so generic headers don't steal columns.
  const order: BillColumnRole[] = [
    'dueDate',
    'billDate',
    'billNo',
    'supplier',
    'quantity',
    'unitPrice',
    'taxRate',
    'description',
    'project',
    'site',
    'expenseAccount',
    'notes',
  ];
  for (const role of order) {
    const pattern = ROLE_PATTERNS[role];
    for (let i = 0; i < headers.length; i += 1) {
      if (used.has(i)) continue;
      if (pattern.test(normalizeHeader(headers[i] ?? ''))) {
        mapping[role] = i;
        used.add(i);
        break;
      }
    }
  }
  return mapping;
}

function cell(row: string[], index: number): string {
  return index >= 0 && index < row.length ? (row[index] ?? '').trim() : '';
}

const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/;
const dmyDate = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/;

export function parseImportDate(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  let year: number, month: number, day: number;
  const iso = isoDate.exec(text);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const dmy = dmyDate.exec(text);
    if (!dmy) return null;
    day = Number(dmy[1]);
    month = Number(dmy[2]);
    year = Number(dmy[3]);
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function norm(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

interface ResolvedRow {
  rowNumber: number;
  contactId?: string;
  supplierBillNo?: string;
  projectId?: string;
  siteId?: string;
  billDate?: string;
  dueDate?: string;
  notes?: string;
  expenseAccountId?: string;
  description?: string;
  quantity?: string;
  unitPrice?: string;
  taxRate?: string;
  error?: string;
}

interface ImportResult {
  rowNumber: number;
  ok: boolean;
  label: string;
  billNumber?: string;
  error?: string;
  /** Row already imported by a previous run — not recreated. */
  skipped?: boolean;
}

export function ImportBillsPage() {
  const { companyId } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<'upload' | 'map' | 'result'>('upload');
  const [csvText, setCsvText] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<BillColumnRole, number>>(
    () => guessMapping([]),
  );
  const [autoCreateSuppliers, setAutoCreateSuppliers] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<ImportResult[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  const suppliersQuery = useQuery({
    queryKey: ['import-bills-suppliers', companyId],
    queryFn: async () => {
      const all: Contact[] = [];
      let cursor: string | null = null;
      do {
        const res = await listContacts({ companyId: companyId || '', type: 'supplier', limit: 100, cursor });
        all.push(...res.items);
        cursor = res.meta.nextCursor ?? null;
      } while (cursor);
      return all;
    },
    enabled: !!companyId && step !== 'upload',
  });
  const suppliers = suppliersQuery.data ?? [];

  const projectsQuery = useQuery({
    queryKey: [companyId, 'projects', 'import-bills'],
    queryFn: () => listProjects(companyId || '', undefined, undefined),
    enabled: !!companyId && step !== 'upload',
  });
  const projects = projectsQuery.data ?? [];

  const accountsQuery = useQuery({
    queryKey: ['import-bills-accounts', companyId],
    queryFn: () => listAccounts(companyId || '', { active: true, limit: 100 }),
    enabled: !!companyId && step !== 'upload',
  });
  const expenseAccounts = useMemo(
    () => (accountsQuery.data ?? []).filter((a: Account) => a.type === 'expense'),
    [accountsQuery.data],
  );

  const loadCsvContent = (text: string) => {
    const parsed = parseCsv(text);
    setCsvText(text);
    setHeaders(parsed.headers);
    setRawRows(parsed.rows);
    setMapping(guessMapping(parsed.headers));
    setResults(null);
    setError(null);
    if (parsed.headers.length > 0) setStep('map');
  };

  const handleFile = (file: File | undefined | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') loadCsvContent(reader.result);
    };
    reader.readAsText(file);
  };

  const mappedPreview = useMemo(
    () =>
      rawRows.map((row, i) => ({
        rowNumber: i + 2,
        supplier: cell(row, mapping.supplier),
        billNo: cell(row, mapping.billNo),
        billDate: cell(row, mapping.billDate),
        description: cell(row, mapping.description),
        quantity: cell(row, mapping.quantity) || '1',
        unitPrice: cell(row, mapping.unitPrice),
        project: cell(row, mapping.project),
        site: cell(row, mapping.site),
      })),
    [rawRows, mapping],
  );

  const requiredMapped =
    mapping.supplier >= 0 && mapping.billDate >= 0 && mapping.description >= 0 && mapping.unitPrice >= 0;

  const findSupplier = (name: string): Contact | undefined => {
    const n = norm(name);
    if (!n) return undefined;
    const exact = suppliers.find((c) => norm(c.name) === n);
    if (exact) return exact;
    const partial = suppliers.filter((c) => norm(c.name).includes(n) || n.includes(norm(c.name)));
    return partial.length === 1 ? partial[0] : undefined;
  };

  const findProject = (value: string): Project | undefined => {
    const n = norm(value);
    if (!n) return undefined;
    return projects.find((p) => norm(p.code) === n || norm(p.name) === n)
      ?? projects.find((p) => norm(p.name).includes(n) || n.includes(norm(p.name)));
  };

  const findAccount = (value: string): Account | undefined => {
    const n = norm(value);
    if (!n) return undefined;
    return expenseAccounts.find((a) => norm(a.code) === n || norm(a.name) === n)
      ?? expenseAccounts.find((a) => norm(a.name).includes(n));
  };

  const resolveRows = async (): Promise<ResolvedRow[]> => {
    const siteCache = new Map<string, Site[]>();
    const createdContacts = new Map<string, string>();
    const out: ResolvedRow[] = [];
    for (let i = 0; i < rawRows.length; i += 1) {
      const row = rawRows[i]!;
      const rowNumber = i + 2;
      const resolved: ResolvedRow = { rowNumber };
      const fail = (msg: string) => {
        resolved.error = msg;
        out.push(resolved);
      };

      const supplierName = cell(row, mapping.supplier);
      if (!supplierName) {
        fail('Supplier is missing.');
        continue;
      }
      let supplier = findSupplier(supplierName);
      if (!supplier) {
        const key = norm(supplierName);
        const createdId = createdContacts.get(key);
        if (createdId) {
          supplier = { id: createdId } as Contact;
        } else if (autoCreateSuppliers && companyId) {
          try {
            const created = await createContact(companyId, {
              type: 'supplier',
              name: supplierName,
              tin: '',
              vrn: '',
              phone: '',
              email: '',
              address: '',
              creditLimit: '0.00',
            });
            createdContacts.set(key, created.contact.id);
            suppliers.push(created.contact);
            supplier = created.contact;
          } catch (err) {
            fail(`Supplier "${supplierName}" could not be created: ${err instanceof Error ? err.message : 'unknown error'}`);
            continue;
          }
        }
      }
      if (!supplier) {
        fail(`Supplier "${supplierName}" was not found. Create the contact first or enable auto-create.`);
        continue;
      }
      resolved.contactId = supplier.id;

      const billDateRaw = cell(row, mapping.billDate);
      const billDate = parseImportDate(billDateRaw) ?? (billDateRaw ? null : new Date().toISOString().slice(0, 10));
      if (!billDate) {
        fail(`Bill date "${billDateRaw}" could not be parsed.`);
        continue;
      }
      resolved.billDate = billDate;
      const dueRaw = cell(row, mapping.dueDate);
      if (dueRaw) {
        const due = parseImportDate(dueRaw);
        if (!due) {
          fail(`Due date "${dueRaw}" could not be parsed.`);
          continue;
        }
        if (due < billDate) {
          fail('Due date is before the bill date.');
          continue;
        }
        resolved.dueDate = due;
      }

      const description = cell(row, mapping.description);
      if (!description) {
        fail('Description is missing.');
        continue;
      }
      resolved.description = description;

      const qtyRaw = cell(row, mapping.quantity) || '1';
      const qty = Number(parseMoneyInput(qtyRaw));
      if (!Number.isFinite(qty) || qty <= 0) {
        fail(`Quantity "${qtyRaw}" is not a positive number.`);
        continue;
      }
      resolved.quantity = String(qty);

      const priceRaw = cell(row, mapping.unitPrice);
      const price = Number(parseMoneyInput(priceRaw));
      if (!priceRaw || !Number.isFinite(price) || price < 0) {
        fail(`Unit price "${priceRaw}" is not a valid amount.`);
        continue;
      }
      resolved.unitPrice = parseMoneyInput(priceRaw);

      const taxRaw = cell(row, mapping.taxRate);
      const tax = taxRaw === '' ? 18 : Number(parseMoneyInput(taxRaw));
      if (!Number.isFinite(tax) || tax < 0 || tax > 100) {
        fail(`Tax rate "${taxRaw}" must be between 0 and 100.`);
        continue;
      }
      resolved.taxRate = String(tax);

      resolved.supplierBillNo = cell(row, mapping.billNo) || undefined;
      resolved.notes = cell(row, mapping.notes) || undefined;

      const projectName = cell(row, mapping.project);
      if (projectName) {
        const project = findProject(projectName);
        if (!project) {
          fail(`Project "${projectName}" was not found.`);
          continue;
        }
        resolved.projectId = project.id;
        const siteName = cell(row, mapping.site);
        if (siteName) {
          let sites = siteCache.get(project.id);
          if (!sites) {
            sites = await listProjectSites(project.id);
            siteCache.set(project.id, sites);
          }
          const site = sites.find((s) => norm(s.name) === norm(siteName))
            ?? sites.find((s) => norm(s.name).includes(norm(siteName)));
          if (!site) {
            fail(`Site "${siteName}" was not found in project "${project.name}".`);
            continue;
          }
          resolved.siteId = site.id;
        }
      } else {
        const siteName = cell(row, mapping.site);
        if (siteName) {
          fail('A site was given but no project — sites belong to projects.');
          continue;
        }
      }

      const accountName = cell(row, mapping.expenseAccount);
      if (accountName) {
        const account = findAccount(accountName);
        if (!account) {
          fail(`Expense account "${accountName}" was not found.`);
          continue;
        }
        resolved.expenseAccountId = account.id;
      }

      out.push(resolved);
    }
    return out;
  };

  const handleImport = async () => {
    if (!companyId || importing) return;
    setImporting(true);
    setError(null);
    // Re-runs must not duplicate drafts: rows that already imported successfully
    // are carried over as skipped; only failed/unprocessed rows are attempted.
    const prevOk = new Map(
      (results ?? []).filter((r) => r.ok && !r.skipped).map((r) => [r.rowNumber, r]),
    );
    setResults(null);
    try {
      const rows = await resolveRows();
      const valid = rows.filter((r) => !r.error && !prevOk.has(r.rowNumber));
      setProgress({ done: 0, total: valid.length });
      const outcome: ImportResult[] = [];
      let done = 0;
      for (const row of rows) {
        const prev = prevOk.get(row.rowNumber);
        if (prev) {
          outcome.push({ ...prev, skipped: true });
          continue;
        }
        if (row.error) {
          outcome.push({
            rowNumber: row.rowNumber,
            ok: false,
            label: cell(rawRows[row.rowNumber - 2] ?? [], mapping.supplier) || `Row ${row.rowNumber}`,
            error: row.error,
          });
          continue;
        }
        try {
          const bill = await importBillDraft({
            contactId: row.contactId!,
            supplierBillNo: row.supplierBillNo,
            projectId: row.projectId,
            siteId: row.siteId,
            billDate: row.billDate!,
            dueDate: row.dueDate,
            notes: row.notes,
            expenseAccountId: row.expenseAccountId,
            description: row.description!,
            quantity: row.quantity!,
            unitPrice: row.unitPrice!,
            taxRate: row.taxRate!,
          });
          outcome.push({
            rowNumber: row.rowNumber,
            ok: true,
            label: row.supplierBillNo || row.description || `Row ${row.rowNumber}`,
            billNumber: bill.number,
          });
        } catch (err) {
          outcome.push({
            rowNumber: row.rowNumber,
            ok: false,
            label: row.supplierBillNo || row.description || `Row ${row.rowNumber}`,
            error: err instanceof Error ? err.message : 'Import failed.',
          });
        }
        done += 1;
        setProgress({ done, total: valid.length });
      }
      setResults(outcome);
      const created = outcome.filter((r) => r.ok && !r.skipped).length;
      const skipped = outcome.filter((r) => r.skipped).length;
      const failed = outcome.length - created - skipped;
      if (created > 0) {
        void queryClient.invalidateQueries({ queryKey: ['bills'] });
      }
      pushToast({
        title: 'Bill import finished',
        message: `${created} draft bill${created === 1 ? '' : 's'} created${skipped ? ` · ${skipped} already imported` : ''}${failed ? ` · ${failed} row${failed === 1 ? '' : 's'} failed` : ''}`,
        variant: failed ? 'warning' : 'success',
      });
      setStep('result');
    } catch (err) {
      setError(err);
    } finally {
      setImporting(false);
    }
  };

  const createdCount = results?.filter((r) => r.ok && !r.skipped).length ?? 0;
  const skippedCount = results?.filter((r) => r.skipped).length ?? 0;

  return (
    <div>
      <PageHeader
        title="Import Supplier Bills"
        subtitle="Load bills from a CSV export — each row becomes a draft bill you can review and post"
        backTo="/purchases/bills"
        backLabel="Back to Bills"
      />

      <div className="card-surface p-4 mb-5">
        <Stepper
          currentStepId={step}
          steps={[
            { id: 'upload', label: '1. Upload CSV', caption: 'Choose the file' },
            { id: 'map', label: '2. Map Columns', caption: 'Match columns & preview' },
            { id: 'result', label: '3. Import', caption: 'Create draft bills' },
          ]}
        />
      </div>

      {error ? <ErrorBanner error={error} className="mb-4" /> : null}

      {step === 'upload' && (
        <div className="card-surface p-5 space-y-4 max-w-2xl">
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
              {dragging ? 'Drop the CSV here' : 'Drag & drop your bills CSV here, or'}
            </div>
            {!dragging && (
              <div className="text-xs font-medium text-[#1E5AA8] hover:underline mb-1">click to browse files</div>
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
                Load sample bills CSV
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="imp-bills-paste" className="block text-xs font-medium text-[#0F172A] mb-1">
              Or paste CSV text directly
            </label>
            <textarea
              id="imp-bills-paste"
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Supplier,Bill No,Bill Date,Description,Unit Price"
              className="w-full px-3 py-2 text-xs font-mono border border-[#E2E8F0] rounded-[6px]"
            />
          </div>

          <div className="rounded-[6px] border border-[#E2E8F0] bg-slate-50/60 p-3 text-[11px] text-[#64748B] leading-relaxed">
            <strong className="text-[#0F172A]">Expected columns:</strong> Supplier, Bill No (optional), Bill Date,
            Due Date (optional), Description, Quantity (default 1), Unit Price, Tax Rate % (default 18),
            Project, Site, Expense Account and Notes (all optional except Supplier, Bill Date, Description and
            Unit Price). Dates accept YYYY-MM-DD or DD/MM/YYYY. Supplier names must match an existing supplier
            contact — unmatched rows are reported, not guessed.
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
          <div className="card-surface p-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
              {COLUMN_ROLES.map((role) => (
                <div key={role.key}>
                  <label className="block text-xs font-medium text-[#0F172A] mb-1">
                    {role.label}
                    {role.required ? <span className="text-[#B91C1C]"> *</span> : null}
                  </label>
                  <select
                    value={mapping[role.key]}
                    onChange={(e) =>
                      setMapping((m) => ({ ...m, [role.key]: Number(e.target.value) }))
                    }
                    className="w-full h-9 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
                  >
                    <option value={UNMAPPED}>— not mapped —</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>{h}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <label className="mt-3 flex items-center gap-2 text-xs text-[#0F172A]">
              <input
                type="checkbox"
                checked={autoCreateSuppliers}
                onChange={(e) => setAutoCreateSuppliers(e.target.checked)}
                className="w-3.5 h-3.5"
              />
              Auto-create missing suppliers as new contacts
            </label>
            {!requiredMapped ? (
              <p className="mt-2 text-xs text-[#B91C1C]">
                Map at least Supplier, Bill Date, Description and Unit Price to continue.
              </p>
            ) : null}
          </div>

          <div className="card-surface overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-[#E2E8F0] text-xs font-semibold text-[#0F172A]">
              Preview ({mappedPreview.length} rows)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                  <tr>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Row</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Supplier</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Bill No</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Date</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Description</th>
                    <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Qty</th>
                    <th scope="col" className="px-3.5 py-2 text-right text-xs font-semibold text-[#64748B]">Unit Price</th>
                    <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Project / Site</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {mappedPreview.slice(0, 50).map((r) => (
                    <tr key={r.rowNumber} className="h-[40px]">
                      <td className="px-3.5 py-2 tabular-nums text-[#64748B]">{r.rowNumber}</td>
                      <td className="px-3.5 py-2">{r.supplier || '—'}</td>
                      <td className="px-3.5 py-2 font-mono text-xs text-[#64748B]">{r.billNo || '—'}</td>
                      <td className="px-3.5 py-2 tabular-nums whitespace-nowrap">{r.billDate || 'today'}</td>
                      <td className="px-3.5 py-2 truncate max-w-[220px]">{r.description || '—'}</td>
                      <td className="px-3.5 py-2 text-right tabular-nums">{r.quantity}</td>
                      <td className="px-3.5 py-2 text-right tabular-nums">{r.unitPrice || '—'}</td>
                      <td className="px-3.5 py-2 text-xs text-[#64748B]">
                        {[r.project, r.site].filter(Boolean).join(' / ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {mappedPreview.length > 50 ? (
                <div className="px-4 py-2 text-[11px] text-[#64748B] border-t border-[#E2E8F0]">
                  Showing first 50 of {mappedPreview.length} rows.
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex justify-between">
            <button type="button" onClick={() => setStep('upload')} className="px-4 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
              Back
            </button>
            <button
              type="button"
              disabled={!requiredMapped || rawRows.length === 0}
              onClick={() => setStep('result')}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px] disabled:opacity-50"
            >
              Review & Import
            </button>
          </div>
        </div>
      )}

      {step === 'result' && (
        <div className="space-y-4">
          <div className="card-surface p-5 max-w-xl space-y-4">
            <h2 className="text-base font-semibold text-[#0F172A]">Import {rawRows.length} bill rows</h2>
            <p className="text-sm text-[#64748B]">
              Each valid row becomes a <strong className="text-[#0F172A]">draft bill</strong> — review and post them
              from the Bills list. Rows with errors are skipped and reported.
            </p>
            {importing ? (
              <div className="text-sm text-[#64748B]">
                Importing… {progress.done} of {progress.total} bills created
              </div>
            ) : null}
            <div className="flex justify-between pt-2">
              <button
                type="button"
                disabled={importing}
                onClick={() => setStep('map')}
                className="px-4 py-2 text-sm border border-[#E2E8F0] rounded-[6px] disabled:opacity-50"
              >
                Back
              </button>
              <button
                type="button"
                disabled={importing || rawRows.length === 0}
                onClick={() => void handleImport()}
                className="px-4 py-2 text-sm font-medium text-white bg-[#15803D] hover:bg-green-800 rounded-[6px] disabled:opacity-50"
              >
                {importing ? 'Importing…' : results ? 'Re-run Import' : `Import ${rawRows.length} Rows`}
              </button>
            </div>
          </div>

          {results ? (
            <div className="card-surface overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-[#E2E8F0] text-xs font-semibold text-[#0F172A]">
                Results — {createdCount} created{skippedCount ? ` · ${skippedCount} already imported` : ''} · {results.length - createdCount - skippedCount} failed
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead className="bg-slate-50 border-b border-[#E2E8F0]">
                    <tr>
                      <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Row</th>
                      <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Bill</th>
                      <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Status</th>
                      <th scope="col" className="px-3.5 py-2 text-left text-xs font-semibold text-[#64748B]">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {results.map((r) => (
                      <tr key={r.rowNumber} className="h-[40px]">
                        <td className="px-3.5 py-2 tabular-nums text-[#64748B]">{r.rowNumber}</td>
                        <td className="px-3.5 py-2">{r.label}</td>
                        <td className="px-3.5 py-2">
                          <span
                            className={`text-xs font-medium px-2 py-0.5 rounded border ${
                              r.skipped
                                ? 'bg-slate-100 text-[#64748B] border-slate-200'
                                : r.ok
                                  ? 'bg-[#DCFCE7] text-[#15803D] border-green-200'
                                  : 'bg-red-50 text-[#B91C1C] border-red-200'
                            }`}
                          >
                            {r.skipped ? 'Skipped' : r.ok ? 'Created' : 'Failed'}
                          </span>
                        </td>
                        <td className="px-3.5 py-2 text-xs text-[#64748B]">
                          {r.ok ? r.billNumber : r.error}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {createdCount > 0 ? (
                <div className="px-4 py-3 border-t border-[#E2E8F0] flex justify-end">
                  <button
                    type="button"
                    onClick={() => navigate('/purchases/bills')}
                    className="h-9 px-4 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
                  >
                    Go to Bills
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
