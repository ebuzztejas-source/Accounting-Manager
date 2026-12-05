import pino from 'pino';
import { mkdirSync, createWriteStream } from 'node:fs';
import { resolve } from 'node:path';
import { env } from './config/env.js';

const redactedPaths = [
  'password',
  '*.password',
  'password_hash',
  '*.password_hash',
  'token',
  '*.token',
  'authorization',
  'req.headers.authorization',
  'cookie',
  'req.headers.cookie',
];

const streams: pino.StreamEntry[] = [{ stream: process.stdout, level: 'trace' }];

if (env.nodeEnv === 'development') {
  const logDirectory = resolve(process.cwd(), 'logs');
  mkdirSync(logDirectory, { recursive: true });
  streams.push({
    stream: createWriteStream(resolve(logDirectory, 'app.log'), { flags: 'a' }),
    level: 'trace',
  });
}

export const logger = pino(
  {
    level: process.env.LOG_LEVEL ?? (env.nodeEnv === 'test' ? 'silent' : 'info'),
    redact: { paths: redactedPaths, censor: '[REDACTED]' },
    serializers: {
      err: pino.stdSerializers.err,
    },
  },
  pino.multistream(streams),
);
