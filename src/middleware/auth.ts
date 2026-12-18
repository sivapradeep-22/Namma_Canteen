import { eq } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/index.ts';
import { profiles } from '../db/schema.ts';
import { ensureDatabaseSeeded } from '../db/seed.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { AppError, verifySessionToken } from '../lib/security.ts';
import type { PermissionCode, UserRole } from '../types/domain.ts';

export interface AuthenticatedActor {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: 'active' | 'suspended' | 'offboarded';
  permissions: PermissionCode[];
  assignedStallIds: string[];
  canteenId: string | null;
}

export interface AuthRequest extends Request {
  actor?: AuthenticatedActor;
}

async function resolveActorFromToken(token: string): Promise<AuthenticatedActor> {
  await ensureDatabaseSeeded();

  // 1. Check server-signed session token first (Email/Password & Demo quick sign-in)
  const sessionPayload = verifySessionToken(token);
  if (sessionPayload) {
    const rows = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, sessionPayload.sub))
      .limit(1);
    const user = rows[0];
    if (!user) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Session user no longer exists.');
    }
    if (user.status !== 'active') {
      throw new AppError(403, 'ACCOUNT_INACTIVE', `Your account is ${user.status}. Please contact an administrator.`);
    }
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      status: user.status,
      permissions: user.permissions ?? [],
      assignedStallIds: user.assignedStallIds ?? [],
      canteenId: user.canteenId ?? 'canteen-1',
    };
  }

  // 2. Otherwise verify Firebase Google ID token via firebase-admin
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? '').toLowerCase();
    const byUid = await db.select().from(profiles).where(eq(profiles.firebaseUid, decoded.uid)).limit(1);
    let user = byUid[0];

    if (!user && email) {
      const byEmail = await db.select().from(profiles).where(eq(profiles.email, email)).limit(1);
      if (byEmail[0]) {
        const updated = await db
          .update(profiles)
          .set({ firebaseUid: decoded.uid, updatedAt: new Date() })
          .where(eq(profiles.id, byEmail[0].id))
          .returning();
        user = updated[0];
      }
    }

    if (!user) {
      throw new AppError(401, 'PROFILE_NOT_PROVISIONED', 'Please complete Firebase sign-in handshake first.');
    }
    if (user.status !== 'active') {
      throw new AppError(403, 'ACCOUNT_INACTIVE', `Your account is ${user.status}.`);
    }

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      status: user.status,
      permissions: user.permissions ?? [],
      assignedStallIds: user.assignedStallIds ?? [],
      canteenId: user.canteenId ?? 'canteen-1',
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired authentication token.');
  }
}

export async function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next();
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next();
    return;
  }
  try {
    req.actor = await resolveActorFromToken(token);
  } catch {
    // Optional auth treats invalid token as unauthenticated
  }
  next();
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  const queryToken = typeof req.query['token'] === 'string' ? req.query['token'].trim() : '';
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : queryToken;

  if (!bearerToken) {
    res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Authentication required. Missing Bearer token.' });
    return;
  }

  try {
    req.actor = await resolveActorFromToken(bearerToken);
    next();
  } catch (err) {
    if (err instanceof AppError) {
      res.status(err.status).json({ code: err.code, message: err.message, details: err.details });
      return;
    }
    res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Invalid or expired session.' });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.actor) {
      res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.actor.role)) {
      res.status(403).json({
        code: 'UNAUTHORIZED',
        message: `This action requires one of: ${roles.join(', ')}.`,
      });
      return;
    }
    next();
  };
}

export function requirePermission(code: PermissionCode) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.actor) {
      res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Authentication required.' });
      return;
    }
    if (req.actor.role === 'admin') {
      next();
      return;
    }
    if (req.actor.role === 'staff' && req.actor.permissions.includes(code)) {
      next();
      return;
    }
    res.status(403).json({
      code: 'PERMISSION_DENIED',
      message: `Missing required permission: ${code}.`,
    });
  };
}
