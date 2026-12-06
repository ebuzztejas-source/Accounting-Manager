import { clearSession, getRefreshToken, setSessionTokens } from '../auth/session';

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ??
  'http://localhost:4000';

export interface AuthUserPayload {
  id: string;
  email: string;
  fullName: string;
}

export interface UserCompanyPayload {
  id: string;
  name: string;
  role: string;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: AuthUserPayload;
  companies: UserCompanyPayload[];
}

export interface MeResponse {
  user: AuthUserPayload;
  companies: UserCompanyPayload[];
}

export class AuthApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;

  constructor(status: number, code: string, message: string, requestId: string | null) {
    super(message);
    this.name = 'AuthApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

interface Envelope {
  data?: unknown;
  error?: { code?: string; message?: string; requestId?: string | null };
}

async function authRequest<T>(path: string, body: unknown, accessToken?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Request-Id': crypto.randomUUID(),
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const res = await fetch(`${API_BASE_URL}/api/v1${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const json = (await res.json().catch(() => ({}))) as Envelope;
  if (!res.ok) {
    const err = json.error;
    throw new AuthApiError(
      res.status,
      err?.code ?? 'HTTP_ERROR',
      err?.message ?? `Request failed with status ${res.status}`,
      err?.requestId ?? null,
    );
  }
  return json.data as T;
}

export function login(email: string, password: string): Promise<AuthResponse> {
  return authRequest<AuthResponse>('/auth/login', { email, password });
}

export async function fetchMeGet(accessToken: string): Promise<MeResponse> {
  const res = await fetch(`${API_BASE_URL}/api/v1/auth/me`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'X-Request-Id': crypto.randomUUID(),
    },
  });
  const json = (await res.json().catch(() => ({}))) as Envelope;
  if (!res.ok) {
    const err = json.error;
    throw new AuthApiError(
      res.status,
      err?.code ?? 'HTTP_ERROR',
      err?.message ?? `Request failed with status ${res.status}`,
      err?.requestId ?? null,
    );
  }
  return json.data as MeResponse;
}

export function refreshSession(refreshToken: string): Promise<AuthResponse> {
  return authRequest<AuthResponse>('/auth/refresh', { refreshToken });
}

export function logoutSession(refreshToken: string): Promise<{ loggedOut: boolean }> {
  return authRequest<{ loggedOut: boolean }>('/auth/logout', { refreshToken }).catch(() => ({
    loggedOut: false,
  }));
}

export function changePassword(currentPassword: string, newPassword: string, accessToken: string) {
  return authRequest<{ changed: boolean }>('/auth/change-password', { currentPassword, newPassword }, accessToken);
}

// ---- single-flight refresh ----

let authRefreshPromise: Promise<AuthResponse | null> | null = null;
let onSessionExpired: (() => void) | null = null;

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

/**
 * Single-flight session refresh returning the full auth payload.
 * Refresh tokens rotate single-use, so every caller (bootstrap, 401 retry)
 * must share one in-flight request — parallel refreshes would revoke each
 * other and log the user out.
 */
export function refreshAuthSession(): Promise<AuthResponse | null> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return Promise.resolve(null);
  authRefreshPromise ??= refreshSession(refreshToken)
    .then((res) => {
      setSessionTokens(res.accessToken, res.refreshToken);
      return res;
    })
    .catch(() => null)
    .finally(() => {
      authRefreshPromise = null;
    });
  return authRefreshPromise;
}

/** Called by apiRequest on a 401. Returns a fresh access token or null. */
export async function ensureFreshAccessToken(): Promise<string | null> {
  if (!getRefreshToken()) {
    clearSession();
    onSessionExpired?.();
    return null;
  }
  const res = await refreshAuthSession();
  if (!res) {
    clearSession();
    onSessionExpired?.();
    return null;
  }
  return res.accessToken;
}
