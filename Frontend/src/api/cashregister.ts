import { apiRequest } from './client';

export interface RegisterRow {
  chk: boolean;
  date: string;
  site: string;
  /** Linked project/site (dropdown-driven; `site` keeps the display name). */
  projectId?: string;
  projectName?: string;
  siteId?: string;
  siteName?: string;
  /** Set after the row has been converted into an expense draft. */
  expenseId?: string;
  by: string;
  time: string;
  det: string;
  amt: string;
}

export interface CashReceivedLine {
  d: string;
  a: string;
}

export interface RegisterCf {
  open: string;
  mode: 'all' | 'tick';
  bank: boolean;
}

export interface RegisterDayPayload {
  rows: RegisterRow[];
  received: CashReceivedLine[];
  cf: RegisterCf;
  postedTransfer?: { id: string; number: string } | null;
}

export interface RegisterDay {
  workDate: string;
  payload: RegisterDayPayload;
  updatedAt: string;
}

export async function listRegisterDays(from?: string, to?: string): Promise<RegisterDay[]> {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const qs = params.toString();
  const res = await apiRequest<RegisterDay[]>({
    method: 'GET',
    url: `/api/v1/cash-register/days${qs ? `?${qs}` : ''}`,
  });
  return res.data;
}

export async function saveRegisterDay(
  workDate: string,
  payload: RegisterDayPayload,
): Promise<RegisterDay> {
  const res = await apiRequest<RegisterDay>({
    method: 'PUT',
    url: `/api/v1/cash-register/days/${workDate}`,
    body: { payload },
  });
  return res.data;
}

export async function deleteRegisterDay(workDate: string): Promise<void> {
  await apiRequest<unknown>({ method: 'DELETE', url: `/api/v1/cash-register/days/${workDate}` });
}
