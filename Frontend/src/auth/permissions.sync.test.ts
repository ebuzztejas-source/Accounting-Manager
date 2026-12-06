import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { can } from './permissions';
import type { Permission } from './permissions';
import type { UserRole } from '../api/types';

/**
 * The frontend permission names and role grants MUST match the backend
 * authorization table (Backend/src/lib/permissions.ts). This test parses both
 * files and fails on any difference. There is no GET /auth/permissions
 * endpoint, so the names are duplicated by contract.
 */

const BACKEND_PERMISSIONS_TS = resolve(process.cwd(), '../Backend/src/lib/permissions.ts');
const FRONTEND_PERMISSIONS_TS = resolve(process.cwd(), 'src/auth/permissions.ts');

const ROLES: UserRole[] = ['owner', 'accountant', 'data_entry', 'hr_payroll', 'viewer'];

function parseBackendTable(source: string): Record<string, string[]> {
  const table: Record<string, string[]> = {};
  const re = /^\s*'?([A-Za-z_.]+)'?:\s*\[([^\]]*)\]/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const roles = m[2]
      .split(',')
      .map((s) => s.trim().replace(/^'|'$/g, ''))
      .filter(Boolean);
    table[m[1]] = roles;
  }
  return table;
}

function parseFrontendTable(source: string): Record<string, string[]> {
  const table: Record<string, string[]> = {};
  const roleRe = /(\w+):\s*new Set<Permission>\(\[([\s\S]*?)\]\)/g;
  let rm: RegExpExecArray | null;
  while ((rm = roleRe.exec(source))) {
    const perms = [...rm[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    table[rm[1]] = perms;
  }
  return table;
}

describe('permissions sync with backend', () => {
  it.skipIf(!existsSync(BACKEND_PERMISSIONS_TS))(
    'frontend ROLE_PERMISSIONS equals backend permissionRows',
    () => {
      const backend = parseBackendTable(readFileSync(BACKEND_PERMISSIONS_TS, 'utf8'));
      const frontendSource = readFileSync(FRONTEND_PERMISSIONS_TS, 'utf8');
      const frontend = parseFrontendTable(frontendSource);

      expect(Object.keys(backend).length).toBeGreaterThan(0);
      expect(Object.keys(frontend).length).toBe(ROLES.length);

      // Every backend permission exists in the frontend union.
      const unionMatch = frontendSource.match(/export type Permission =([\s\S]*?);/);
      expect(unionMatch).toBeTruthy();
      const unionNames = [...unionMatch![1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
      expect([...unionNames].sort()).toEqual(Object.keys(backend).sort());

      // Every role→permission grant matches exactly.
      for (const role of ROLES) {
        const expected = Object.keys(backend).filter((p) => backend[p].includes(role)).sort();
        const actual = [...(frontend[role] ?? [])].sort();
        expect(actual, `role ${role}`).toEqual(expected);
      }

      // And can() agrees with the parsed table for every pair.
      for (const role of ROLES) {
        for (const perm of Object.keys(backend) as Permission[]) {
          const allowed = backend[perm].includes(role);
          expect(can(role, perm), `${role}/${perm}`).toBe(allowed);
        }
      }
    },
  );
});
