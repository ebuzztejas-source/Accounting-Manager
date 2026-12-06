const REFRESH_KEY = 'tas_refresh_token';
const ACCESS_KEY = 'tas_access_token';

let accessToken: string | null = null;

export function getAccessToken(): string | null {
  if (accessToken) return accessToken;
  try {
    return sessionStorage.getItem(ACCESS_KEY);
  } catch {
    return null;
  }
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
    // The refresh token already lives in sessionStorage, so persisting the
    // shorter-lived access token alongside it adds no real exposure — and it
    // lets a reload restore the session via /auth/me instead of rotating the
    // refresh token on every page load.
    sessionStorage.setItem(ACCESS_KEY, access);
    if (refresh) sessionStorage.setItem(REFRESH_KEY, refresh);
  } catch {
    // sessionStorage unavailable (private mode) — refresh simply won't persist
  }
}

export function clearSession(): void {
  accessToken = null;
  try {
    sessionStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(ACCESS_KEY);
  } catch {
    // ignore
  }
}

export function hasSession(): boolean {
  return Boolean(getAccessToken() || getRefreshToken());
}
