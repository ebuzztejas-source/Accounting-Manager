import type { ApiErrorPayload, ApiLogEntry, ApiResponse, UserRole } from './types';
import { API_BASE_URL, ensureFreshAccessToken } from './auth';
import { getAccessToken } from '../auth/session';

export interface TasLogsBuffer {
  calls: ApiLogEntry[];
  errors: ApiLogEntry[];
}

declare global {
  interface Window {
    __TAS_LOGS__?: TasLogsBuffer;
  }
}

const LOG_BUFFER: TasLogsBuffer = {
  calls: [],
  errors: [],
};

if (typeof window !== 'undefined') {
  window.__TAS_LOGS__ = LOG_BUFFER;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly payload: ApiErrorPayload['error'];

  constructor(status: number, payload: ApiErrorPayload['error']) {
    super(payload.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.payload = payload;
  }
}

export function generateRequestId(): string {
  return crypto.randomUUID();
}

/** Module name = first path segment after /api/v1/ (e.g. 'contacts'). */
function moduleOf(url: string): string {
  const seg = url.split('?')[0].split('/').filter(Boolean);
  // ['', 'api', 'v1', '<module>', ...] → index 3; tolerate missing prefix
  return seg[2] === 'v1' ? seg[3] ?? '' : seg[0] ?? '';
}

const MOCK_MODULES_ENV = import.meta.env.VITE_MOCK_MODULES as string | undefined;
const MOCK_MODULE_SET = MOCK_MODULES_ENV
  ? new Set(MOCK_MODULES_ENV.split(',').map((s) => s.trim()).filter(Boolean))
  : null;

/**
 * Per-module mock switch.
 * - VITE_MOCK_MODULES set → only listed modules use the mock layer.
 * - Otherwise VITE_USE_MOCK !== 'false' → all modules mocked EXCEPT auth and
 *   companies, which always hit the real backend (needed for login/company
 *   context). Set VITE_USE_MOCK=false to go fully real.
 */
export function isModuleMocked(module: string): boolean {
  if (module === 'auth') return false;
  if (MOCK_MODULE_SET) return MOCK_MODULE_SET.has('*') || MOCK_MODULE_SET.has(module);
  if (module === 'companies') return false;
  return USE_MOCK;
}

export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';

function recordLog(entry: ApiLogEntry): void {
  LOG_BUFFER.calls.unshift(entry);
  if (LOG_BUFFER.calls.length > 200) {
    LOG_BUFFER.calls.length = 200;
  }
  if (entry.status >= 400) {
    LOG_BUFFER.errors.unshift(entry);
    if (LOG_BUFFER.errors.length > 50) {
      LOG_BUFFER.errors.length = 50;
    }
  }
}

export function getApiLogs(): TasLogsBuffer {
  return {
    calls: [...LOG_BUFFER.calls],
    errors: [...LOG_BUFFER.errors],
  };
}

export function getActiveCompanyId(): string {
  if (typeof window === 'undefined') return 'comp-mlima';
  return localStorage.getItem('tas_last_company_id') || 'comp-mlima';
}

export function getActiveRole(): UserRole {
  if (typeof window === 'undefined') return 'owner';
  const r = localStorage.getItem('tas_dev_role') as UserRole | null;
  return r && ['owner', 'accountant', 'data_entry', 'hr_payroll', 'viewer'].includes(r) ? r : 'owner';
}

export interface RequestOptions<TBody = unknown> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body?: TBody;
  financialDocument?: boolean;
  /** Stable key for one form instance — double submits share it. */
  idempotencyKey?: string;
  mockHandler?: (ctx: {
    companyId: string;
    role: UserRole;
    requestId: string;
    headers: Record<string, string>;
  }) => Promise<{ data: unknown; meta?: Partial<ApiResponse<unknown>['meta']> }>;
  /** Transform the outgoing body into the real backend shape (real path only). */
  mapRequest?: (body: TBody) => unknown;
  /** Transform the backend `data` payload into the frontend view-model (real path only). */
  mapResponse?: (data: unknown, meta: ApiResponse<unknown>['meta']) => unknown;
}

