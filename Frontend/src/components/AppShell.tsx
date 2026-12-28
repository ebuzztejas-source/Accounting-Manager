import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import logo from '../assets/logo.png';
import {
  Award,
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  FileSpreadsheet,
  FolderKanban,
  FolderOpen,
  HelpCircle,
  Landmark,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Receipt,
  Settings,
  ShoppingCart,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { UserRole } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ROLE_LABELS } from '../auth/permissions';
import { cn } from '../lib/cn';
import { CommandSearch } from './CommandSearch';
import { CompanySwitcher } from './CompanySwitcher';
import { NotificationBell } from './NotificationBell';
import { useToast } from './Toast';

interface NavChild {
  label: string;
  to: string;
}

interface NavGroup {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  to?: string;
  children?: NavChild[];
}

const NAV_GROUPS: NavGroup[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, to: '/' },
  {
    id: 'sales',
    label: 'Sales',
    icon: FileSpreadsheet,
    children: [
      { label: 'Quotations', to: '/sales/quotations' },
      { label: 'Invoices', to: '/sales/invoices' },
      { label: 'Payments received', to: '/sales/payments' },
    ],
  },
  {
    id: 'purchases',
    label: 'Purchases',
    icon: ShoppingCart,
    children: [
      { label: 'Bills', to: '/purchases/bills' },
      { label: 'Payments made', to: '/purchases/payments' },
    ],
  },
  {
    id: 'expenses',
    label: 'Expenses',
    icon: Wallet,
    children: [
      { label: 'Expenses', to: '/expenses' },
      { label: 'Cash vouchers', to: '/cash-vouchers' },
      { label: 'Cash requirements', to: '/cash-requirements' },
      { label: 'Approvals', to: '/approvals' },
    ],
  },
  { id: 'receipts', label: 'Receipts', icon: Receipt, to: '/receipts' },
  { id: 'documents', label: 'Documents', icon: FolderOpen, to: '/documents' },
  { id: 'certificates', label: 'Certificates', icon: Award, to: '/certificates' },
  { id: 'cashregister', label: 'Cash Register', icon: Wallet, to: '/cash-register' },
  { id: 'contacts', label: 'Contacts', icon: Users, to: '/contacts' },
  { id: 'projects', label: 'Projects', icon: FolderKanban, to: '/projects' },
  {
    id: 'accounting',
    label: 'Accounting',
    icon: BookOpen,
    children: [
      { label: 'Journal entries', to: '/accounting/journal' },
      { label: 'Chart of accounts', to: '/accounting/chart-of-accounts' },
      { label: 'Ledgers', to: '/accounting/ledger' },
    ],
  },
  {
    id: 'banking',
    label: 'Banking',
    icon: Landmark,
    children: [
      { label: 'Accounts', to: '/banking/accounts' },
      { label: 'Transfers', to: '/banking/transfers' },
      { label: 'Import statement', to: '/banking/import' },
    ],
  },
  {
    id: 'payroll',
    label: 'Payroll',
    icon: UserCheck,
    children: [
      { label: 'Employees', to: '/payroll/employees' },
      { label: 'Advances', to: '/payroll/advances' },
      { label: 'Payroll runs', to: '/payroll/runs' },
      { label: 'Statutory', to: '/payroll/statutory' },
    ],
  },
  { id: 'reports', label: 'Reports', icon: BarChart3, to: '/reports' },
  { id: 'exports', label: 'Exports', icon: Download, to: '/exports' },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    children: [
      { label: 'Company', to: '/settings/company' },
      { label: 'Users & roles', to: '/settings/users' },
      { label: 'Tax rates', to: '/settings/tax-rates' },
      { label: 'Numbering & docs', to: '/settings/numbering' },
    ],
  },
  { id: 'backups', label: 'Backups', icon: Database, to: '/backups' },
];

