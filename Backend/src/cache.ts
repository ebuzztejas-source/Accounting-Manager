import { LRUCache } from 'lru-cache';

export interface CompanyCacheOptions {
  max?: number;
  ttl?: number;
}

export interface CompanyCache<Value> {
  get(companyId: string, key: string): Value | undefined;
  set(companyId: string, key: string, value: Value): void;
  delete(companyId: string, key: string): boolean;
  bumpVersion(companyId: string): number;
  getVersion(companyId: string): number;
}

export function createCompanyCache<Value>({
  max = 1000,
  ttl = 60_000,
}: CompanyCacheOptions = {}): CompanyCache<Value> {
  const entries = new LRUCache<string, { value: Value }>({ max, ttl });
  const versions = new Map<string, number>();

  function cacheKey(companyId: string, key: string): string {
    return `${companyId}:v${versions.get(companyId) ?? 0}:${key}`;
  }

  return {
    get(companyId, key) {
      return entries.get(cacheKey(companyId, key))?.value;
    },
    set(companyId, key, value) {
      entries.set(cacheKey(companyId, key), { value });
    },
    delete(companyId, key) {
      return entries.delete(cacheKey(companyId, key));
    },
    bumpVersion(companyId) {
      const version = (versions.get(companyId) ?? 0) + 1;
      versions.set(companyId, version);
      return version;
    },
    getVersion(companyId) {
      return versions.get(companyId) ?? 0;
    },
  };
}
