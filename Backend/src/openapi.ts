import type { Router } from 'express';

export interface RouteInfo {
  method: string;
  path: string;
}

interface LayerLike {
  route?: { path?: unknown; methods?: Record<string, boolean> };
  name?: string;
  handle?: { stack?: LayerLike[] };
  regexp?: RegExp;
}

/** Recursively collect method+path pairs from an Express router stack. */
export function collectRoutes(router: Router, prefix = ''): RouteInfo[] {
  const stack = (router as unknown as { stack?: LayerLike[] }).stack ?? [];
  const routes: RouteInfo[] = [];
  for (const layer of stack) {
    if (layer.route?.path !== undefined && layer.route.methods) {
      const sub = prefix + String(layer.route.path);
      for (const [method, enabled] of Object.entries(layer.route.methods)) {
        if (enabled) routes.push({ method: method.toUpperCase(), path: sub });
      }
      continue;
    }
    if (layer.name === 'router' && layer.handle?.stack) {
      // Recover the mount path from the layer regexp (e.g. /^\/api\/v1\/?$/i).
      const match = layer.regexp?.toString().match(/\^\\\/(.*?)\\\/\?/);
      const mount = match?.[1] ? `/${match[1].replace(/\\\//g, '/')}` : '';
      routes.push(...collectRoutes(layer.handle as unknown as Router, prefix + mount));
    }
  }
  return routes;
}

const TAG_BY_SEGMENT: Record<string, string> = {
  auth: 'Auth',
  users: 'Users',
  companies: 'Companies',
  accounts: 'Accounting',
  'tax-rates': 'Accounting',
  contacts: 'Contacts',
  projects: 'Projects',
  sites: 'Projects',
  'journal-entries': 'Accounting',
  'opening-balances': 'Accounting',
  ledger: 'Accounting',
  reports: 'Reports',
  dashboard: 'Reports',
  quotations: 'Sales',
  invoices: 'Sales',
  payments: 'Payments',
  payables: 'Purchases',
  bills: 'Purchases',
  expenses: 'Expenses',
  'cash-vouchers': 'Expenses',
  attachments: 'Attachments',
  receipts: 'Attachments',
  banking: 'Banking',
  transfers: 'Banking',
  'bank-accounts': 'Banking',
  reconciliation: 'Banking',
  employees: 'Payroll',
  advances: 'Payroll',
  payroll: 'Payroll',
  exports: 'Exports',
  audit: 'Audit',
  backups: 'Audit',
  search: 'Search',
};

function tagFor(path: string): string {
  const segment = path.split('/').filter(Boolean)[1] ?? 'misc';
  return TAG_BY_SEGMENT[segment] ?? 'Misc';
}

const SUMMARIES: Record<string, string> = {
  'POST /auth/login': 'Log in and receive access/refresh tokens',
  'POST /auth/refresh': 'Rotate the refresh token',
  'POST /auth/logout': 'Revoke the refresh token',
  'GET /auth/me': 'Current user profile and companies',
  'POST /auth/bootstrap': 'Bootstrap the first owner account',
  'GET /search': 'Global search across business records',
  'GET /dashboard': 'Dashboard summary widgets',
  'GET /audit': 'Activity feed / audit log',
  'GET /backups': 'List database backup runs',
  'POST /backups/run': 'Trigger a manual backup',
  'GET /openapi.json': 'This OpenAPI document',
};

function summaryFor(method: string, path: string): string {
  const key = `${method} ${path}`;
  if (SUMMARIES[key]) return SUMMARIES[key];
  const seg = path.split('/').filter(Boolean).pop() ?? 'resource';
  const verb =
    method === 'GET' ? 'List or fetch' : method === 'POST' ? 'Create' : method === 'PATCH' ? 'Update' : method === 'DELETE' ? 'Delete' : 'Call';
  return `${verb} ${seg}`;
}

const jsonSchema = { type: 'object', additionalProperties: true } as const;
const errorSchema = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        requestId: { type: 'string' },
      },
    },
  },
} as const;

/** Build an OpenAPI 3.0 document from the live Express route table. */
export function buildOpenApiSpec(routes: RouteInfo[]): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const { method, path } of routes) {
    // Express paths use :param — convert to OpenAPI {param}
    const openPath = path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    const item = (paths[openPath] ??= {});
    const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
    const parameters = [...openPath.matchAll(/\{([^}]+)\}/g)].map((m) => ({
      name: m[1],
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    item[method.toLowerCase()] = {
      summary: summaryFor(method, path),
      tags: [tagFor(path)],
      security: path.startsWith('/auth/') && !path.startsWith('/auth/me') && !path.startsWith('/auth/change')
        ? []
        : [{ bearerAuth: [] }],
      ...(parameters.length ? { parameters } : {}),
      ...(hasBody
        ? {
            requestBody: {
              required: false,
              content: { 'application/json': { schema: jsonSchema } },
            },
          }
        : {}),
      responses: {
        '200': {
          description: 'Success',
          content: { 'application/json': { schema: { type: 'object' } } },
        },
        default: {
          description: 'Error',
          content: { 'application/json': { schema: errorSchema } },
        },
      },
    };
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'AccountingManager API',
      version: '1.0.0',
      description:
        'Backend API for the AccountingManager application. Generated from the live Express route table; request/response bodies use generic object schemas where module-specific Zod schemas are not yet defined.',
    },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
    },
    paths,
  };
}
