import argon2 from 'argon2';
import { AppError } from '../../errors.js';

export function validatePassword(password: unknown): asserts password is string {
  if (typeof password !== 'string' || password.length < 10) {
    throw new AppError('VALIDATION_ERROR', 'Password must be at least 10 characters long.', {
      layer: 'route/validation',
    });
  }
}

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
}

export function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argon2.verify(hash, password);
}
