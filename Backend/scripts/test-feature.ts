import { mkdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const feature = process.argv[2];
if (!feature || !/^[a-z0-9-]+$/.test(feature)) {
  throw new Error('Provide a feature name using lowercase letters, numbers, and hyphens.');
}

const backendDirectory = process.cwd();
const logsDirectory = resolve(backendDirectory, 'logs');
await mkdir(logsDirectory, { recursive: true });

const outputFile = resolve(logsDirectory, `test-${feature}.json`);
const vitestCli = resolve(backendDirectory, 'node_modules', 'vitest', 'vitest.mjs');
const result = spawnSync(
  process.execPath,
  [
    vitestCli,
    'run',
    `src/modules/${feature}/${feature}.test.ts`,
    '--reporter=verbose',
    '--reporter=json',
    `--outputFile=${outputFile}`,
  ],
  {
    cwd: backendDirectory,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, LOG_LEVEL: process.env.LOG_LEVEL ?? 'debug' },
  },
);

const output = [result.stdout, result.stderr].filter(Boolean).join('');
const logFile = resolve(logsDirectory, `test-${feature}.log`);
await writeFile(logFile, `${output}\nExit code: ${result.status ?? 1}\n`, 'utf8');

if (result.error) {
  throw result.error;
}
if (result.status !== 0) {
  process.exitCode = result.status ?? 1;
}
