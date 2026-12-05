import { jwtVerify, SignJWT } from 'jose';
import { env } from '../../config/env.js';
import { AppError } from '../../errors.js';

const issuer = 'accounting-manager';
const audience = 'accounting-manager-api';

export function signingKey(): Uint8Array {
  const secret = env.nodeEnv === 'test' ? env.jwtTestSecret : env.jwtSecret;
  if (!secret || (env.nodeEnv !== 'test' && secret.length < 32)) {
    throw new AppError('INTERNAL', 'JWT_SECRET must contain at least 32 characters.', {
      layer: 'infrastructure',
    });
  }
  return new TextEncoder().encode(secret);
}

export async function createAccessToken(userId: string, email: string): Promise<string> {
  return new SignJWT({ email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(signingKey());
}

export async function verifyAccessToken(token: string): Promise<string> {
  const key = signingKey();
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ['HS256'],
      issuer,
      audience,
    });
    if (typeof payload.sub !== 'string') throw new Error('Missing token subject.');
    return payload.sub;
  } catch {
    throw new AppError('UNAUTHENTICATED', 'The access token is invalid or expired.', {
      layer: 'auth',
    });
  }
}
