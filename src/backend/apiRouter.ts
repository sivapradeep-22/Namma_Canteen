import express from 'express';
import {
  addIngredient,
  addStaffMember,
  adjustIngredientStock,
  adjustStudentWallet,
  advanceOrderStatus,
  archiveMenuItem,
  assignStaffStall,
  cancelOrder,
  expireReadyOrder,
  freezeStudentCard,
  getBootstrapSnapshot,
  loginWithDemoAccount,
  loginWithEmailPassword,
  markAllNotificationsRead,
  markNotificationRead,
  placeStudentOrder,
  placeWalkInOrder,
  publishAnnouncement,
  recordCounterPayment,
  recordWastage,
  registerStudentAccount,
  resetDemoDatabase,
  saveMenuItem,
  savePickupSlot,
  saveStall,
  submitComplaint,
  submitFeedback,
  syncFirebaseGoogleUser,
  tapInStudentCard,
  toggleMenuItemAvailability,
  toggleSlotActive,
  toggleStaffPermission,
  toggleStallActive,
  toggleUserStatus,
  topUpStudentWallet,
  unfreezeStudentCard,
  updateComplaint,
  updateMenuItemPrice,
  updateMenuItemStock,
  updateStudentProfile,
  updateSystemSettings,
  verifyAndCollectToken,
} from './canteenService.ts';
import { sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { AppError, toErrorEnvelope } from '../lib/security.ts';
import {
  optionalAuth,
  requireAuth,
  requirePermission,
  requireRole,
  type AuthRequest,
} from '../middleware/auth.ts';
import { registerSseClient } from '../realtime/hub.ts';

function handleRoute(
  fn: (req: AuthRequest, res: express.Response) => Promise<void>,
): express.RequestHandler {
  return (req, res) => {
    Promise.resolve(fn(req as AuthRequest, res)).catch((err) => {
      const { status, body } = toErrorEnvelope(err);
      res.status(status).json(body);
    });
  };
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));

  router.get(
    '/health',
    handleRoute(async (_req, res) => {
      await db.execute(sql`SELECT 1`);
      res.json({ ok: true, service: 'namma-canteen-api', track: 'track-b' });
    }),
  );

  // Realtime SSE stream
  router.get('/realtime/stream', optionalAuth, (req: AuthRequest, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const unregister = registerSseClient(
      res,
      req.actor ? { userId: req.actor.id, role: req.actor.role } : undefined,
    );
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, at: new Date().toISOString() })}\n\n`);

    req.on('close', () => {
      unregister();
    });
  });

  // Bootstrap snapshot (public catalog when unauthenticated; scoped operational snapshot when authenticated)
  router.get(
    '/bootstrap',
    optionalAuth,
    handleRoute(async (req, res) => {
      const snapshot = await getBootstrapSnapshot(req.actor);
      res.json(snapshot);
    }),
  );

  // Auth routes
  router.post(
    '/auth/login',
    handleRoute(async (req, res) => {
      const { email, password } = req.body ?? {};
      const result = await loginWithEmailPassword(String(email ?? ''), String(password ?? ''));
      res.json(result);
    }),
  );

  router.post(
    '/auth/demo-login',
    handleRoute(async (req, res) => {
      const { emailOrRole } = req.body ?? {};
      const result = await loginWithDemoAccount(String(emailOrRole ?? ''));
      res.json(result);
    }),
  );

  router.post(
    '/auth/register',
    handleRoute(async (req, res) => {
      const { name, email, rollNumber, department, password, pin } = req.body ?? {};
      const result = await registerStudentAccount({
        name: String(name ?? ''),
        email: String(email ?? ''),
        rollNumber: String(rollNumber ?? ''),
        department: String(department ?? ''),
        password: String(password ?? ''),
        pin: String(pin ?? ''),
      });
      res.status(201).json(result);
    }),
  );

  router.post(
    '/auth/firebase',
    handleRoute(async (req, res) => {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Missing Firebase ID token.');
      }
      const idToken = authHeader.slice('Bearer '.length).trim();
      const decoded = await adminAuth.verifyIdToken(idToken);
      const user = await syncFirebaseGoogleUser(decoded);
      res.json(user);
    }),
  );

  router.get(
    '/auth/me',
    requireAuth,
    handleRoute(async (req, res) => {
      res.json({ actor: req.actor });
    }),
  );

  router.patch(
    '/profile',
    requireAuth,
    handleRoute(async (req, res) => {
      const { name, department, dietaryPreferences, preferences } = req.body ?? {};
      await updateStudentProfile(req.actor!, {
        name: String(name ?? ''),
        department: String(department ?? ''),
        dietaryPreferences: Array.isArray(dietaryPreferences) ? dietaryPreferences : [],
        preferences,
      });
      res.json({ ok: true });
    }),
  );

  // Student ID Card & Tap-In
  router.post(
    '/cards/tap-in',
    requireAuth,
    requireRole('student'),
    handleRoute(async (req, res) => {
      const result = await tapInStudentCard(req.actor!, String(req.body?.pin ?? ''));
      res.json(result);
    }),
  );

  router.post(
    '/cards/freeze',
    requireAuth,
    requireRole('student'),
    handleRoute(async (req, res) => {
      const result = await freezeStudentCard(req.actor!);
      res.json(result);
    }),
  );

  router.post(
    '/cards/unfreeze',
    requireAuth,
    requireRole('student'),
    handleRoute(async (req, res) => {
      const result = await unfreezeStudentCard(req.actor!, String(req.body?.pin ?? ''));
      res.json(result);
    }),
  );

  // Wallet
  router.post(
    '/wallet/top-up',
    requireAuth,
    requireRole('student'),
    handleRoute(async (req, res) => {
      const amount = Number(req.body?.amount);
      const idempotencyKey = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined;
      const result = await topUpStudentWallet(req.actor!, amount, idempotencyKey);
      res.json(result);
    }),
  );

  router.post(
    '/admin/wallets/:studentId/adjust',
    requireAuth,
    requireRole('admin'),
    handleRoute(async (req, res) => {
      const delta = Number(req.body?.delta);
      const reason = String(req.body?.reason ?? '');
      const result = await adjustStudentWallet(req.actor!, String(req.params['studentId']), delta, reason);
      res.json(result);
    }),
  );

  // Student Orders & Cancellation
  router.post(
    '/orders',
    requireAuth,
    requireRole('student'),
    handleRoute(async (req, res) => {
      const result = await placeStudentOrder(req.actor!, req.body ?? {});
      res.status(result.deduplicated ? 200 : 201).json(result);
    }),
  );

  router.post(
    '/orders/:id/cancel',
    requireAuth,
    handleRoute(async (req, res) => {
      const order = await cancelOrder(
        req.actor!,
        String(req.params['id']),
        String(req.body?.reasonCode ?? ''),
        typeof req.body?.note === 'string' ? req.body.note : undefined,
      );
      res.json({ order });
    }),
  );

  // Staff Operations
  router.post(
    '/staff/orders/walk-in',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('ORDER_ON_BEHALF'),
    handleRoute(async (req, res) => {
      const result = await placeWalkInOrder(req.actor!, req.body ?? {});
      res.status(201).json(result);
    }),
  );

  router.patch(
    '/staff/orders/:id/status',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('ORDER_STATUS'),
    handleRoute(async (req, res) => {
      const order = await advanceOrderStatus(req.actor!, String(req.params['id']), req.body?.nextStatus);
      res.json({ order });
    }),
  );

  router.post(
    '/staff/orders/:id/expire',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('ORDER_STATUS'),
    handleRoute(async (req, res) => {
      const order = await expireReadyOrder(
        req.actor!,
        String(req.params['id']),
        Boolean(req.body?.forceDemo),
      );
      res.json({ order });
    }),
  );

  router.post(
    '/staff/tokens/verify',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('ORDER_STATUS'),
    handleRoute(async (req, res) => {
      const result = await verifyAndCollectToken(
        req.actor!,
        String(req.body?.tokenInput ?? ''),
        Boolean(req.body?.recordCashIfPending),
      );
      res.json(result);
    }),
  );

  router.post(
    '/staff/payments/:id/record',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('CASH_RECORD'),
    handleRoute(async (req, res) => {
      await recordCounterPayment(
        req.actor!,
        String(req.params['id']),
        req.body?.method === 'card_counter' ? 'card_counter' : 'cash_counter',
      );
      res.json({ ok: true });
    }),
  );

  // Menu & Inventory Management
  router.post(
    '/menu-items',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('MENU_EDIT'),
    handleRoute(async (req, res) => {
      const result = await saveMenuItem(req.actor!, req.body ?? {});
      res.status(201).json(result);
    }),
  );

  router.patch(
    '/menu-items/:id',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('MENU_EDIT'),
    handleRoute(async (req, res) => {
      const result = await saveMenuItem(req.actor!, { ...(req.body ?? {}), id: String(req.params['id']) });
      res.json(result);
    }),
  );

  router.patch(
    '/menu-items/:id/availability',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('AVAILABILITY_TOGGLE'),
    handleRoute(async (req, res) => {
      const result = await toggleMenuItemAvailability(req.actor!, String(req.params['id']));
      res.json(result);
    }),
  );

  router.patch(
    '/menu-items/:id/price',
    requireAuth,
    requireRole('admin'),
    requirePermission('PRICE_EDIT'),
    handleRoute(async (req, res) => {
      await updateMenuItemPrice(req.actor!, String(req.params['id']), Number(req.body?.newPrice));
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/menu-items/:id/stock',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('STOCK_EDIT'),
    handleRoute(async (req, res) => {
      await updateMenuItemStock(
        req.actor!,
        String(req.params['id']),
        Number(req.body?.deltaOrAbsolute),
        req.body?.mode === 'set' ? 'set' : 'add',
        String(req.body?.reason ?? ''),
      );
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/menu-items/:id',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('MENU_EDIT'),
    handleRoute(async (req, res) => {
      await archiveMenuItem(req.actor!, String(req.params['id']));
      res.json({ ok: true });
    }),
  );

  router.post(
    '/inventory/ingredients',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('STOCK_EDIT'),
    handleRoute(async (req, res) => {
      const result = await addIngredient(req.actor!, req.body ?? {});
      res.status(201).json(result);
    }),
  );

  router.post(
    '/inventory/ingredients/:id/adjust',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('STOCK_EDIT'),
    handleRoute(async (req, res) => {
      await adjustIngredientStock(
        req.actor!,
        String(req.params['id']),
        Number(req.body?.delta),
        String(req.body?.reason ?? ''),
        req.body?.type === 'delivery' ? 'delivery' : 'adjustment',
      );
      res.json({ ok: true });
    }),
  );

  router.post(
    '/inventory/wastage',
    requireAuth,
    requireRole('staff', 'admin'),
    requirePermission('STOCK_EDIT'),
    handleRoute(async (req, res) => {
      await recordWastage(
        req.actor!,
        String(req.body?.foodItemId ?? ''),
        Number(req.body?.portions),
        String(req.body?.reason ?? ''),
      );
      res.status(201).json({ ok: true });
    }),
  );

  // Admin Stalls, Slots, Users, Permissions, Settings
  router.post(
    '/admin/stalls',
    requireAuth,
    requireRole('admin'),
    handleRoute(async (req, res) => {
      const result = await saveStall(req.actor!, req.body ?? {});
      res.status(req.body?.id ? 200 : 201).json(result);
    }),
  );

  router.patch(
    '/admin/stalls/:id/toggle',
    requireAuth,
    requireRole('admin'),
    handleRoute(async (req, res) => {
      await toggleStallActive(String(req.params['id']));
      res.json({ ok: true });
    }),
  );

  router.post(
    '/admin/pickup-slots',
    requireAuth,
    requireRole('admin'),
    handleRoute(async (req, res) => {
      const result = await savePickupSlot(req.body ?? {});
      res.status(req.body?.id ? 200 : 201).json(result);
    }),
  );

  router.patch(
    '/admin/pickup-slots/:id/toggle',
    requireAuth,
    requireRole('admin'),
    handleRoute(async (req, res) => {
      await toggleSlotActive(String(req.params['id']));
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/admin/users/:id/toggle-status',
    requireAuth,
    requireRole('admin'),
    requirePermission('USER_MANAGE'),
    handleRoute(async (req, res) => {
      const result = await toggleUserStatus(req.actor!, String(req.params['id']));
      res.json(result);
    }),
  );

  router.post(
    '/admin/staff',
    requireAuth,
    requireRole('admin'),
    requirePermission('USER_MANAGE'),
    handleRoute(async (req, res) => {
      const result = await addStaffMember(req.actor!, req.body ?? {});
      res.status(201).json(result);
    }),
  );

  router.patch(
    '/admin/staff/:id/assign-stall',
    requireAuth,
    requireRole('admin'),
    requirePermission('USER_MANAGE'),
    handleRoute(async (req, res) => {
      await assignStaffStall(String(req.params['id']), String(req.body?.stallId ?? ''));
      res.json({ ok: true });
    }),
  );

  router.patch(
    '/admin/staff/:id/permissions',
    requireAuth,
    requireRole('admin'),
    requirePermission('USER_MANAGE'),
    handleRoute(async (req, res) => {
      await toggleStaffPermission(req.actor!, String(req.params['id']), req.body?.code);
      res.json({ ok: true });
    }),
  );

  // Complaints, Feedback, Notifications, Announcements
  router.post(
    '/complaints',
    requireAuth,
    requireRole('student'),
    handleRoute(async (req, res) => {
      const result = await submitComplaint(req.actor!, req.body ?? {});
      res.status(201).json(result);
    }),
  );

  router.patch(
    '/admin/complaints/:id',
    requireAuth,
    requireRole('admin', 'staff'),
    handleRoute(async (req, res) => {
      await updateComplaint(req.actor!, String(req.params['id']), req.body ?? {});
      res.json({ ok: true });
    }),
  );

  router.post(
    '/feedback',
    requireAuth,
    requireRole('student'),
    handleRoute(async (req, res) => {
      const result = await submitFeedback(req.actor!, req.body ?? {});
      res.status(201).json(result);
    }),
  );

  router.patch(
    '/notifications/:id/read',
    requireAuth,
    handleRoute(async (req, res) => {
      await markNotificationRead(req.actor!, String(req.params['id']));
      res.json({ ok: true });
    }),
  );

  router.post(
    '/notifications/read-all',
    requireAuth,
    handleRoute(async (req, res) => {
      await markAllNotificationsRead(req.actor!, req.body?.role ?? req.actor!.role);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/admin/announcements',
    requireAuth,
    requireRole('admin'),
    handleRoute(async (req, res) => {
      const result = await publishAnnouncement(req.actor!, req.body ?? {});
      res.status(201).json(result);
    }),
  );

  router.patch(
    '/admin/settings',
    requireAuth,
    requireRole('admin'),
    requirePermission('SETTINGS_EDIT'),
    handleRoute(async (req, res) => {
      await updateSystemSettings(req.actor!, req.body ?? {});
      res.json({ ok: true });
    }),
  );

  router.post(
    '/admin/reset-demo',
    requireAuth,
    requireRole('admin'),
    requirePermission('SETTINGS_EDIT'),
    handleRoute(async (req, res) => {
      await resetDemoDatabase(req.actor!);
      res.json({ ok: true });
    }),
  );

  // Unknown API route returns JSON 404
  router.use((_req, res) => {
    res.status(404).json({ code: 'NOT_FOUND', message: 'API endpoint not found.' });
  });

  return router;
}
