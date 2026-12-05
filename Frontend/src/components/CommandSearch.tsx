import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { mockDb } from '../api/mock/store';
import { useAuth } from '../auth/AuthContext';
import { formatTZS } from '../lib/money';

interface SearchResult {
  id: string;
  group: string;
  title: string;
  subtitle: string;
  to: string;
}

export function CommandSearch() {
  const { companyId } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40);
    } else {
      setQuery('');
    }
  }, [open]);

  const results = useMemo<SearchResult[]>(() => {
    const cid = companyId || 'comp-mlima';
    const q = query.trim().toLowerCase();
    const out: SearchResult[] = [];

    const navRoutes: SearchResult[] = [
      { id: 'nav-dash', group: 'Quick Navigation', title: 'Dashboard', subtitle: 'Overview & KPIs', to: '/' },
      { id: 'nav-inv', group: 'Quick Navigation', title: 'New Invoice', subtitle: 'Sales / Invoices', to: '/sales/invoices/new' },
      { id: 'nav-bill', group: 'Quick Navigation', title: 'New Bill', subtitle: 'Purchases / Bills', to: '/purchases/bills/new' },
      { id: 'nav-exp', group: 'Quick Navigation', title: 'New Expense', subtitle: 'Expenses', to: '/expenses/new' },
      { id: 'nav-rec', group: 'Quick Navigation', title: 'Bank Reconciliation', subtitle: 'Banking workspace', to: '/banking/reconcile/rec-1' },
      { id: 'nav-vat', group: 'Quick Navigation', title: 'VAT Report (18%)', subtitle: 'Reports', to: '/reports/vat-report' },
    ];

    if (!q) {
      return navRoutes;
    }

    for (const r of navRoutes) {
      if (r.title.toLowerCase().includes(q) || r.subtitle.toLowerCase().includes(q)) {
        out.push(r);
      }
    }

    for (const inv of mockDb.invoices.filter((i) => i.companyId === cid)) {
      if (inv.number.toLowerCase().includes(q) || inv.clientName.toLowerCase().includes(q) || inv.projectName.toLowerCase().includes(q)) {
        out.push({
          id: inv.id,
          group: 'Invoices',
          title: `${inv.number} — ${inv.clientName}`,
          subtitle: `${inv.projectName} · ${formatTZS(inv.total)}`,
          to: `/sales/invoices/${inv.id}`,
        });
      }
    }

    for (const bill of mockDb.bills.filter((b) => b.companyId === cid)) {
      if (bill.number.toLowerCase().includes(q) || bill.supplierName.toLowerCase().includes(q) || bill.supplierBillNumber.toLowerCase().includes(q)) {
        out.push({
          id: bill.id,
          group: 'Bills',
          title: `${bill.number} — ${bill.supplierName}`,
          subtitle: `Ref ${bill.supplierBillNumber} · ${formatTZS(bill.total)}`,
          to: `/purchases/bills/${bill.id}`,
        });
      }
    }

    for (const c of mockDb.contacts.filter((item) => item.companyId === cid)) {
      if (c.name.toLowerCase().includes(q) || c.tin.toLowerCase().includes(q)) {
        out.push({
          id: c.id,
          group: 'Contacts',
          title: c.name,
          subtitle: `${c.type === 'client' ? 'Client' : 'Supplier'} · TIN ${c.tin}`,
          to: `/contacts/${c.id}`,
        });
      }
    }

    for (const p of mockDb.projects.filter((item) => item.companyId === cid)) {
      if (p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)) {
        out.push({
          id: p.id,
          group: 'Projects',
          title: `${p.code} — ${p.name}`,
          subtitle: p.clientName,
          to: `/projects/${p.id}`,
        });
      }
    }

    return out.slice(0, 18);
  }, [query, companyId]);

  const grouped = useMemo(() => {
    const map = new Map<string, SearchResult[]>();
    for (const item of results) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return Array.from(map.entries());
  }, [results]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center justify-between gap-3 h-9 px-3 w-48 sm:w-64 bg-[#F6F8FB] border border-[#E2E8F0] rounded-[6px] text-xs text-[#64748B] hover:border-slate-300"
      >
        <span className="flex items-center gap-2 truncate">
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Search invoices, bills, TIN...</span>
        </span>
        <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-medium bg-white border border-[#E2E8F0] rounded">
          Ctrl+K
        </kbd>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-16 bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setOpen(false)}
        >
          <div
            className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-xl w-full max-w-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-[#E2E8F0]">
              <Search className="w-4 h-4 text-[#64748B]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search invoices, bills, contacts, projects, or pages..."
                className="flex-1 text-sm text-[#0F172A] focus:outline-none"
              />
              <button type="button" onClick={() => setOpen(false)} className="text-[#64748B] hover:text-[#0F172A] p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-96 overflow-y-auto p-2">
              {grouped.length === 0 ? (
                <div className="py-8 text-center text-sm text-[#64748B]">No matching records found.</div>
              ) : (
                grouped.map(([groupName, items]) => (
                  <div key={groupName} className="mb-2 last:mb-0">
                    <div className="px-2.5 py-1 text-[11px] font-semibold text-[#64748B] uppercase tracking-wide">
                      {groupName}
                    </div>
                    {items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          navigate(item.to);
                        }}
                        className="w-full px-2.5 py-2 rounded-[6px] hover:bg-[#F1F5F9] text-left flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#0F172A] truncate">{item.title}</div>
                          <div className="text-xs text-[#64748B] truncate">{item.subtitle}</div>
                        </div>
                        <span className="text-[11px] text-[#1E5AA8] shrink-0">Open</span>
                      </button>
                    ))}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