export async function apiRequest<TResponse, TBody = unknown>(
  options: RequestOptions<TBody>
): Promise<ApiResponse<TResponse>> {
  const method = options.method ?? 'GET';
  const companyId = getActiveCompanyId();
  const role = getActiveRole();
  const requestId = generateRequestId();
  const startedAt = performance.now();

  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    'X-Company-Id': companyId,
    'X-Request-Id': requestId,
  };

  if ((method === 'POST' || method === 'PATCH') && (options.financialDocument || options.idempotencyKey)) {
    headers['Idempotency-Key'] = options.idempotencyKey ?? `idem_${requestId}`;
  }

  const module = moduleOf(options.url);
  const useMock = isModuleMocked(module) && Boolean(options.mockHandler);

  const execute = async (): Promise<ApiResponse<TResponse>> => {
    if (useMock && options.mockHandler) {
      const result = await options.mockHandler({ companyId, role, requestId, headers });
      const durationMs = Math.round(performance.now() - startedAt);
      recordLog({
        id: requestId,
        timestamp: new Date().toISOString(),
        method,
        url: options.url,
        status: 200,
        durationMs,
        requestId,
      });
      return {
        data: result.data as TResponse,
        // Match the backend envelope: meta carries only what the endpoint
        // returns (lists: nextCursor; writes: warnings; details: {}).
        meta: {
          nextCursor: result.meta?.nextCursor ?? null,
          ...result.meta,
        },
      };
    }

    const doFetch = (token: string | null) =>
      fetch(`${API_BASE_URL}${options.url}`, {
        method,
        headers: {
          ...headers,
          Authorization: `Bearer ${token ?? 'tas-session-token'}`,
        },
        body:
          options.body !== undefined
            ? isFormData
              ? (options.body as FormData)
              : JSON.stringify(options.mapRequest ? options.mapRequest(options.body) : options.body)
            : undefined,
      });

    let res = await doFetch(getAccessToken());
    // Single-flight refresh: parallel 401s share one /auth/refresh call.
    if (
      res.status === 401 &&
      !useMock &&
      !options.url.includes('/auth/login') &&
      !options.url.includes('/auth/refresh') &&
      !options.url.includes('/auth/logout')
    ) {
      const fresh = await ensureFreshAccessToken();
      if (fresh) res = await doFetch(fresh);
    }

    const durationMs = Math.round(performance.now() - startedAt);
    if (!res.ok) {
      let errPayload: ApiErrorPayload['error'] = {
        code: 'HTTP_ERROR',
        message: `Request failed with status ${res.status}`,
        requestId,
        layer: 'server',
      };
      try {
        const parsed = (await res.json()) as Partial<ApiErrorPayload>;
        if (parsed.error) errPayload = parsed.error;
      } catch {
        // fallback error payload
      }
      recordLog({
        id: requestId,
        timestamp: new Date().toISOString(),
        method,
        url: options.url,
        status: res.status,
        durationMs,
        requestId,
        errorCode: errPayload.code,
        errorMessage: errPayload.message,
      });
      throw new ApiClientError(res.status, errPayload);
    }

    const text = await res.text();
    const json = (
      text ? JSON.parse(text) : { data: null, meta: {} }
    ) as ApiResponse<TResponse>;
    if (options.mapResponse) {
      json.data = options.mapResponse(json.data, json.meta) as TResponse;
    }
    const cacheStatus = res.headers.get('x-cache') ?? undefined;
    recordLog({
      id: requestId,
      timestamp: new Date().toISOString(),
      method,
      url: options.url,
      status: res.status,
      durationMs,
      requestId,
      cacheStatus,
    });
    return json;
  };

  try {
    return await execute();
  } catch (err) {
    if (err instanceof ApiClientError) {
      recordLog({
        id: requestId,
        timestamp: new Date().toISOString(),
        method,
        url: options.url,
        status: err.status,
        durationMs: Math.round(performance.now() - startedAt),
        requestId,
        errorCode: err.payload.code,
        errorMessage: err.payload.message,
      });
      throw err;
    }

    // Retry GET once on network failure
    if (method === 'GET' && !useMock) {
      try {
        return await execute();
      } catch (retryErr) {
        const message = retryErr instanceof Error ? retryErr.message : 'Network error';
        recordLog({
          id: requestId,
          timestamp: new Date().toISOString(),
          method,
          url: options.url,
          status: 503,
          durationMs: Math.round(performance.now() - startedAt),
          requestId,
          errorCode: 'NETWORK_FAILURE',
          errorMessage: message,
        });
        throw new ApiClientError(503, {
          code: 'NETWORK_FAILURE',
          message,
          requestId,
          layer: 'network',
        });
      }
    }

    const message = err instanceof Error ? err.message : 'Unexpected client error';
    recordLog({
      id: requestId,
      timestamp: new Date().toISOString(),
      method,
      url: options.url,
      status: 500,
      durationMs: Math.round(performance.now() - startedAt),
      requestId,
      errorCode: 'CLIENT_ERROR',
      errorMessage: message,
    });
    throw new ApiClientError(500, {
      code: 'CLIENT_ERROR',
      message,
      requestId,
      layer: 'network',
    });
  }
}
