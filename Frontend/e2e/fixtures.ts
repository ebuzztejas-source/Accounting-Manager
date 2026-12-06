import { test as base, expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_LOG = path.resolve(__dirname, '../../Backend/logs/app.log');

export interface ApiEvent {
  ts: string;
  method: string;
  url: string;
  status: number | null;
  ms: number;
  requestId: string | null;
}

export class FlowLog {
  step = 0;
  currentStep = 'setup';
  readonly file: string;
  readonly apiEvents: ApiEvent[] = [];
  readonly consoleErrors: string[] = [];
  readonly pageErrors: string[] = [];
  readonly failedRequests: string[] = [];

  constructor(flow: string) {
    fs.mkdirSync('logs', { recursive: true });
    this.file = path.resolve('logs', `e2e-${flow}.log`);
    fs.writeFileSync(this.file, `# E2E flow: ${flow}\n`);
  }

  line(msg: string): void {
    fs.appendFileSync(this.file, `[${new Date().toISOString()}] ${msg}\n`);
  }

  api(method: string, url: string, status: number | null, ms: number, requestId: string | null): void {
    const e: ApiEvent = { ts: new Date().toISOString(), method, url, status, ms, requestId };
    this.apiEvents.push(e);
    this.line(`API ${method} ${url} -> ${status ?? 'ERR'} ${ms}ms reqId=${requestId ?? '-'}`);
  }

  console(type: string, text: string): void {
    this.line(`CONSOLE.${type} ${text.slice(0, 500)}`);
    if (type === 'error') this.consoleErrors.push(text.slice(0, 500));
  }

  pageError(err: string): void {
    this.pageErrors.push(err.slice(0, 500));
    this.line(`PAGEERROR ${err.slice(0, 500)}`);
  }

  requestFailed(method: string, url: string, failure: string): void {
    this.failedRequests.push(`${method} ${url} :: ${failure}`);
    this.line(`REQFAIL ${method} ${url} :: ${failure}`);
  }
}

function flowName(testInfo: TestInfo): string {
  return path.basename(testInfo.file, '.spec.ts');
}

function attachListeners(page: Page, log: FlowLog): void {
  const starts = new Map<string, number>();
  page.on('request', (req) => {
    if (req.url().includes('/api/v1')) starts.set(req.url() + req.method(), Date.now());
  });
  page.on('response', (res) => {
    const req = res.request();
    if (!req.url().includes('/api/v1')) return;
    const key = req.url() + req.method();
    const start = starts.get(key) ?? Date.now();
    starts.delete(key);
    const requestId = res.headers()['x-request-id'] ?? null;
    log.api(req.method(), req.url(), res.status(), Date.now() - start, requestId);
  });
  page.on('requestfailed', (req) => {
    if (req.url().includes('/api/v1')) log.requestFailed(req.method(), req.url(), req.failure()?.errorText ?? 'failed');
  });
  page.on('console', (msg) => {
    if (['error', 'warning'].includes(msg.type())) log.console(msg.type(), msg.text());
  });
  page.on('pageerror', (err) => log.pageError(err.message));
}

function backendLinesFor(requestIds: string[]): string[] {
  try {
    if (!fs.existsSync(BACKEND_LOG) || requestIds.length === 0) return [];
    const wanted = new Set(requestIds.filter(Boolean));
    const out: string[] = [];
    for (const line of fs.readFileSync(BACKEND_LOG, 'utf8').split('\n')) {
      for (const id of wanted) {
        if (id && line.includes(id)) { out.push(line.slice(0, 400)); wanted.delete(id); break; }
      }
      if (wanted.size === 0) break;
    }
    return out;
  } catch {
    return [];
  }
}

function classify(log: FlowLog): string {
  const lastApi = [...log.apiEvents].reverse().find((e) => e.status !== null);
  if (log.failedRequests.length && !lastApi) return 'infrastructure (network request failed before reaching API)';
  if (lastApi && lastApi.status && lastApi.status >= 500) return 'backend service';
  if (lastApi && lastApi.status && lastApi.status >= 400) return 'contract mismatch or backend validation';
  if (log.pageErrors.length) return 'UI component (uncaught page error)';
  if (log.apiEvents.length === 0) return 'UI component (no API call reached the backend)';
  return 'UI component / test expectation';
}

export const test = base.extend<{ e2eLog: FlowLog; failureGuard: void }>({
  e2eLog: [
    async ({ page }, use, testInfo) => {
      const log = new FlowLog(flowName(testInfo));
      attachListeners(page, log);
      await use(log);
    },
    { auto: true },
  ],
  failureGuard: [
    async ({ e2eLog }, use, testInfo) => {
      await use();
      if (testInfo.status !== 'passed' && testInfo.status !== 'skipped') {
        await writeFailureReport(testInfo, e2eLog);
      }
    },
    { auto: true },
  ],
});

export { expect };

export async function flowStep<T>(
  testRef: typeof test,
  log: FlowLog,
  title: string,
  fn: () => Promise<T>,
): Promise<T> {
  log.step += 1;
  log.currentStep = title;
  log.line(`STEP ${log.step}: ${title}`);
  return testRef.step(`${log.step}. ${title}`, fn);
}

export async function writeFailureReport(
  testInfo: TestInfo,
  log: FlowLog,
  extra?: { requestId?: string | null },
): Promise<void> {
  const flow = flowName(testInfo);
  const file = path.resolve('logs', `e2e-failure-${flow}.md`);
  const last10 = log.apiEvents.slice(-10);
  const requestIds = [...new Set(last10.map((e) => e.requestId).filter(Boolean) as string[])];
  if (extra?.requestId) requestIds.push(extra.requestId);
  const backendLines = backendLinesFor(requestIds);
  const attachments = testInfo.attachments
    .map((a) => `- ${a.name}: ${a.path ?? a.body?.toString().slice(0, 200) ?? ''}`)
    .join('\n');
  const md = `# E2E failure — ${flow}

- **Test:** ${testInfo.title}
- **Failing step:** ${log.currentStep}
- **Expected:** see spec ${flow}.spec.ts step "${log.currentStep}"
- **What happened:** test ended with status ${testInfo.status}; see logs/e2e-${flow}.log for the full event stream.

## Artifacts
${attachments || '- (none)'}
- Trace/screenshot/video are under logs/e2e-artifacts (retain-on-failure / on-first-retry).

## Last 10 API calls
${last10.map((e) => `- ${e.method} ${e.url} -> ${e.status ?? 'ERR'} (${e.ms}ms) reqId=${e.requestId ?? '-'}`).join('\n') || '- none'}

## Console errors
${log.consoleErrors.slice(-10).map((e) => `- ${e}`).join('\n') || '- none'}

## Page errors
${log.pageErrors.slice(-5).map((e) => `- ${e}`).join('\n') || '- none'}

## Failed requests
${log.failedRequests.slice(-10).map((e) => `- ${e}`).join('\n') || '- none'}

## Backend log lines (matched by requestId)
${backendLines.map((l) => `- \`${l}\``).join('\n') || '- none found in Backend/logs/app.log'}

## Diagnosis — failing layer: **${classify(log)}**
`;
  fs.writeFileSync(file, md);
}
