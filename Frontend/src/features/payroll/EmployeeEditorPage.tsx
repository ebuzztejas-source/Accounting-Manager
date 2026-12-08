import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { createEmployee } from '../../api/payroll';
import { listProjects } from '../../api/projects';
import { useAuth } from '../../auth/AuthContext';
import { MoneyInput } from '../../components/MoneyInput';
import { PageHeader } from '../../components/PageHeader';
import { useToast } from '../../components/Toast';
import { parseMoneyInput } from '../../lib/money';

const inputCls = 'w-full h-9 px-2.5 text-sm border border-[#E2E8F0] rounded-[6px] focus:border-[#1E5AA8] focus:outline-none';

export function EmployeeEditorPage() {
  const navigate = useNavigate();
  const { companyId } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [nidaNo, setNidaNo] = useState('');
  const [tin, setTin] = useState('');
  const [nssfNo, setNssfNo] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [department, setDepartment] = useState('');
  const [employmentType, setEmploymentType] = useState<'permanent' | 'contract' | 'casual'>('permanent');
  const [hireDate, setHireDate] = useState(new Date().toISOString().slice(0, 10));
  const [basicSalary, setBasicSalary] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [projectId, setProjectId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const { data: projects = [] } = useQuery({
    queryKey: ['projects-picker', companyId],
    queryFn: () => listProjects(companyId || ''),
    enabled: !!companyId,
  });

  const mutation = useMutation({
    mutationFn: () =>
      createEmployee({
        fullName: fullName.trim(),
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        nidaNo: nidaNo.trim() || undefined,
        tin: tin.trim() || undefined,
        nssfNo: nssfNo.trim() || undefined,
        jobTitle: jobTitle.trim() || undefined,
        department: department.trim() || undefined,
        employmentType,
        hireDate: hireDate || undefined,
        basicSalary: parseMoneyInput(basicSalary) || undefined,
        bankName: bankName.trim() || undefined,
        bankAccount: bankAccount.trim() || undefined,
        projectId: projectId || undefined,
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['employees'] });
      pushToast({ title: 'Employee added', message: `${created.fullName} (${created.employeeNo}) created.`, variant: 'success' });
      navigate(`/payroll/employees/${created.id}`);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to create employee.');
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!fullName.trim()) {
      setFormError('Full name is required.');
      return;
    }
    mutation.mutate();
  };

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="New Employee"
        subtitle="Add a staff member to the payroll roster"
        backTo="/payroll/employees"
        backLabel="Back to Employees"
      />

      <form onSubmit={submit} className="bg-white border border-[#E2E8F0] rounded-[8px] p-5 space-y-4">
        {formError && (
          <div className="text-sm text-[#B91C1C] bg-red-50 border border-red-200 rounded-[6px] px-3 py-2">
            {formError}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="emp-name" className="block text-xs font-medium text-[#0F172A] mb-1">
              Full Name <span className="text-[#B91C1C]">*</span>
            </label>
            <input id="emp-name" type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} className={inputCls} placeholder="e.g. Asha Kimaro" />
          </div>
          <div>
            <label htmlFor="emp-jobtitle" className="block text-xs font-medium text-[#0F172A] mb-1">Job Title</label>
            <input id="emp-jobtitle" type="text" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} className={inputCls} placeholder="e.g. Site Foreman" />
          </div>
          <div>
            <label htmlFor="emp-dept" className="block text-xs font-medium text-[#0F172A] mb-1">Department</label>
            <input id="emp-dept" type="text" value={department} onChange={(e) => setDepartment(e.target.value)} className={inputCls} placeholder="e.g. Operations" />
          </div>
          <div>
            <label htmlFor="emp-type" className="block text-xs font-medium text-[#0F172A] mb-1">Employment Type</label>
            <select id="emp-type" value={employmentType} onChange={(e) => setEmploymentType(e.target.value as typeof employmentType)} className={inputCls}>
              <option value="permanent">Permanent</option>
              <option value="contract">Contract</option>
              <option value="casual">Casual</option>
            </select>
          </div>
          <div>
            <label htmlFor="emp-hire" className="block text-xs font-medium text-[#0F172A] mb-1">Hire Date</label>
            <input id="emp-hire" type="date" value={hireDate} onChange={(e) => setHireDate(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="emp-salary" className="block text-xs font-medium text-[#0F172A] mb-1">Basic Salary (TZS)</label>
            <MoneyInput id="emp-salary" value={basicSalary} onChange={setBasicSalary} ariaLabel="Basic salary" />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="emp-phone" className="block text-xs font-medium text-[#0F172A] mb-1">Phone</label>
            <input id="emp-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} placeholder="+255 ..." />
          </div>
          <div>
            <label htmlFor="emp-email" className="block text-xs font-medium text-[#0F172A] mb-1">Email</label>
            <input id="emp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} placeholder="employee@company.co.tz" />
          </div>
          <div>
            <label htmlFor="emp-nida" className="block text-xs font-medium text-[#0F172A] mb-1">NIDA No.</label>
            <input id="emp-nida" type="text" value={nidaNo} onChange={(e) => setNidaNo(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="emp-tin" className="block text-xs font-medium text-[#0F172A] mb-1">TIN</label>
            <input id="emp-tin" type="text" value={tin} onChange={(e) => setTin(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="emp-nssf" className="block text-xs font-medium text-[#0F172A] mb-1">NSSF No.</label>
            <input id="emp-nssf" type="text" value={nssfNo} onChange={(e) => setNssfNo(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="emp-project" className="block text-xs font-medium text-[#0F172A] mb-1">Project (optional)</label>
            <select id="emp-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={inputCls}>
              <option value="">— No project —</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="emp-bank" className="block text-xs font-medium text-[#0F172A] mb-1">Bank Name</label>
            <input id="emp-bank" type="text" value={bankName} onChange={(e) => setBankName(e.target.value)} className={inputCls} placeholder="e.g. CRDB" />
          </div>
          <div>
            <label htmlFor="emp-bankacct" className="block text-xs font-medium text-[#0F172A] mb-1">Bank Account</label>
            <input id="emp-bankacct" type="text" value={bankAccount} onChange={(e) => setBankAccount(e.target.value)} className={inputCls} />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
          <button type="button" onClick={() => navigate('/payroll/employees')} className="px-3.5 py-2 text-sm border border-[#E2E8F0] rounded-[6px]">
            Cancel
          </button>
          <button type="submit" disabled={mutation.isPending} className="px-4 py-2 text-sm font-medium text-white bg-[#1E5AA8] hover:bg-[#174A8C] rounded-[6px] disabled:opacity-60">
            {mutation.isPending ? 'Creating...' : 'Create Employee'}
          </button>
        </div>
      </form>
    </div>
  );
}
