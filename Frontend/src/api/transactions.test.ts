// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { http } from 'msw';
import { API, mockServer, ok, err } from '../test/msw';

vi.stubEnv('VITE_USE_MOCK', 'false');

const COMPANIES = { compA: '11111111-1111-4111-8111-111111111111' };

const server = mockServer([]);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
  vi.unstubAllGlobals();
});
afterAll(() => server.close());

async function mod() {
  return {
    sales: await import('./sales'),
    purchases: await import('./purchases'),
    expenses: await import('./expenses'),
    attachments: await import('./attachments'),
    receipts: await import('./receipts'),
    client: await import('./client'),
  };
}

const lineItem = {
  id: 'li-1', description: 'Cement 50kg', qty: '10', unit: 'bag',
  unitPrice: '45000.00', vatRate: '18', lineSubtotal: '450000.00',
  vatAmount: '81000.00', lineTotal: '531000.00',
};

const invoiceView = (over: Record<string, unknown> = {}) => ({
  id: 'inv-1', companyId: COMPANIES.compA, number: 'INV-0001',
  contactId: 'c-1', contactName: 'Acme Ltd',
  projectId: null, siteId: null, quotationId: 'q-1',
  issueDate: '2026-01-10', dueDate: '2026-02-10', status: 'posted',
  currency: 'TZS', exchangeRate: '1',
  subtotal: '450000.00', taxTotal: '81000.00', total: '531000.00',
  amountPaid: '200000.00', balance: '331000.00',
  notes: null, terms: null, voidReason: null,
  items: [{ id: 'ii-1', lineNo: 1, description: 'Cement 50kg', quantity: '10', unit: 'bag', unitPrice: '45000.00', taxRate: '18.00', lineSubtotal: '450000.00', lineTax: '81000.00', lineTotal: '531000.00', incomeAccountId: null }],
  createdAt: '2026-01-10T00:00:00Z', updatedAt: '2026-01-10T00:00:00Z',
  ...over,
});

