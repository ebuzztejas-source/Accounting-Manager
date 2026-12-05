import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Clock,
  FileSpreadsheet,
  Landmark,
  Receipt,
  Scale,
  Users,
} from 'lucide-react';
import type { ReportKey } from '../../api/reports';
import { PageHeader } from '../../components/PageHeader';

interface ReportCardDef {
  key: ReportKey;
  title: string;
  category: 'Financial Statements' | 'Tax & Compliance' | 'Payables & Receivables' | 'Treasury';
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const REPORT_CARDS: ReportCardDef[] = [
  {
    key: 'profit-and-loss',
    title: 'Profit and Loss',
    category: 'Financial Statements',
    description: 'Contract income minus subcontractor bills and site expenses (excl. 18% VAT). Filterable by project and site.',
    icon: BarChart3,
  },
  {
    key: 'balance-sheet',
    title: 'Balance Sheet',
    category: 'Financial Statements',
    description: 'Statement of Financial Position showing Assets, Liabilities, and Equity as of reporting date.',
    icon: Scale,
  },
  {
    key: 'trial-balance',
    title: 'Trial Balance',
    category: 'Financial Statements',
    description: 'General ledger Debit and Credit balances for every active account with automatic balance verification.',
    icon: BookOpen,
  },
  {
    key: 'vat-report',
    title: 'TRA VAT Report (18%)',
    category: 'Tax & Compliance',
    description: 'Output VAT charged on sales invoices less claimable Input VAT supported by EFD supplier receipts.',
    icon: Receipt,
  },
  {
    key: 'receivables-ageing',
    title: 'Receivables Ageing',
    category: 'Payables & Receivables',
    description: 'Unpaid client certificates and invoices bucketed into Current, 1–30, 31–60, and 60+ days overdue.',
    icon: Clock,
  },
  {
    key: 'payables-ageing',
    title: 'Payables Ageing',
    category: 'Payables & Receivables',
    description: 'Outstanding supplier and subcontractor bills bucketed by overdue days to plan site cash flow.',
    icon: FileSpreadsheet,
  },
  {
    key: 'balances-owed',
    title: 'Balances Owed Summary',
    category: 'Payables & Receivables',
    description: 'Combined net position across all clients owed to you and suppliers owed by the company.',
    icon: Users,
  },
  {
    key: 'cash-position',
    title: 'Cash Position',
    category: 'Treasury',
    description: 'Current ledger balances compared against latest bank statement balances across CRDB, NMB, and petty cash.',
    icon: Landmark,
  },
];

export function ReportsHubPage() {
  return (
    <div>
      <PageHeader
        title="Financial Reports"
        subtitle="Real-time construction accounting statements, TRA VAT schedules, and ageing reports"
        primaryAction={
          <Link
            to="/exports"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-slate-50 rounded-[6px]"
          >
            View Export Jobs
          </Link>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {REPORT_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.key}
              to={`/reports/${card.key}`}
              className="card-surface p-5 flex flex-col justify-between hover:border-[#1E5AA8] transition-colors group"
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="w-9 h-9 rounded-[6px] bg-slate-100 text-[#0F2A43] flex items-center justify-center group-hover:bg-[#DBEAFE] group-hover:text-[#1E5AA8] transition-colors">
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className="text-[11px] font-medium text-[#64748B] bg-slate-50 border border-[#E2E8F0] px-2 py-0.5 rounded">
                    {card.category}
                  </span>
                </div>
                <h2 className="text-base font-semibold text-[#0F172A] group-hover:text-[#1E5AA8] transition-colors">
                  {card.title}
                </h2>
                <p className="text-xs text-[#64748B] mt-1.5 leading-relaxed">{card.description}</p>
              </div>
              <div className="mt-4 pt-3 border-t border-[#E2E8F0] flex items-center justify-between text-xs font-medium text-[#1E5AA8]">
                <span>Open report</span>
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
