import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { UserPlus } from 'lucide-react';
import { inviteUser, listUsers, updateUser } from '../../api/settings';
import type { UserProfile, UserRole } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { ROLE_LABELS } from '../../auth/permissions';
import { DataTable, type DataTableColumn } from '../../components/DataTable';
import { Drawer } from '../../components/Drawer';
import { PageHeader } from '../../components/PageHeader';
import { StatusChip } from '../../components/StatusChip';
import { useToast } from '../../components/Toast';
import { formatDateTime } from '../../lib/dates';

const inviteSchema = z.object({
  name: z.string().min(2, 'Full name is required'),
  email: z.string().email('Enter a valid work email'),
  role: z.enum(['owner', 'accountant', 'data_entry', 'hr_payroll', 'viewer']),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type InviteFormValues = z.infer<typeof inviteSchema>;

export function UsersRolesPage() {
  const { can } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const canManageUsers = can('manage_users');

  const { data: users = [], isLoading, error, refetch } = useQuery({
    queryKey: ['settings-users'],
    queryFn: listUsers,
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<InviteFormValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { name: '', email: '', role: 'accountant', password: '' },
  });

  const inviteMutation = useMutation({
    mutationFn: (vals: InviteFormValues) => inviteUser(vals.name, vals.email, vals.role, vals.password),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['settings-users'] });
      setDrawerOpen(false);
      reset();
      pushToast({ title: 'User added', message: `${created.name} added as ${ROLE_LABELS[created.role]}.`, variant: 'success' });
    },
    onError: (err) => {
      pushToast({ title: 'Add user failed', message: err instanceof Error ? err.message : 'Unable to add user', variant: 'error' });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Pick<UserProfile, 'role' | 'active'>> }) =>
      updateUser(id, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings-users'] });
      pushToast({ title: 'User updated', variant: 'success' });
    },
    onError: (err) => {
      pushToast({ title: 'Update failed', message: err instanceof Error ? err.message : 'Permission denied', variant: 'error' });
    },
  });

  const columns: DataTableColumn<UserProfile>[] = [
    {
      key: 'name',
      header: 'User',
      sortValue: (u) => u.name,
      render: (u) => (
        <div>
          <div className="font-medium text-[#0F172A]">{u.name}</div>
          <div className="text-xs text-[#64748B]">{u.email}</div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (u) => (
        <select
          aria-label={`Role for ${u.name}`}
          disabled={!canManageUsers || updateMutation.isPending}
          value={u.role}
          onChange={(e) =>
            updateMutation.mutate({ id: u.id, patch: { role: e.target.value as UserRole } })
          }
          className="h-8 px-2 text-xs bg-white border border-[#E2E8F0] rounded-[6px] text-[#0F172A] disabled:bg-slate-50"
        >
          <option value="owner">Owner</option>
          <option value="accountant">Accountant</option>
          <option value="data_entry">Data Entry</option>
          <option value="hr_payroll">HR & Payroll</option>
          <option value="viewer">Viewer</option>
        </select>
      ),
    },
    {
      key: 'lastLogin',
      header: 'Last Active',
      sortValue: (u) => u.lastLogin,
      render: (u) => <span className="text-xs text-[#64748B] tabular-nums">{formatDateTime(u.lastLogin)}</span>,
    },
    {
      key: 'active',
      header: 'Status',
      render: (u) => <StatusChip status={u.active ? 'active' : 'void'} />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Users & Roles"
        subtitle="Manage team access across accounting, site data entry, payroll, and audit view"
        primaryAction={
          canManageUsers ? (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px]"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add User</span>
            </button>
          ) : undefined
        }
      />

      <DataTable
        rows={users}
        columns={columns}
        getRowKey={(u) => u.id}
        loading={isLoading}
        error={error}
        onRetry={() => refetch()}
        rowActions={(u) =>
          canManageUsers ? (
            <button
              type="button"
              disabled={updateMutation.isPending}
              onClick={() => updateMutation.mutate({ id: u.id, patch: { active: !u.active } })}
              className={`px-2.5 py-1 text-xs font-medium rounded-[6px] border ${
                u.active
                  ? 'text-[#B91C1C] border-red-200 hover:bg-red-50'
                  : 'text-[#15803D] border-green-200 hover:bg-green-50'
              }`}
            >
              {u.active ? 'Deactivate' : 'Activate'}
            </button>
          ) : null
        }
      />

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Add User"
        subtitle="Create an account and grant role-based access to Accounting Manager"
      >
        <form onSubmit={handleSubmit((vals) => inviteMutation.mutate(vals))} className="space-y-4">
          <div>
            <label htmlFor="inv-name" className="block text-xs font-medium text-[#0F172A] mb-1">
              Full Name <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="inv-name"
              type="text"
              {...register('name')}
              placeholder="e.g. Neema Mwakipesile"
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
            {errors.name && <p className="text-xs text-[#B91C1C] mt-1">{errors.name.message}</p>}
          </div>

          <div>
            <label htmlFor="inv-email" className="block text-xs font-medium text-[#0F172A] mb-1">
              Work Email <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="inv-email"
              type="email"
              {...register('email')}
              placeholder="neema@mlimaconstruction.co.tz"
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
            {errors.email && <p className="text-xs text-[#B91C1C] mt-1">{errors.email.message}</p>}
          </div>

          <div>
            <label htmlFor="inv-role" className="block text-xs font-medium text-[#0F172A] mb-1">
              Access Role
            </label>
            <select
              id="inv-role"
              {...register('role')}
              className="w-full h-9 px-2.5 text-sm bg-white border border-[#E2E8F0] rounded-[6px]"
            >
              <option value="owner">Owner — Full access incl. users & period lock</option>
              <option value="accountant">Accountant — Post, approve, reconcile & lock</option>
              <option value="data_entry">Data Entry — Draft bills, expenses & site receipts</option>
              <option value="hr_payroll">HR & Payroll — Employees, advances & payroll runs</option>
              <option value="viewer">Viewer — Read-only reports & ledger inspection</option>
            </select>
          </div>

          <div>
            <label htmlFor="inv-password" className="block text-xs font-medium text-[#0F172A] mb-1">
              Password <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="inv-password"
              type="password"
              autoComplete="new-password"
              {...register('password')}
              placeholder="At least 8 characters"
              className="w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px]"
            />
            {errors.password && <p className="text-xs text-[#B91C1C] mt-1">{errors.password.message}</p>}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={inviteMutation.isPending}
              className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60"
            >
              {inviteMutation.isPending ? 'Creating...' : 'Create User'}
            </button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
