import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { RequestHandler } from 'msw';

export const API = 'http://localhost:4000/api/v1';

export function authPayload(overrides: Record<string, unknown> = {}) {
  return {
    accessToken: 'at-test-1',
    refreshToken: 'rt-test-1',
    user: { id: 'usr-1', email: 'amina@example.com', fullName: 'Amina Mwakyusa' },
    companies: [
      { id: 'comp-1', name: 'MLIMA Construction', role: 'owner' },
      { id: 'comp-2', name: 'Kilimanjaro Builders', role: 'viewer' },
    ],
    ...overrides,
  };
}

export const ok = (data: unknown, status = 200) =>
  HttpResponse.json({ data, meta: {} }, { status });

export const err = (status: number, code: string, message: string, requestId = 'req-test-1') =>
  HttpResponse.json({ error: { code, message, requestId, layer: 'auth' } }, { status });

export function mockServer(handlers: RequestHandler[]) {
  const server = setupServer(...handlers);
  return server;
}

export { http, HttpResponse };
