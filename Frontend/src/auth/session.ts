const REFRESH_KEY = 'tas_refresh_token';

let accessToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function getRefreshToken(): string | null {
  try {
    return sessionStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}

export function setSessionTokens(access: string, refresh: string | null): void {
  accessToken = access;
  try {
    if (refresh) sessionStorage.setItem(REFRESH_KEY, refresh);
  } catch {
    // sessionStorage unavailable (private mode) — refresh simply won't persist
  }
}

export function clearSession(): void {
  accessToken = null;
  try {
    sessionStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem('tas_access_token_memory');
  } catch {
    // ignore
  }
}

export function hasSession(): boolean {
  return Boolean(accessToken || getRefreshToken());
}
