import type { Response } from 'express';
import type { UserRole } from '../types/domain.ts';

export interface RealtimeEvent {
  id: string;
  channel: 'orders' | 'menu' | 'wallet' | 'inventory' | 'notifications' | 'settings' | 'complaints' | 'system';
  type: string;
  at: string;
  targetUserId?: string;
  targetRole?: UserRole | 'all';
  payload?: Record<string, unknown>;
}

interface Subscriber {
  id: string;
  userId?: string;
  role?: UserRole;
  res: Response;
}

const subscribers = new Map<string, Subscriber>();

export function registerSseClient(res: Response, identity?: { userId: string; role: UserRole }): () => void {
  const id = `sse_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  subscribers.set(id, { id, userId: identity?.userId, role: identity?.role, res });

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      subscribers.delete(id);
    }
  }, 20_000);

  return () => {
    clearInterval(heartbeat);
    subscribers.delete(id);
  };
}

export function emitRealtimeEvent(event: Omit<RealtimeEvent, 'id' | 'at'>): void {
  const fullEvent: RealtimeEvent = {
    ...event,
    id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
  };
  const serialized = `event: update\ndata: ${JSON.stringify(fullEvent)}\n\n`;

  for (const [id, sub] of subscribers.entries()) {
    const matchesRole =
      !fullEvent.targetRole ||
      fullEvent.targetRole === 'all' ||
      sub.role === 'admin' ||
      sub.role === 'staff' ||
      sub.role === fullEvent.targetRole;

    const matchesUser =
      !fullEvent.targetUserId ||
      sub.role === 'admin' ||
      sub.role === 'staff' ||
      sub.userId === fullEvent.targetUserId;

    if (!matchesRole || !matchesUser) continue;

    try {
      sub.res.write(serialized);
    } catch {
      subscribers.delete(id);
    }
  }
}
