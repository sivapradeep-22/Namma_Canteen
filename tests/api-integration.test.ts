import 'dotenv/config';
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createApiRouter } from '../src/backend/apiRouter.ts';
import { pool } from '../src/db/index.ts';
import { ensureDatabaseSeeded } from '../src/db/seed.ts';

let server: http.Server;
let baseUrl = '';

async function api<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const res = await fetch(`${baseUrl}/api${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  const data = text ? (JSON.parse(text) as T) : ({} as T);
  return { status: res.status, data };
}

async function demoLogin(emailOrRole: string): Promise<{ token: string; userId: string }> {
  const res = await api<{ token: string; userId: string }>('/auth/demo-login', {
    method: 'POST',
    body: { emailOrRole },
  });
  assert.equal(res.status, 200, `Expected 200 for demo-login ${emailOrRole}`);
  assert.ok(res.data.token);
  return res.data;
}

describe('Namma Canteen Track B PostgreSQL & API Integration', () => {
  before(async () => {
    const app = express();
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr !== 'string') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
    await ensureDatabaseSeeded(true);
  });

  after(async () => {
    await ensureDatabaseSeeded(true);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  });

  it('1. Health & idempotent database seeding', async () => {
    const health = await api<{ ok: boolean; track: string }>('/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.track, 'track-b');

    await ensureDatabaseSeeded(false);
    const bootstrap = await api<{
      canteen: { code: string };
      menuItems: unknown[];
      orders: unknown[];
      students: unknown[];
      demoAccounts: Array<{ email: string; role: string }>;
    }>('/bootstrap');
    assert.equal(bootstrap.status, 200);
    assert.equal(bootstrap.data.canteen.code, 'NC');
    assert.equal(bootstrap.data.menuItems.length, 12);
    // Unauthenticated bootstrap isolates student financial & order records
    assert.equal(bootstrap.data.orders.length, 0);
    assert.equal(bootstrap.data.students.length, 0);
    assert.ok(bootstrap.data.demoAccounts.length >= 6);
  });

  it('2. Auth, password lockout (5 failed attempts), registration & server RBAC', async () => {
    // Register a brand new student
    const reg = await api<{ token: string; role: string; email: string; cardUid: string }>(
      '/auth/register',
      {
        method: 'POST',
        body: {
          name: 'Priya Menon',
          email: 'priya.test@campus.edu',
          rollNumber: 'CS24B099',
          department: 'Computer Science',
          password: 'Password123',
          pin: '5678',
        },
      },
    );
    assert.equal(reg.status, 201);
    assert.equal(reg.data.role, 'student');
    assert.ok(reg.data.cardUid.startsWith('NC-CARD-'));

    // Login succeeds with valid password
    const validLogin = await api<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'priya.test@campus.edu', password: 'Password123' },
    });
    assert.equal(validLogin.status, 200);

    // 5 failed password attempts trigger 423 LOGIN_LOCKED
    for (let attempt = 1; attempt <= 4; attempt++) {
      const fail = await api<{ code: string }>('/auth/login', {
        method: 'POST',
        body: { email: 'priya.test@campus.edu', password: 'WrongPassword' },
      });
      assert.equal(fail.status, 401);
      assert.equal(fail.data.code, 'INVALID_CREDENTIALS');
    }
    const fifth = await api<{ code: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'priya.test@campus.edu', password: 'WrongPassword' },
    });
    assert.equal(fifth.status, 423);
    assert.equal(fifth.data.code, 'LOGIN_LOCKED');

    const lockedEvenCorrect = await api<{ code: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'priya.test@campus.edu', password: 'Password123' },
    });
    assert.equal(lockedEvenCorrect.status, 423);

    // RBAC: Student blocked from admin price edit (403)
    const student = await demoLogin('ananya.k@campus.edu');
    const studentPriceRes = await api('/menu-items/item-1/price', {
      method: 'PATCH',
      token: student.token,
      body: { newPrice: 999 },
    });
    assert.equal(studentPriceRes.status, 403);

    // RBAC: Staff without PRICE_EDIT / ORDER_CANCEL blocked (403)
    const staffLakshmi = await demoLogin('lakshmi.staff@campus.edu');
    const staffPriceRes = await api('/menu-items/item-1/price', {
      method: 'PATCH',
      token: staffLakshmi.token,
      body: { newPrice: 999 },
    });
    assert.equal(staffPriceRes.status, 403);

    const staffCancelRes = await api('/orders/ord-3/cancel', {
      method: 'POST',
      token: staffLakshmi.token,
      body: { reasonCode: 'TEST' },
    });
    assert.equal(staffCancelRes.status, 403);
  });

  it('3. Card security: tap-in PIN, 5-attempt lockout, freeze/unfreeze', async () => {
    // Use divya.n@campus.edu for card lock test
    const divya = await demoLogin('divya.n@campus.edu');

    // Valid PIN tap-in works
    const tapOk = await api<{ ok: boolean; cardUid: string }>('/cards/tap-in', {
      method: 'POST',
      token: divya.token,
      body: { pin: '1234' },
    });
    assert.equal(tapOk.status, 200);
    assert.equal(tapOk.data.ok, true);

    // Freeze blocks wallet checkout & tap-in, unfreeze requires valid PIN
    const freeze = await api<{ isFrozen: boolean }>('/cards/freeze', {
      method: 'POST',
      token: divya.token,
    });
    assert.equal(freeze.status, 200);
    assert.equal(freeze.data.isFrozen, true);

    const blockedOrder = await api<{ code: string }>('/orders', {
      method: 'POST',
      token: divya.token,
      body: {
        items: [{ foodItemId: 'item-5', quantity: 1 }],
        paymentMethod: 'wallet',
        pickupSlotId: 'slot-5',
      },
    });
    assert.equal(blockedOrder.status, 403);
    assert.equal(blockedOrder.data.code, 'CARD_FROZEN');

    const badUnfreeze = await api<{ code: string }>('/cards/unfreeze', {
      method: 'POST',
      token: divya.token,
      body: { pin: '0000' },
    });
    assert.equal(badUnfreeze.status, 401);
    assert.equal(badUnfreeze.data.code, 'INVALID_PIN');

    const goodUnfreeze = await api<{ isFrozen: boolean }>('/cards/unfreeze', {
      method: 'POST',
      token: divya.token,
      body: { pin: '1234' },
    });
    assert.equal(goodUnfreeze.status, 200);
    assert.equal(goodUnfreeze.data.isFrozen, false);

    // 5 failed PINs lock card for 10 minutes
    for (let i = 1; i <= 4; i++) {
      const failPin = await api<{ code: string }>('/cards/tap-in', {
        method: 'POST',
        token: divya.token,
        body: { pin: '9999' },
      });
      assert.equal(failPin.status, 401);
      assert.equal(failPin.data.code, 'INVALID_PIN');
    }
    const lockPin = await api<{ code: string }>('/cards/tap-in', {
      method: 'POST',
      token: divya.token,
      body: { pin: '9999' },
    });
    assert.equal(lockPin.status, 423);
    assert.equal(lockPin.data.code, 'PIN_LOCKED');
  });

  it('4. Atomic checkout: sequential NC-XXX token, wallet debit, idempotency, BR-03, BR-17, BR-22', async () => {
    // BR-22: karthik.s@campus.edu has no lunch tap-in, so ordering Chicken Dum Biryani (requiresLunchCheckIn: true) fails with CHECKIN_REQUIRED
    const karthik = await demoLogin('karthik.s@campus.edu');
    const lunchBlocked = await api<{ code: string }>('/orders', {
      method: 'POST',
      token: karthik.token,
      body: {
        items: [{ foodItemId: 'item-2', quantity: 1 }],
        paymentMethod: 'wallet',
        pickupSlotId: 'slot-4',
      },
    });
    assert.equal(lunchBlocked.status, 403);
    assert.equal(lunchBlocked.data.code, 'CHECKIN_REQUIRED');

    // ananya.k@campus.edu already has 2 active orders (ord-1, ord-2) and wallet balance 485
    const ananya = await demoLogin('ananya.k@campus.edu');
    const idempKey = 'test-idemp-ord-001';

    const firstPlace = await api<{ order: { id: string; token: string; total: number }; deduplicated: boolean }>(
      '/orders',
      {
        method: 'POST',
        token: ananya.token,
        body: {
          items: [{ foodItemId: 'item-5', quantity: 1 }], // Filter Coffee ₹25
          paymentMethod: 'wallet',
          pickupSlotId: 'slot-5',
          idempotencyKey: idempKey,
        },
      },
    );
    assert.equal(firstPlace.status, 201);
    assert.equal(firstPlace.data.deduplicated, false);
    assert.equal(firstPlace.data.order.token, 'NC-007');
    assert.equal(firstPlace.data.order.total, 25);

    // Same idempotencyKey deduplicates cleanly without double charging
    const dupIdemp = await api<{ order: { token: string }; deduplicated: boolean }>('/orders', {
      method: 'POST',
      token: ananya.token,
      body: {
        items: [{ foodItemId: 'item-5', quantity: 1 }],
        paymentMethod: 'wallet',
        pickupSlotId: 'slot-5',
        idempotencyKey: idempKey,
      },
    });
    assert.equal(dupIdemp.status, 200);
    assert.equal(dupIdemp.data.deduplicated, true);
    assert.equal(dupIdemp.data.order.token, 'NC-007');

    // Verify wallet balance dropped by exactly 25 (485 -> 460) and stock dropped by 1 (45 -> 44)
    const ananyaBoot = await api<{
      wallets: Record<string, { balance: number }>;
      menuItems: Array<{ id: string; stockCount: number }>;
    }>('/bootstrap', { token: ananya.token });
    assert.equal(ananyaBoot.data.wallets['stu-1'].balance, 460);
    const coffee = ananyaBoot.data.menuItems.find((m) => m.id === 'item-5');
    assert.equal(coffee?.stockCount, 44);

    // BR-03: Now Ananya has 3 active orders (ord-1, ord-2, NC-007), so placing a 4th fails with MAX_ACTIVE_ORDERS_EXCEEDED
    const fourthBlocked = await api<{ code: string }>('/orders', {
      method: 'POST',
      token: ananya.token,
      body: {
        items: [{ foodItemId: 'item-12', quantity: 1 }],
        paymentMethod: 'wallet',
        pickupSlotId: 'slot-5',
      },
    });
    assert.equal(fourthBlocked.status, 409);
    assert.equal(fourthBlocked.data.code, 'MAX_ACTIVE_ORDERS_EXCEEDED');

    // BR-17: Register a fresh student to test 2-minute duplicate cart guard & confirmDuplicate
    const br17Reg = await api<{ token: string }>('/auth/register', {
      method: 'POST',
      body: {
        name: 'Vikram Rao',
        email: 'vikram.br17@campus.edu',
        rollNumber: 'ME24B010',
        department: 'Mechanical Engineering',
        password: 'Password123',
        pin: '1234',
      },
    });
    assert.equal(br17Reg.status, 201);

    const orderA = await api<{ order: { token: string } }>('/orders', {
      method: 'POST',
      token: br17Reg.data.token,
      body: {
        items: [{ foodItemId: 'item-12', quantity: 1 }],
        paymentMethod: 'wallet',
        pickupSlotId: 'slot-5',
      },
    });
    assert.equal(orderA.status, 201);

    const orderBBlocked = await api<{ code: string }>('/orders', {
      method: 'POST',
      token: br17Reg.data.token,
      body: {
        items: [{ foodItemId: 'item-12', quantity: 1 }],
        paymentMethod: 'wallet',
        pickupSlotId: 'slot-5',
      },
    });
    assert.equal(orderBBlocked.status, 409);
    assert.equal(orderBBlocked.data.code, 'DUPLICATE_CART_SUBMISSION');

    const orderBConfirmed = await api<{ order: { token: string } }>('/orders', {
      method: 'POST',
      token: br17Reg.data.token,
      body: {
        items: [{ foodItemId: 'item-12', quantity: 1 }],
        paymentMethod: 'wallet',
        pickupSlotId: 'slot-5',
        confirmDuplicate: true,
      },
    });
    assert.equal(orderBConfirmed.status, 201);
  });

  it('5. Order lifecycle, snack shortcut (prepStarted=false), cancellation & missed-pickup policy', async () => {
    const staff = await demoLogin('ramesh.staff@campus.edu');
    const admin = await demoLogin('admin@campus.edu');

    // ord-4 is Divya's accepted snack order (item-12, 2x, ₹40, prepStarted=false)
    // Snack direct transition: accepted -> ready keeps prepStarted = false
    const toReady = await api<{ order: { status: string; prepStarted: boolean } }>(
      '/staff/orders/ord-4/status',
      {
        method: 'PATCH',
        token: staff.token,
        body: { nextStatus: 'ready' },
      },
    );
    assert.equal(toReady.status, 200);
    assert.equal(toReady.data.order.status, 'ready');
    assert.equal(toReady.data.order.prepStarted, false);

    // Disable Demo Mode -> forceDemo expiry must fail with 403 DEMO_MODE_REQUIRED
    const disableDemo = await api('/admin/settings', {
      method: 'PATCH',
      token: admin.token,
      body: { demoMode: false },
    });
    assert.equal(disableDemo.status, 200);

    const forceBlocked = await api<{ code: string }>('/staff/orders/ord-4/expire', {
      method: 'POST',
      token: staff.token,
      body: { forceDemo: true },
    });
    assert.equal(forceBlocked.status, 403);
    assert.equal(forceBlocked.data.code, 'DEMO_MODE_REQUIRED');

    // Re-enable Demo Mode and force-expire ord-4 -> 80% refund (₹32) & restock snack
    await api('/admin/settings', {
      method: 'PATCH',
      token: admin.token,
      body: { demoMode: true },
    });

    const beforeBoot = await api<{
      wallets: Record<string, { balance: number }>;
      menuItems: Array<{ id: string; stockCount: number }>;
    }>('/bootstrap', { token: admin.token });
    const divyaBalBefore = beforeBoot.data.wallets['stu-3'].balance;
    const snackStockBefore = beforeBoot.data.menuItems.find((m) => m.id === 'item-12')!.stockCount;

    const expired = await api<{ order: { status: string; missedResolution: string } }>(
      '/staff/orders/ord-4/expire',
      {
        method: 'POST',
        token: staff.token,
        body: { forceDemo: true },
      },
    );
    assert.equal(expired.status, 200);
    assert.equal(expired.data.order.status, 'missed_pickup');
    assert.equal(expired.data.order.missedResolution, 'refunded_80');

    const afterBoot = await api<{
      wallets: Record<string, { balance: number }>;
      menuItems: Array<{ id: string; stockCount: number }>;
    }>('/bootstrap', { token: admin.token });
    assert.equal(afterBoot.data.wallets['stu-3'].balance, divyaBalBefore + 32);
    assert.equal(afterBoot.data.menuItems.find((m) => m.id === 'item-12')!.stockCount, snackStockBefore + 2);

    // Cancel ord-2 (preparing -> prepStarted = true) logs wastage & refunds ₹80 to Ananya
    const balPreCancel = afterBoot.data.wallets['stu-1'].balance;
    const cancelPrep = await api<{ order: { status: string } }>('/orders/ord-2/cancel', {
      method: 'POST',
      token: staff.token,
      body: { reasonCode: 'KITCHEN_ISSUE', note: 'Wok burner maintenance' },
    });
    assert.equal(cancelPrep.status, 200);
    assert.equal(cancelPrep.data.order.status, 'cancelled');

    const postCancelBoot = await api<{
      wallets: Record<string, { balance: number }>;
      wastageRecords: Array<{ reason: string }>;
    }>('/bootstrap', { token: admin.token });
    assert.equal(postCancelBoot.data.wallets['stu-1'].balance, balPreCancel + 80);
    assert.ok(postCancelBoot.data.wastageRecords.some((w) => w.reason.includes('NC-002')));
  });

  it('6. QR verification: valid NCQR passes, reuse returns already_used, tampered fails', async () => {
    const staff = await demoLogin('ramesh.staff@campus.edu');
    const boot = await api<{ orders: Array<{ id: string; token: string; qrPayload?: string }> }>(
      '/bootstrap',
      { token: staff.token },
    );
    const ord1 = boot.data.orders.find((o) => o.id === 'ord-1');
    assert.ok(ord1?.qrPayload);

    // Tampered signature rejected
    const tampered = `${ord1.qrPayload.slice(0, -4)}0000`;
    const badRes = await api<{ ok: boolean; state: string }>('/staff/tokens/verify', {
      method: 'POST',
      token: staff.token,
      body: { tokenInput: tampered },
    });
    assert.equal(badRes.status, 200);
    assert.equal(badRes.data.ok, false);
    assert.equal(badRes.data.state, 'invalid');

    // Valid QR succeeds and transitions ord-1 to collected
    const okRes = await api<{ ok: boolean; state: string }>('/staff/tokens/verify', {
      method: 'POST',
      token: staff.token,
      body: { tokenInput: ord1.qrPayload },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.data.ok, true);
    assert.equal(okRes.data.state, 'collected');

    // Re-scanning same QR returns already_used
    const reuseRes = await api<{ ok: boolean; state: string }>('/staff/tokens/verify', {
      method: 'POST',
      token: staff.token,
      body: { tokenInput: ord1.qrPayload },
    });
    assert.equal(reuseRes.status, 200);
    assert.equal(reuseRes.data.ok, false);
    assert.equal(reuseRes.data.state, 'already_used');
  });

  it('7. Append-only audit_logs trigger rejects UPDATE and DELETE in PostgreSQL', async () => {
    await assert.rejects(
      async () => {
        await pool.query('DELETE FROM audit_logs WHERE id = (SELECT id FROM audit_logs LIMIT 1)');
      },
      /append-only/i,
    );

    await assert.rejects(
      async () => {
        await pool.query(
          "UPDATE audit_logs SET action = 'TAMPERED' WHERE id = (SELECT id FROM audit_logs LIMIT 1)",
        );
      },
      /append-only/i,
    );
  });
});
