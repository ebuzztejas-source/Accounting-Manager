import { apiRequest, isModuleMocked } from './client';
import { contactViewToContact, type BackendContactView } from './mappers';
import { assertPermission, mockDelay, paginateKeyset, throwNotFound, throwValidationError } from './mock/helpers';
import { appendAuditLog, mockDb } from './mock/store';
import type { Contact, ContactNote, ContactType, PaginationMeta } from './types';

export interface ListContactsParams {
  companyId: string;
  type?: ContactType | 'all';
  search?: string;
  cursor?: string | null;
  limit?: number;
}

export async function listContacts(params: ListContactsParams): Promise<{ items: Contact[]; meta: PaginationMeta }> {
  const limit = params.limit ?? 20;
  const res = await apiRequest<Contact[], ListContactsParams>({
    method: 'GET',
    url:
      `/api/v1/contacts?type=${params.type ?? 'all'}` +
      `&q=${encodeURIComponent(params.search ?? '')}` +
      `&limit=${limit}` +
      (params.cursor ? `&cursor=${encodeURIComponent(params.cursor)}` : ''),
    mapResponse: (data) => (data as BackendContactView[]).map(contactViewToContact),
    mockHandler: async () => {
      await mockDelay();
      let list = mockDb.contacts.filter((c) => c.companyId === params.companyId);
      if (params.type && params.type !== 'all') {
        list = list.filter((c) => c.type === params.type || c.type === 'both');
      }
      if (params.search?.trim()) {
        const q = params.search.trim().toLowerCase();
        list = list.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.tin.toLowerCase().includes(q) ||
            c.email.toLowerCase().includes(q)
        );
      }
      const paged = paginateKeyset(list, params.cursor, params.limit ?? 20);
      return {
        data: paged.items,
        meta: { nextCursor: paged.nextCursor },
      };
    },
  });
  return { items: res.data, meta: res.meta };
}

export async function getContact(id: string): Promise<Contact> {
  const res = await apiRequest<Contact>({
    method: 'GET',
    url: `/api/v1/contacts/${id}`,
    mapResponse: (data) => contactViewToContact(data as BackendContactView),
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.contacts.find((c) => c.id === id);
      if (!found) throwNotFound('Contact', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

type ContactInput = Omit<Contact, 'id' | 'companyId' | 'balance' | 'notes'>;

function contactToBackendBody(input: ContactInput & { notes?: string }): Record<string, unknown> {
  return {
    type: input.type,
    name: input.name,
    tin: input.tin || null,
    vrn: input.vrn || null,
    contactPerson: null,
    phone: input.phone || null,
    email: input.email || null,
    address: input.address || null,
    paymentTermsDays: 30,
    notes: input.notes ?? null,
  };
}

function contactPatchToBackendBody(patch: ContactPatch): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const map: Record<string, string> = {
    type: 'type',
    name: 'name',
    tin: 'tin',
    vrn: 'vrn',
    phone: 'phone',
    email: 'email',
    address: 'address',
  };
  for (const [key, backendKey] of Object.entries(map)) {
    const v = (patch as Record<string, unknown>)[key];
    if (v !== undefined) out[backendKey] = v === '' ? null : v;
  }
  if (patch.notes !== undefined) out.notes = patch.notes ?? null;
  return out;
}

export interface ContactSaveResult {
  contact: Contact;
  warnings: string[];
}

export async function createContact(
  companyId: string,
  input: ContactInput
): Promise<ContactSaveResult> {
  const res = await apiRequest<Contact, ContactInput>({
    method: 'POST',
    url: '/api/v1/contacts',
    body: input,
    mapRequest: (b) => contactToBackendBody(b),
    mapResponse: (data) => contactViewToContact(data as BackendContactView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'create_document', requestId);
      if (!input.name.trim()) {
        throwValidationError('Contact name is required', requestId, { name: 'Name is required' });
      }
      const created: Contact = {
        ...input,
        id: `con-${Date.now()}`,
        companyId,
        balance: '0.00',
        notes: [],
      };
      mockDb.contacts.unshift(created);
      appendAuditLog({
        companyId,
        userId: 'usr-1',
        userName: 'Current User',
        recordType: 'Contact',
        recordId: created.id,
        recordLabel: created.name,
        action: 'create',
        summary: `Added ${created.type} contact ${created.name}`,
        changes: [{ field: 'tin', before: '—', after: created.tin }],
      });
      return { data: created };
    },
  });
  return { contact: res.data, warnings: (res.meta?.warnings as string[] | undefined) ?? [] };
}

export type ContactPatch = Partial<ContactInput> & { notes?: string | null };

export async function updateContact(id: string, patch: ContactPatch): Promise<Contact> {
  const res = await apiRequest<Contact, ContactPatch>({
    method: 'PATCH',
    url: `/api/v1/contacts/${id}`,
    body: patch,
    mapRequest: (b) => contactPatchToBackendBody(b),
    mapResponse: (data) => contactViewToContact(data as BackendContactView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const idx = mockDb.contacts.findIndex((c) => c.id === id);
      if (idx < 0) throwNotFound('Contact', id, requestId);
      const { notes, ...rest } = patch;
      mockDb.contacts[idx] = {
        ...mockDb.contacts[idx],
        ...rest,
        ...(notes !== undefined
          ? { notes: notes ? [{ id: `note-${Date.now()}`, author: '', createdAt: '', text: notes }] : [] }
          : {}),
      };
      return { data: mockDb.contacts[idx] };
    },
  });
  return res.data;
}

export async function deactivateContact(id: string): Promise<Contact> {
  const res = await apiRequest<Contact>({
    method: 'POST',
    url: `/api/v1/contacts/${id}/deactivate`,
    mapResponse: (data) => contactViewToContact(data as BackendContactView),
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const idx = mockDb.contacts.findIndex((c) => c.id === id);
      if (idx < 0) throwNotFound('Contact', id, requestId);
      mockDb.contacts[idx] = { ...mockDb.contacts[idx], isActive: false } as Contact;
      return { data: mockDb.contacts[idx] };
    },
  });
  return res.data;
}

export async function addContactNote(id: string, text: string, author: string): Promise<Contact> {
  // Real backend stores notes as a single text field on the contact (PATCH).
  if (!isModuleMocked('contacts')) {
    const current = await getContact(id);
    const existing = current.notes.map((n) => n.text).join('\n');
    const combined = existing ? `${existing}\n${text}` : text;
    return updateContact(id, { ...current, notes: combined } as ContactInput & { notes?: string });
  }
  const res = await apiRequest<Contact>({
    method: 'POST',
    url: `/api/v1/contacts/${id}/notes`,
    body: { text },
    mockHandler: async ({ role, requestId }) => {
      await mockDelay();
      assertPermission(role, 'edit_document', requestId);
      const found = mockDb.contacts.find((c) => c.id === id);
      if (!found) throwNotFound('Contact', id, requestId);
      const note: ContactNote = {
        id: `note-${Date.now()}`,
        author,
        createdAt: new Date().toISOString().slice(0, 10),
        text,
      };
      found.notes.unshift(note);
      return { data: { ...found } };
    },
  });
  return res.data;
}
