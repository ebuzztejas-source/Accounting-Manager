import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from 'express';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { authHeaders, createTestCompany, loginAs } from '../../../tests/helpers/index.js';
import { query } from '../../db.js';
import { sendApprovalReminders } from './notifications.service.js';
import type { CompanyRole } from '../auth/auth.types.js';

async function requestApp(
  app: Application,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const server = app.listen(0);
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, init);
    const body = await response.arrayBuffer();
    return new Response(body.byteLength ? body : null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function app(): Application {
  return createApp();
}

function jsonRequest(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  };
}

async function headersFor(
  role: CompanyRole,
  userId: string,
  companyId: string,
): Promise<Record<string, string>> {
  const token = await loginAs(role, userId);
  return authHeaders(token, companyId);
}

async function addMember(
  companyId: string,
  role: CompanyRole,
): Promise<{ userId: string; email: string }> {
  const userId = randomUUID();
  const email = `member-${randomUUID()}@example.test`;
  await query(
    `INSERT INTO users (id, email, password_hash, full_name)
     VALUES ($1, $2, 'test-hash', 'Test Member')`,
    [userId, email],
  );
  await query(
    `INSERT INTO company_users (company_id, user_id, role) VALUES ($1, $2, $3)`,
    [companyId, userId, role],
  );
  return { userId, email };
}

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  link: string | null;
  readAt: string | null;
}

async function listFor(userId: string, companyId: string, headers: Record<string, string>) {
  const res = await requestApp(
    app(),
    '/api/v1/notifications?limit=50',
    { method: 'GET', headers },
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: NotificationRow[] };
  return body.data;
}

describe('notifications', () => {
  it('notifies approvers on voucher submit and the requester on outcome', async () => {
    const owner = await createTestCompany('owner');
    const clerk = await addMember(owner.companyId, 'data_entry');

    const clerkHeaders = await headersFor('data_entry', clerk.userId, owner.companyId);
    const createRes = await requestApp(
      app(),
      '/api/v1/cash-vouchers',
      jsonRequest(
        {
          payeeName: 'Site Sundries Ltd',
          purpose: 'Nails and binding wire',
          amount: '125000',
          voucherDate: '2026-12-20',
        },
        clerkHeaders,
      ),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { data: { id: string; voucherNo: string } };

    const ownerHeaders = await headersFor('owner', owner.userId, owner.companyId);

    // Owner gets an approval notification; the clerk (actor) does not.
    const ownerNotes = await listFor(owner.userId, owner.companyId, ownerHeaders);
    const submitted = ownerNotes.find((n) => n.type === 'voucher_submitted');
    expect(submitted).toBeTruthy();
    expect(submitted?.link).toBe(`/cash-vouchers/${created.data.id}`);
    expect(submitted?.readAt).toBeNull();

    const clerkNotesAfterSubmit = await listFor(clerk.userId, owner.companyId, clerkHeaders);
    expect(clerkNotesAfterSubmit.find((n) => n.type === 'voucher_submitted')).toBeUndefined();

    // Unread count endpoint reflects the pending notification.
    const countRes = await requestApp(
      app(),
      '/api/v1/notifications/unread-count',
      { method: 'GET', headers: ownerHeaders },
    );
    const countBody = (await countRes.json()) as { data: { count: number } };
    expect(countBody.data.count).toBeGreaterThanOrEqual(1);

    // Owner approves → the requester gets an outcome notification.
    const approveRes = await requestApp(
      app(),
      `/api/v1/cash-vouchers/${created.data.id}/approve`,
      jsonRequest({}, ownerHeaders),
    );
    expect(approveRes.status).toBe(200);

    const clerkNotes = await listFor(clerk.userId, owner.companyId, clerkHeaders);
    const approved = clerkNotes.find((n) => n.type === 'voucher_approved');
    expect(approved).toBeTruthy();
    expect(approved?.link).toBe(`/cash-vouchers/${created.data.id}`);

    // Marking read clears the unread count.
    const markRes = await requestApp(
      app(),
      `/api/v1/notifications/${approved!.id}/read`,
      jsonRequest({}, clerkHeaders),
    );
    expect(markRes.status).toBe(200);

    // Another user's notification cannot be marked by the clerk.
    const ownerNoteId = submitted!.id;
    const forbidden = await requestApp(
      app(),
      `/api/v1/notifications/${ownerNoteId}/read`,
      jsonRequest({}, clerkHeaders),
    );
    expect(forbidden.status).toBe(404);
  });

  it('sends reminders for stale draft vouchers, throttled to once per day', async () => {
    const owner = await createTestCompany('owner');
    const clerk = await addMember(owner.companyId, 'data_entry');

    const voucher = await query<{ id: string }>(
      `INSERT INTO cash_vouchers
         (company_id, voucher_no, voucher_date, payee_name, purpose, amount, status, created_by, created_at)
       VALUES ($1, $2, '2026-12-01', 'Old Supplier', 'Stale request', 50000, 'draft', $3,
               now() - interval '3 days')
       RETURNING id`,
      [owner.companyId, `CV-TEST-${randomUUID().slice(0, 8)}`, clerk.userId],
    );
    const voucherId = voucher.rows[0]!.id;

    const sent = await sendApprovalReminders();
    expect(sent).toBeGreaterThanOrEqual(1);

    const ownerHeaders = await headersFor('owner', owner.userId, owner.companyId);
    const notes = await listFor(owner.userId, owner.companyId, ownerHeaders);
    const reminder = notes.find(
      (n) => n.type === 'approval_reminder' && n.link === `/cash-vouchers/${voucherId}`,
    );
    expect(reminder).toBeTruthy();

    // Second sweep within 24h must not duplicate the reminder.
    const sentAgain = await sendApprovalReminders();
    const notesAgain = await listFor(owner.userId, owner.companyId, ownerHeaders);
    const reminders = notesAgain.filter(
      (n) => n.type === 'approval_reminder' && n.link === `/cash-vouchers/${voucherId}`,
    );
    expect(reminders).toHaveLength(1);
    expect(sentAgain).toBe(0);
  });
});