export function AppShell() {
  const { user, setRole, signOut, can, isMockMode, changePassword } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    sales: true,
    purchases: true,
    expenses: false,
    accounting: false,
    banking: false,
    payroll: false,
    settings: false,
  });

  const [quickNewOpen, setQuickNewOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const quickNewRef = useRef<HTMLDivElement | null>(null);
  const userMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (quickNewRef.current && !quickNewRef.current.contains(e.target as Node)) {
        setQuickNewOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const toggleGroup = (id: string) => {
    if (collapsed) {
      setCollapsed(false);
      setOpenGroups((prev) => ({ ...prev, [id]: true }));
      return;
    }
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0F2A43] text-white select-none">
      <div className="h-14 px-3.5 flex items-center justify-between border-b border-white/10 shrink-0">
        {!collapsed && (
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={logo}
              alt="Accounting Manager"
              className="w-7 h-7 rounded-[6px] object-cover shrink-0"
            />
            <span className="font-semibold text-sm tracking-tight truncate">Accounting Manager</span>
          </div>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="hidden lg:inline-flex p-1.5 rounded-[6px] text-white/75 hover:text-white hover:bg-white/10"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 rounded-[6px] text-white/75 hover:text-white"
          aria-label="Close navigation menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav aria-label="Sidebar" className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
        {NAV_GROUPS.map((grp) => {
          const Icon = grp.icon;
          if (grp.to) {
            return (
              <NavLink
                key={grp.id}
                to={grp.to}
                end={grp.to === '/'}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] text-sm font-medium transition-colors whitespace-nowrap',
                    isActive ? 'bg-[#1E5AA8] text-white' : 'text-white/80 hover:bg-white/10 hover:text-white'
                  )
                }
                title={collapsed ? grp.label : undefined}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span className="truncate">{grp.label}</span>}
              </NavLink>
            );
          }

          const isGroupActive = grp.children?.some((c) => location.pathname.startsWith(c.to.split('/').slice(0, 3).join('/')));
          const isOpen = !!openGroups[grp.id];

          return (
            <div key={grp.id}>
              <button
                type="button"
                onClick={() => toggleGroup(grp.id)}
                className={cn(
                  'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[6px] text-sm font-medium transition-colors whitespace-nowrap',
                  isGroupActive ? 'text-white bg-white/10' : 'text-white/80 hover:bg-white/10 hover:text-white'
                )}
                title={collapsed ? grp.label : undefined}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  {!collapsed && <span className="truncate">{grp.label}</span>}
                </span>
                {!collapsed && (isOpen ? <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />)}
              </button>
              {!collapsed && isOpen && grp.children && (
                <div className="mt-0.5 ml-4 pl-3 border-l border-white/15 space-y-0.5">
                  {grp.children.map((child) => (
                    <NavLink
                      key={child.to}
                      to={child.to}
                      className={({ isActive }) =>
                        cn(
                          'block px-2.5 py-1.5 rounded-[6px] text-[13px] transition-colors whitespace-nowrap truncate',
                          isActive ? 'bg-[#1E5AA8] text-white font-medium' : 'text-white/75 hover:text-white hover:bg-white/10'
                        )
                      }
                    >
                      {child.label}
                    </NavLink>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F6F8FB] text-[#0F172A]">
      {/* Desktop sidebar */}
      <aside className={cn('hidden lg:block shrink-0 transition-all duration-150 no-print', collapsed ? 'w-16' : 'w-60')}>
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile drawer sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-64 h-full">{sidebarContent}</div>
          <div className="flex-1 bg-slate-900/40" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header
          data-app-topbar="true"
          className="h-14 bg-white border-b border-[#E2E8F0] px-4 flex items-center justify-between gap-3 sticky top-0 z-30 no-print"
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-[6px] text-[#0F172A] hover:bg-slate-100"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <CompanySwitcher />
            <div className="hidden md:block">
              <CommandSearch />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* + New Quick Menu */}
            {can('create_document') && (
              <div ref={quickNewRef} className="relative">
                <button
                  type="button"
                  onClick={() => setQuickNewOpen((o) => !o)}
                  className="inline-flex items-center gap-1.5 h-9 px-3 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>New</span>
                  <ChevronDown className="w-3.5 h-3.5 opacity-80" />
                </button>
                {quickNewOpen && (
                  <div className="absolute right-0 mt-1.5 w-48 bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg py-1 z-40">
                    {[
                      { label: 'Sales Invoice', to: '/sales/invoices/new' },
                      { label: 'Supplier Bill', to: '/purchases/bills/new' },
                      { label: 'Site Expense', to: '/expenses/new' },
                      { label: 'Payment Received', to: '/sales/payments/new' },
                      { label: 'Journal Entry', to: '/accounting/journal/new' },
                    ].map((item) => (
                      <button
                        key={item.to}
                        type="button"
                        onClick={() => {
                          setQuickNewOpen(false);
                          navigate(item.to);
                        }}
                        className="w-full px-3 py-2 text-left text-sm text-[#0F172A] hover:bg-[#F1F5F9]"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <NotificationBell />

            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="p-2 rounded-[6px] text-[#64748B] hover:text-[#0F172A] hover:bg-slate-100"
              aria-label="Help and shortcuts"
              title="Keyboard shortcuts & help"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            {/* User menu with dev-only Role Switcher */}
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((o) => !o)}
                className="flex items-center gap-2 h-9 px-2.5 rounded-[6px] border border-[#E2E8F0] bg-white hover:bg-slate-50"
              >
                <span className="w-6 h-6 rounded-full bg-[#0F2A43] text-white text-xs font-semibold flex items-center justify-center">
                  {user.name.slice(0, 1)}
                </span>
                <span className="hidden sm:inline text-xs font-medium text-[#0F172A] max-w-[120px] truncate">
                  {user.name}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg py-1.5 z-40">
                  <div className="px-3 py-2 border-b border-[#E2E8F0]">
                    <div className="text-sm font-semibold text-[#0F172A]">{user.name}</div>
                    <div className="text-xs text-[#64748B] truncate">{user.email}</div>
                    <div className="text-[11px] text-[#1E5AA8] font-medium mt-0.5">
                      {ROLE_LABELS[user.role]}
                    </div>
                  </div>

                  {/* Dev-only role switcher (mock mode only) */}
                  {isMockMode && (
                  <div className="px-3 py-2 border-b border-[#E2E8F0] bg-slate-50/70">
                    <label htmlFor="dev-role-select" className="block text-[11px] font-semibold text-[#64748B] mb-1">
                      Dev Role Switcher
                    </label>
                    <select
                      id="dev-role-select"
                      value={user.role}
                      onChange={(e) => {
                        const r = e.target.value as UserRole;
                        setRole(r);
                        pushToast({ title: 'Role switched', message: `Previewing as ${ROLE_LABELS[r]}`, variant: 'info' });
                      }}
                      className="w-full h-8 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px]"
                    >
                      <option value="owner">Owner</option>
                      <option value="accountant">Accountant</option>
                      <option value="data_entry">Data Entry</option>
                      <option value="hr_payroll">HR & Payroll</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      navigate('/select-company');
                    }}
                    className="w-full px-3 py-2 text-left text-sm text-[#0F172A] hover:bg-[#F1F5F9]"
                  >
                    Switch company screen
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setPasswordModalOpen(true);
                    }}
                    className="w-full px-3 py-2 text-left text-sm text-[#0F172A] hover:bg-[#F1F5F9]"
                  >
                    Change password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      signOut();
                      navigate('/login');
                    }}
                    className="w-full px-3 py-2 text-left text-sm text-[#B91C1C] hover:bg-red-50"
                  >
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>

      {/* Help Modal */}
      {helpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg max-w-md w-full p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-[#0F172A]">Accounting Manager Shortcuts & Help</h2>
              <button type="button" onClick={() => setHelpOpen(false)} className="text-[#64748B] hover:text-[#0F172A]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 text-sm text-[#0F172A]">
              <div className="flex justify-between py-1 border-b border-[#E2E8F0]">
                <span className="text-[#64748B]">Global Search</span>
                <kbd className="px-2 py-0.5 text-xs bg-slate-100 border border-[#E2E8F0] rounded">Ctrl + K</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E2E8F0]">
                <span className="text-[#64748B]">New record on list pages</span>
                <kbd className="px-2 py-0.5 text-xs bg-slate-100 border border-[#E2E8F0] rounded">N</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E2E8F0]">
                <span className="text-[#64748B]">Add row in line items</span>
                <kbd className="px-2 py-0.5 text-xs bg-slate-100 border border-[#E2E8F0] rounded">Enter</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#E2E8F0]">
                <span className="text-[#64748B]">Close open drawer / dialog</span>
                <kbd className="px-2 py-0.5 text-xs bg-slate-100 border border-[#E2E8F0] rounded">Esc</kbd>
              </div>
            </div>
            <p className="text-xs text-[#64748B] mt-4">
              Tanzania VAT standard rate is 18%. PAYE, NSSF (10%/10%), SDL (3.5%), and WCF (0.5%) are computed automatically in payroll runs.
            </p>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px]"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change Password Modal */}
      {passwordModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#E2E8F0] rounded-[6px] shadow-lg max-w-sm w-full p-5">
            <h2 className="text-base font-semibold text-[#0F172A] mb-3">Change Password</h2>
            <div className="space-y-3">
              <div>
                <label htmlFor="pw-current" className="block text-xs font-medium text-[#0F172A] mb-1">Current Password</label>
                <input
                  id="pw-current"
                  type="password"
                  autoComplete="current-password"
                  value={pwCurrent}
                  onChange={(e) => setPwCurrent(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
              <div>
                <label htmlFor="pw-new" className="block text-xs font-medium text-[#0F172A] mb-1">New Password</label>
                <input
                  id="pw-new"
                  type="password"
                  autoComplete="new-password"
                  value={pwNew}
                  onChange={(e) => setPwNew(e.target.value)}
                  className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
                />
              </div>
              {pwError && <p className="text-xs text-[#B91C1C]">{pwError}</p>}
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => {
                  setPasswordModalOpen(false);
                  setPwError(null);
                }}
                className="px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-[6px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pwBusy || !pwCurrent || pwNew.length < 8}
                onClick={async () => {
                  setPwBusy(true);
                  setPwError(null);
                  try {
                    await changePassword(pwCurrent, pwNew);
                    setPasswordModalOpen(false);
                    setPwCurrent('');
                    setPwNew('');
                    pushToast({ title: 'Password updated', variant: 'success' });
                  } catch (err) {
                    setPwError(err instanceof Error ? err.message : 'Could not update password.');
                  } finally {
                    setPwBusy(false);
                  }
                }}
                className="px-3.5 py-1.5 text-sm font-medium text-white bg-[#1E5AA8] rounded-[6px] disabled:opacity-60"
              >
                {pwBusy ? 'Updating…' : 'Update'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
