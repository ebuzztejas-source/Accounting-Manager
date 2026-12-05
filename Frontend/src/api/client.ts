import type { ApiErrorPayload, ApiLogEntry, ApiResponse, UserRole } from './types';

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
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `req_${Date.now().toString(36)}_${rand}`;
}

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

export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';

export interface RequestOptions<TBody = unknown> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body?: TBody;
  financialDocument?: boolean;
  mockHandler?: (ctx: {
    companyId: string;
    role: UserRole;
    requestId: string;
    headers: Record<string, string>;
  }) => Promise<{ data: unknown; meta?: Partial<ApiResponse<unknown>['meta']> }>;
}

export async function apiRequest<TResponse, TBody = unknown>(
  options: RequestOptions<TBody>
): Promise<ApiResponse<TResponse>> {
  const method = options.method ?? 'GET';
  const companyId = getActiveCompanyId();
  const role = getActiveRole();
  const requestId = generateRequestId();
  const startedAt = performance.now();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer tas-session-token',
    'X-Company-Id': companyId,
    'X-Request-Id': requestId,
  };

  if (method === 'POST' && options.financialDocument) {
    headers['Idempotency-Key'] = `idem_${requestId}`;
  }

  const execute = async (): Promise<ApiResponse<TResponse>> => {
    if (USE_MOCK && options.mockHandler) {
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
        meta: {
          nextCursor: result.meta?.nextCursor ?? null,
          hasMore: result.meta?.hasMore ?? false,
          total: result.meta?.total ?? (Array.isArray(result.data) ? result.data.length : 1),
          cursor: result.meta?.cursor ?? null,
          requestId,
        },
      };
    }

    const res = await fetch(options.url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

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

    const json = (await res.json()) as ApiResponse<TResponse>;
    recordLog({
      id: requestId,
      timestamp: new Date().toISOString(),
      method,
      url: options.url,
      status: res.status,
      durationMs,
      requestId,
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
    if (method === 'GET' && !USE_MOCK) {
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
