import { apiRequest } from './client';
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
  const res = await apiRequest<Contact[]>({
    method: 'GET',
    url: `/api/v1/contacts?type=${params.type ?? 'all'}&search=${encodeURIComponent(params.search ?? '')}`,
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
        meta: { nextCursor: paged.nextCursor, hasMore: paged.hasMore, total: paged.total },
      };
    },
  });
  return { items: res.data, meta: res.meta };
}

export async function getContact(id: string): Promise<Contact> {
  const res = await apiRequest<Contact>({
    method: 'GET',
    url: `/api/v1/contacts/${id}`,
    mockHandler: async ({ requestId }) => {
      await mockDelay();
      const found = mockDb.contacts.find((c) => c.id === id);
      if (!found) throwNotFound('Contact', id, requestId);
      return { data: found };
    },
  });
  return res.data;
}

export async function createContact(
  companyId: string,
  input: Omit<Contact, 'id' | 'companyId' | 'balance' | 'notes'>
): Promise<Contact> {
  const res = await apiRequest<Contact>({
    method: 'POST',
    url: '/api/v1/contacts',
    body: input,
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
  return res.data;
}

export async function addContactNote(id: string, text: string, author: string): Promise<Contact> {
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