describe('transactions — real API contract', () => {
  it('quotation → convert → invoice → post → payments flow uses real endpoints', async () => {
    const { sales, purchases } = await mod();
    const calls: string[] = [];
    server.use(
      http.post(`${API}/quotations`, async ({ request }) => {
        calls.push('POST /quotations');
        const body = (await request.json()) as Record<string, unknown>;
        expect(body).toMatchObject({ contactId: 'c-1', currency: 'TZS' });
        expect(Array.isArray(body.items)).toBe(true);
        return ok({ id: 'q-1', companyId: COMPANIES.compA, number: 'QUO-0001', contactId: 'c-1', contactName: 'Acme', projectId: null, siteId: null, issueDate: '2026-01-01', validUntil: null, status: 'draft', currency: 'TZS', exchangeRate: '1', subtotal: '450000.00', taxTotal: '81000.00', total: '531000.00', notes: null, terms: null, convertedInvoiceId: null, items: [], createdAt: '', updatedAt: '' }, 201);
      }),
      http.post(`${API}/quotations/q-1/convert`, () => {
        calls.push('POST /quotations/q-1/convert');
        return ok(invoiceView());
      }),
      http.post(`${API}/invoices/inv-1/post`, () => {
        calls.push('POST /invoices/inv-1/post');
        return ok(invoiceView({ status: 'posted' }));
      }),
      http.post(`${API}/payments`, async ({ request }) => {
        calls.push('POST /payments');
        const body = (await request.json()) as Record<string, unknown>;
        expect(body.direction).toBe('received');
        expect(body.allocations).toEqual([{ invoiceId: 'inv-1', amount: '200000.00' }]);
        return ok({ id: 'pay-1', companyId: COMPANIES.compA, number: 'PAY-0001', direction: 'received', contactId: 'c-1', contactName: 'Acme', accountId: 'a-1', paymentDate: '2026-01-15', amount: '200000.00', method: 'bank', reference: null, notes: null, status: 'posted', allocations: [{ id: 'al-1', invoiceId: 'inv-1', billId: null, invoiceNumber: 'INV-0001', amount: '200000.00' }] }, 201);
      })
    );

    const q = await sales.saveQuotation(COMPANIES.compA, {
      clientId: 'c-1', clientName: 'Acme', projectId: '', issueDate: '2026-01-01',
      validUntil: '2026-02-01', currency: 'TZS', status: 'draft',
      lineItems: [lineItem], subtotal: '450000.00', vatTotal: '81000.00', total: '531000.00',
      notes: '', terms: '',
    } as never);
    expect(q.id).toBe('q-1');

    const inv = await sales.convertQuotationToInvoice('q-1');
    expect(inv.id).toBe('inv-1');
    expect(inv.status).toBe('posted');
    expect(inv.lineItems[0]).toMatchObject({ qty: '10', unitPrice: '45000.00', vatAmount: '81000.00' });
    expect(inv.balanceDue).toBe('331000.00');

    const pay = await sales.recordPaymentReceived(COMPANIES.compA, {
      clientId: 'c-1', clientName: 'Acme', date: '2026-01-15',
      bankAccountId: 'a-1', bankAccountName: 'CRDB', method: 'bank_transfer',
      reference: '', amount: '200000.00', unallocatedAmount: '0.00',
      allocations: [{ documentId: 'inv-1', documentNumber: 'INV-0001', documentDate: '2026-01-10', totalAmount: '531000.00', balanceBefore: '531000.00', allocatedAmount: '200000.00' }],
      notes: '',
    });
    expect(pay.id).toBe('pay-1');
    expect(pay.allocations[0].documentId).toBe('inv-1');
    expect(calls).toEqual(['POST /quotations', 'POST /quotations/q-1/convert', 'POST /payments']);
    void purchases;
  });

  it('postNow invoice saves then calls POST /invoices/:id/post', async () => {
    const { sales } = await mod();
    const calls: string[] = [];
    server.use(
      http.post(`${API}/invoices`, () => {
        calls.push('create');
        return ok(invoiceView({ id: 'inv-9', status: 'draft', amountPaid: '0.00', balance: '531000.00' }), 201);
      }),
      http.post(`${API}/invoices/inv-9/post`, () => {
        calls.push('post');
        return ok(invoiceView({ id: 'inv-9', status: 'posted', amountPaid: '0.00', balance: '531000.00' }));
      })
    );
    const inv = await sales.saveInvoice(COMPANIES.compA, {
      clientId: 'c-1', clientName: 'Acme', projectId: '', issueDate: '2026-01-10', dueDate: '2026-02-10',
      currency: 'TZS', status: 'draft', lineItems: [lineItem],
      subtotal: '450000.00', vatTotal: '81000.00', total: '531000.00', paidAmount: '0.00', balanceDue: '531000.00',
      notes: '', terms: '', postNow: true,
    } as never);
    expect(calls).toEqual(['create', 'post']);
    expect(inv.status).toBe('posted');
  });

  it('sends the same Idempotency-Key for a form instance and X-Request-Id/X-Company-Id on every call', async () => {
    const { client } = await mod();
    const seen: { idem: string | null; req: string | null; comp: string | null }[] = [];
    server.use(
      http.post(`${API}/invoices`, ({ request }) => {
        seen.push({
          idem: request.headers.get('Idempotency-Key'),
          req: request.headers.get('X-Request-Id'),
          comp: request.headers.get('X-Company-Id'),
        });
        return ok(invoiceView(), 201);
      })
    );
    localStorage.setItem('tas_last_company_id', COMPANIES.compA);
    await client.apiRequest({ method: 'POST', url: '/api/v1/invoices', body: {}, idempotencyKey: 'idem-form-1' });
    await client.apiRequest({ method: 'POST', url: '/api/v1/invoices', body: {}, idempotencyKey: 'idem-form-1' });
    expect(seen[0].idem).toBe('idem-form-1');
    expect(seen[1].idem).toBe('idem-form-1');
    expect(seen[0].req).toBeTruthy();
    expect(seen[0].req).not.toBe(seen[1].req);
    expect(seen.every((s) => s.comp === COMPANIES.compA)).toBe(true);
  });

  it('maps business-rule error codes to friendly messages', async () => {
    const { friendlyApiError } = await import('../lib/apiErrors');
    const { ApiClientError } = (await mod()).client;
    const locked = new ApiClientError(422, {
      code: 'PERIOD_LOCKED', message: 'Period is locked', requestId: 'r1', layer: 'service',
    });
    expect(friendlyApiError(locked)).toMatchObject({
      title: 'Posting blocked by period lock',
      code: 'PERIOD_LOCKED',
      requestId: 'r1',
    });
    const receipt = new ApiClientError(422, {
      code: 'RECEIPT_REQUIRED', message: 'Receipt required', requestId: 'r2', layer: 'service',
    });
    expect(friendlyApiError(receipt).nextStep).toContain('Upload the receipt');
    const dup = new ApiClientError(409, {
      code: 'DUPLICATE_BILL', message: 'Duplicate', requestId: 'r3', layer: 'service',
    });
    expect(friendlyApiError(dup).title).toBe('Possible duplicate supplier bill');
    const unbal = new ApiClientError(422, {
      code: 'UNBALANCED', message: 'Unbalanced', requestId: 'r4', layer: 'service',
    });
    expect(friendlyApiError(unbal).title).toBe('Journal does not balance');
  });

  it('receipt upload posts the file to /attachments/upload and returns the attachment', async () => {
    const { attachments } = await mod();
    const calls: string[] = [];
    // jsdom FormData/File can't be serialized by undici fetch — stub fetch directly.
    vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
      calls.push(String(url));
      const form = init?.body as FormData;
      expect(form.get('entityType')).toBe('bill');
      expect(form.get('entityId')).toBe('b-1');
      expect(form.get('file')).toBeTruthy();
      return new Response(
        JSON.stringify({
          data: { id: 'att-1', entityType: 'bill', entityId: 'b-1', fileName: 'receipt.jpg', mimeType: 'image/jpeg', sizeBytes: '12345', checksum: null, category: null, createdAt: '2026-01-01T00:00:00Z' },
          meta: {},
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    // jsdom lacks createImageBitmap/canvas — stub to pass-through path
    vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 100, close: () => {} }));
    const file = new File([new Uint8Array(2048)], 'receipt.jpg', { type: 'image/jpeg' });
    const item = await attachments.uploadReceipt('bill', 'b-1', file, () => {});
    expect(calls).toEqual(['http://localhost:4000/api/v1/attachments/upload']);
    expect(item.id).toBe('att-1');
    expect(item.fileName).toBe('receipt.jpg');
  });

  it('upload failure propagates so the caller can keep the form and offer retry', async () => {
    const { attachments } = await mod();
    server.use(
      http.post(`${API}/attachments/upload`, () =>
        err(422, 'VALIDATION_ERROR', 'The file type is not supported.', 'req-up')
      )
    );
    const file = new File([new Uint8Array(10)], 'x.txt', { type: 'text/plain' });
    await expect(attachments.uploadReceipt('bill', 'b-1', file)).rejects.toMatchObject({
      status: 422,
      payload: { code: 'VALIDATION_ERROR' },
    });
  });

  it('receipts library maps backend receipt rows to library items', async () => {
    const { receipts } = await mod();
    server.use(
      http.get(`${API}/receipts`, ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get('entityType')).toBe('bill');
        return ok([{
          attachmentId: 'att-9', entityType: 'bill', entityId: 'b-9',
          documentNumber: 'BILL-0009', documentDate: '2026-01-05',
          party: 'Supp Co', amount: '120000.00',
          projectId: 'p-1', projectName: 'Warehouse', siteId: null, siteName: null,
          fileName: 'receipt.pdf', mimeType: 'application/pdf', thumbnail: false,
        }]);
      })
    );
    const res = await receipts.listReceipts({
      companyId: COMPANIES.compA, documentType: 'bill',
    });
    expect(res[0]).toMatchObject({
      id: 'att-9', documentNumber: 'BILL-0009', supplierName: 'Supp Co',
      documentType: 'bill', amount: '120000.00',
    });
  });

  it('bill save sends supplierBillNo and expense-account items; payments made use direction=paid', async () => {
    const { purchases } = await mod();
    let billBody: Record<string, unknown> = {};
    let payBody: Record<string, unknown> = {};
    server.use(
      http.post(`${API}/bills`, async ({ request }) => {
        billBody = (await request.json()) as Record<string, unknown>;
        return ok({ id: 'b-1', companyId: COMPANIES.compA, number: 'BILL-0001', supplierBillNo: 'SUP-77', contactId: 's-1', contactName: 'Supp', projectId: null, siteId: null, billDate: '2026-01-01', dueDate: '2026-02-01', status: 'draft', currency: 'TZS', exchangeRate: '1', subtotal: '100.00', taxTotal: '18.00', total: '118.00', amountPaid: '0.00', balance: '118.00', notes: null, terms: null, voidReason: null, items: [] }, 201);
      }),
      http.post(`${API}/payments`, async ({ request }) => {
        payBody = (await request.json()) as Record<string, unknown>;
        return ok({ id: 'pm-1', companyId: COMPANIES.compA, number: 'PAY-0001', direction: 'paid', contactId: 's-1', accountId: 'a-1', paymentDate: '2026-01-02', amount: '118.00', method: 'cash', reference: null, notes: null, status: 'posted', allocations: [] }, 201);
      })
    );
    await purchases.saveBill(COMPANIES.compA, {
      supplierId: 's-1', supplierName: 'Supp', supplierBillNumber: 'SUP-77', projectId: '',
      issueDate: '2026-01-01', dueDate: '2026-02-01', currency: 'TZS', status: 'draft',
      lineItems: [lineItem], subtotal: '100.00', vatTotal: '18.00', total: '118.00',
      paidAmount: '0.00', balanceDue: '118.00', notes: '', terms: '',
    } as never);
    expect(billBody).toMatchObject({ contactId: 's-1', supplierBillNo: 'SUP-77', billDate: '2026-01-01' });
    await purchases.recordPaymentMade(COMPANIES.compA, {
      supplierId: 's-1', supplierName: 'Supp', date: '2026-01-02', bankAccountId: 'a-1',
      bankAccountName: 'Till', method: 'cash', reference: '', amount: '118.00',
      unallocatedAmount: '0.00',
      allocations: [{ documentId: 'b-1', documentNumber: 'BILL-0001', documentDate: '', totalAmount: '118.00', balanceBefore: '118.00', allocatedAmount: '118.00' }],
      notes: '',
    });
    expect(payBody).toMatchObject({ direction: 'paid', contactId: 's-1', amount: '118.00', method: 'cash' });
    expect((payBody.allocations as unknown[])[0]).toEqual({ billId: 'b-1', amount: '118.00' });
  });

  it('delete drafts and void actions call real endpoints with expected payloads', async () => {
    const { sales, purchases, expenses } = await mod();
    const calls: string[] = [];
    server.use(
      http.delete(`${API}/quotations/q-1`, () => {
        calls.push('DELETE /quotations/q-1');
        return ok(null);
      }),
      http.post(`${API}/quotations/q-1/void`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(`POST /quotations/q-1/void (${String(body.reason)})`);
        return ok({ id: 'q-1', companyId: COMPANIES.compA, number: 'QUO-0001', contactId: 'c-1', contactName: 'Acme', projectId: null, siteId: null, issueDate: '2026-01-01', validUntil: null, status: 'rejected', currency: 'TZS', exchangeRate: '1', subtotal: '0.00', taxTotal: '0.00', total: '0.00', notes: null, terms: null, convertedInvoiceId: null, items: [], createdAt: '', updatedAt: '' });
      }),
      http.delete(`${API}/invoices/inv-1`, () => {
        calls.push('DELETE /invoices/inv-1');
        return ok(null);
      }),
      http.delete(`${API}/bills/b-1`, () => {
        calls.push('DELETE /bills/b-1');
        return ok(null);
      }),
      http.delete(`${API}/expenses/exp-1`, () => {
        calls.push('DELETE /expenses/exp-1');
        return ok(null);
      }),
      http.post(`${API}/expenses/exp-1/void`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(`POST /expenses/exp-1/void (${String(body.reason)})`);
        return ok({ id: 'exp-1', companyId: COMPANIES.compA, number: 'EXP-0001', contactId: null, payee: 'Supp', projectId: null, siteId: null, expenseAccountId: 'acc-1', paidFromAccountId: 'acc-2', expenseDate: '2026-01-01', status: 'void', currency: 'TZS', subtotal: '100.00', taxTotal: '18.00', total: '118.00', description: 'Fuel', notes: null });
      }),
      http.delete(`${API}/cash-vouchers/cv-1`, () => {
        calls.push('DELETE /cash-vouchers/cv-1');
        return ok(null);
      }),
      http.post(`${API}/payments/pay-1/void`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        calls.push(`POST /payments/pay-1/void (${String(body.reason)})`);
        return ok(null);
      }),
    );

    await sales.deleteQuotation('q-1');
    const voidedQ = await sales.voidQuotation('q-1', 'Expired');
    expect(voidedQ.status).toBe('void');
    await sales.deleteInvoice('inv-1');
    await purchases.deleteBill('b-1');
    await expenses.deleteExpense('exp-1');
    const voidedExp = await expenses.transitionExpenseStatus('exp-1', 'void', 'Entered in error');
    expect(voidedExp.status).toBe('void');
    await expenses.deleteCashVoucher('cv-1');
    await sales.voidPayment('pay-1', 'Bounced cheque');

    expect(calls).toEqual([
      'DELETE /quotations/q-1',
      'POST /quotations/q-1/void (Expired)',
      'DELETE /invoices/inv-1',
      'DELETE /bills/b-1',
      'DELETE /expenses/exp-1',
      'POST /expenses/exp-1/void (Entered in error)',
      'DELETE /cash-vouchers/cv-1',
      'POST /payments/pay-1/void (Bounced cheque)',
    ]);
  });
});
