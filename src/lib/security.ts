import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { UserRole } from '../types/domain.ts';

const EPHEMERAL_FALLBACK_SECRET = randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const configured = process.env['SESSION_SECRET']?.trim();
  if (configured && configured.length >= 16) return configured;
  return EPHEMERAL_FALLBACK_SECRET;
}

export function hashSecret(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifySecret(plain: string, storedHash: string | null | undefined): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = scryptSync(plain, salt, 64);
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

export interface SessionTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export function signSessionToken(payload: Omit<SessionTokenPayload, 'iat' | 'exp'>, ttlSeconds = 60 * 60 * 12): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: SessionTokenPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `nc1.${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  if (!token.startsWith('nc1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const actualBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!parsed.sub || !parsed.role || typeof parsed.exp !== 'number') return null;
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function signQrToken(orderId: string, token: string, canteenId: string): string {
  const data = `${orderId}|${token}|${canteenId}`;
  return createHmac('sha256', getSessionSecret()).update(data).digest('hex').slice(0, 16);
}

export function verifyQrPayload(rawInput: string): {
  token: string;
  orderId?: string;
  canteenId?: string;
  signatureValid?: boolean;
} {
  const trimmed = rawInput.trim();
  if (trimmed.startsWith('NCQR:')) {
    const parts = trimmed.split(':');
    if (parts.length === 5) {
      const [, orderId, token, canteenId, sig] = parts;
      const expected = signQrToken(orderId, token, canteenId);
      const valid =
        sig.length === expected.length &&
        timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expected, 'utf8'));
      return { token: token.toUpperCase(), orderId, canteenId, signatureValid: valid };
    }
  }
  return { token: trimmed.toUpperCase() };
}

export class AppError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function toErrorEnvelope(err: unknown): {
  status: number;
  body: { code: string; message: string; details?: Record<string, unknown> };
} {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    };
  }
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (pgCode === '23505') {
    return {
      status: 409,
      body: { code: 'DUPLICATE_CONFLICT', message: 'Duplicate record or idempotency key already processed.' },
    };
  }
  if (pgCode === '23514') {
    return {
      status: 400,
      body: { code: 'CONSTRAINT_VIOLATION', message: 'Operation violates a database balance or quantity invariant.' },
    };
  }
  console.error('Unhandled backend error:', err);
  return {
    status: 500,
    body: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred. Please try again.',
    },
  };
}
