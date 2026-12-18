import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { db } from '../db/index.ts';
import {
  announcements,
  auditLogs,
  canteens,
  cardPins,
  categories,
  complaints,
  feedback,
  idCards,
  ingredients,
  menuItems,
  notifications,
  orderItems,
  orders,
  payments,
  pickupSlots,
  priceHistory,
  profiles,
  stalls,
  stockTransactions,
  systemSettings,
  walletLedger,
  wallets,
  wastageRecords,
} from '../db/schema.ts';
import { ensureDatabaseSeeded } from '../db/seed.ts';
import {
  AppError,
  hashSecret,
  signQrToken,
  signSessionToken,
  verifyQrPayload,
  verifySecret,
} from '../lib/security.ts';
import type { AuthenticatedActor } from '../middleware/auth.ts';
import { emitRealtimeEvent } from '../realtime/hub.ts';
import type {
  Administrator,
  Allergen,
  CampusContext,
  ComplaintCategory,
  ComplaintPriority,
  ComplaintStatus,
  DietaryTag,
  Order,
  OrderStatus,
  OrderStatusEvent,
  PaymentMethod,
  PermissionCode,
  StaffMember,
  Student,
  StudentPreferences,
  SystemSettings,
  UserRole,
} from '../types/domain.ts';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function computeCartHash(items: Array<{ foodItemId: string; quantity: number }>): string {
  const normalized = [...items]
    .sort((a, b) => a.foodItemId.localeCompare(b.foodItemId))
    .map((i) => `${i.foodItemId}:${i.quantity}`)
    .join('|');
  return createHash('sha256').update(normalized).digest('hex').slice(0, 24);
}

function mapStudentRow(
  profile: typeof profiles.$inferSelect,
  card: typeof idCards.$inferSelect | undefined,
): Student {
  return {
    id: profile.id,
    name: profile.name,
    email: profile.email,
    role: 'student',
    status: profile.status,
    rollNumber: profile.rollNumber ?? 'NC-REG',
    department: profile.department ?? 'General',
    dietaryPreferences: profile.dietaryPreferences ?? [],
    preferences: profile.preferences ?? {
      spiceLevel: 'medium',
      defaultPaymentMethod: 'wallet',
      notifyOrderUpdates: true,
      notifyAnnouncements: true,
      notifyPromos: false,
    },
    idCard: {
      id: card?.id ?? `card-${profile.id}`,
      studentId: profile.id,
      cardUid: card?.cardUid ?? 'NC-CARD-0000',
      demoPinDigest: 'server_protected',
      isFrozen: card?.isFrozen ?? false,
      lastCheckInAt: card?.lastCheckInAt ? card.lastCheckInAt.toISOString() : null,
      failedPinAttempts: card?.failedPinAttempts ?? 0,
      lockedUntil: card?.lockedUntil ? card.lockedUntil.toISOString() : null,
    },
    createdAt: profile.createdAt.toISOString(),
  };
}

function mapStaffRow(profile: typeof profiles.$inferSelect): StaffMember {
  return {
    id: profile.id,
    name: profile.name,
    email: profile.email,
    role: 'staff',
    status: profile.status,
    canteenId: profile.canteenId ?? 'canteen-1',
    permissions: profile.permissions ?? [],
    assignedStallIds: profile.assignedStallIds ?? [],
    createdAt: profile.createdAt.toISOString(),
  };
}

function mapAdminRow(profile: typeof profiles.$inferSelect): Administrator {
  return {
    id: profile.id,
    name: profile.name,
    email: profile.email,
    role: 'admin',
    status: profile.status,
    mfaEnabled: profile.mfaEnabled,
    createdAt: profile.createdAt.toISOString(),
  };
}

function mapOrdersWithItems(
  orderRows: Array<typeof orders.$inferSelect>,
  itemRows: Array<typeof orderItems.$inferSelect>,
): Array<Order & { qrPayload?: string }> {
  const byOrderId = new Map<string, Array<typeof orderItems.$inferSelect>>();
  for (const item of itemRows) {
    const existing = byOrderId.get(item.orderId) ?? [];
    existing.push(item);
    byOrderId.set(item.orderId, existing);
  }

  return orderRows.map((o) => ({
    id: o.id,
    token: o.token,
    canteenId: o.canteenId,
    stallId: o.stallId,
    studentId: o.studentId,
    studentName: o.studentName,
    pickupSlotId: o.pickupSlotId ?? undefined,
    pickupLabel: o.pickupLabel ?? undefined,
    status: o.status as OrderStatus,
    paymentMethod: o.paymentMethod as PaymentMethod,
    paymentStatus: o.paymentStatus as Order['paymentStatus'],
    subtotal: o.subtotal,
    taxAmount: o.taxAmount,
    total: o.total,
    prepStarted: o.prepStarted,
    readyAt: o.readyAt ? o.readyAt.toISOString() : null,
    expiryProcessed: o.expiryProcessed,
    missedResolution: (o.missedResolution as Order['missedResolution']) ?? undefined,
    idempotencyKey: o.idempotencyKey,
    onBehalf: o.onBehalf,
    cancelReasonCode: o.cancelReasonCode ?? undefined,
    cancelNote: o.cancelNote ?? undefined,
    items: (byOrderId.get(o.id) ?? []).map((oi) => ({
      id: oi.id,
      orderId: oi.orderId,
      foodItemId: oi.foodItemId,
      nameSnapshot: oi.nameSnapshot,
      quantity: oi.quantity,
      unitPrice: oi.unitPrice,
      isRestockEligible: oi.isRestockEligible,
      notes: oi.notes ?? undefined,
    })),
    timeline: o.timeline ?? [],
    qrPayload: `NCQR:${o.id}:${o.token}:${o.canteenId}:${signQrToken(o.id, o.token, o.canteenId)}`,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  }));
}

export async function getBootstrapSnapshot(actor?: AuthenticatedActor | null) {
  await ensureDatabaseSeeded();

  const [
    canteenRows,
    stallRows,
    categoryRows,
    slotRows,
    menuRows,
    settingsRows,
    announcementRows,
    feedbackRows,
  ] = await Promise.all([
    db.select().from(canteens).limit(1),
    db.select().from(stalls),
    db.select().from(categories),
    db.select().from(pickupSlots),
    db.select().from(menuItems),
    db.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1),
    db.select().from(announcements).orderBy(desc(announcements.publishedAt)),
    db.select().from(feedback).orderBy(desc(feedback.createdAt)),
  ]);

  const canteen = canteenRows[0];
  const settingsRow = settingsRows[0];

  const settings: SystemSettings = {
    demoMode: settingsRow?.demoMode ?? true,
    taxRatePercent: settingsRow?.taxRatePercent ?? 0,
    maxWalletBalance: settingsRow?.maxWalletBalance ?? 2000,
    gracePeriodMinutes: settingsRow?.gracePeriodMinutes ?? 15,
    dailyTokenLimit: settingsRow?.dailyTokenLimit ?? 900,
    lowStockThreshold: settingsRow?.lowStockThreshold ?? 5,
    lunchCheckInWindowHours: settingsRow?.lunchCheckInWindowHours ?? 3,
    stockDeductionTrigger: (settingsRow?.stockDeductionTrigger as SystemSettings['stockDeductionTrigger']) ?? 'placed',
    closureNotice: settingsRow?.closureNotice ?? '',
    isCanteenClosed: settingsRow?.isCanteenClosed ?? false,
  };

  const campusContext: CampusContext = settingsRow?.campusContext ?? {
    day: 'Wednesday',
    breakPeriod: 'morning_recess',
    weather: 'sunny',
    event: 'regular',
  };

  const mappedCatalog = {
    canteen,
    stalls: stallRows,
    categories: categoryRows.map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description ?? undefined,
      requiresLunchCheckIn: c.requiresLunchCheckIn,
    })),
    pickupSlots: slotRows.map((s) => ({
      id: s.id,
      canteenId: s.canteenId,
      slotTime: s.slotTime,
      label: s.label,
      maxPortions: s.maxPortions,
      portionsBooked: s.portionsBooked,
      maxOrders: s.maxOrders ?? undefined,
      isActive: s.isActive,
    })),
    menuItems: menuRows.map((m) => ({
      id: m.id,
      stallId: m.stallId,
      categoryId: m.categoryId,
      name: m.name,
      tamilName: m.tamilName ?? undefined,
      description: m.description,
      imageUrl: m.imageUrl ?? undefined,
      price: m.price,
      prepMinutes: m.prepMinutes,
      stockCount: m.stockCount,
      dailyCap: m.dailyCap ?? undefined,
      manualAvailable: m.manualAvailable,
      isArchived: m.isArchived,
      isRestockEligible: m.isRestockEligible,
      requiresLunchCheckIn: m.requiresLunchCheckIn,
      isFeatured: m.isFeatured,
      dietaryTags: m.dietaryTags ?? [],
      allergens: m.allergens ?? [],
      version: m.version,
    })),
    announcements: announcementRows.map((a) => ({
      ...a,
      publishedAt: a.publishedAt.toISOString(),
    })),
    feedback: feedbackRows.map((f) => ({
      ...f,
      rating: f.rating as 1 | 2 | 3 | 4 | 5,
      createdAt: f.createdAt.toISOString(),
    })),
    settings,
    campusContext,
  };

  const demoAccounts = settings.demoMode
    ? await db
        .select({
          id: profiles.id,
          name: profiles.name,
          email: profiles.email,
          role: profiles.role,
          rollNumber: profiles.rollNumber,
          status: profiles.status,
        })
        .from(profiles)
        .where(inArray(profiles.id, ['stu-1', 'stu-2', 'stu-3', 'staff-1', 'staff-2', 'admin-1']))
    : [];

  if (!actor) {
    return {
      ...mappedCatalog,
      authenticatedUser: null,
      demoAccounts,
      students: [],
      staff: [],
      admin: null,
      wallets: {},
      walletTransactions: [],
      orders: [],
      payments: [],
      ingredients: [],
      stockMovements: [],
      wastageRecords: [],
      notifications: [],
      complaints: [],
      priceHistory: [],
      auditLogs: [],
    };
  }

  if (actor.role === 'student') {
    const [
      studentProfileRows,
      cardRows,
      walletRows,
      ledgerRows,
      orderRows,
      notifRows,
      complaintRows,
    ] = await Promise.all([
      db.select().from(profiles).where(eq(profiles.id, actor.id)).limit(1),
      db.select().from(idCards).where(eq(idCards.studentId, actor.id)).limit(1),
      db.select().from(wallets).where(eq(wallets.studentId, actor.id)).limit(1),
      db
        .select()
        .from(walletLedger)
        .where(eq(walletLedger.studentId, actor.id))
        .orderBy(desc(walletLedger.createdAt)),
      db.select().from(orders).where(eq(orders.studentId, actor.id)).orderBy(desc(orders.createdAt)),
      db
        .select()
        .from(notifications)
        .where(sql`${notifications.userId} = ${actor.id} OR (${notifications.targetRole} IN ('student', 'all') AND ${notifications.userId} IS NULL)`)
        .orderBy(desc(notifications.createdAt)),
      db
        .select()
        .from(complaints)
        .where(eq(complaints.studentId, actor.id))
        .orderBy(desc(complaints.createdAt)),
    ]);

    const orderIds = orderRows.map((o) => o.id);
    const [itemRows, paymentRows] =
      orderIds.length > 0
        ? await Promise.all([
            db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)),
            db.select().from(payments).where(inArray(payments.orderId, orderIds)).orderBy(desc(payments.createdAt)),
          ])
        : [[], []];

    const mappedStudent = studentProfileRows[0] ? mapStudentRow(studentProfileRows[0], cardRows[0]) : null;
    const w = walletRows[0];

    return {
      ...mappedCatalog,
      authenticatedUser: mappedStudent,
      demoAccounts,
      students: mappedStudent ? [mappedStudent] : [],
      staff: [],
      admin: null,
      wallets: w
        ? {
            [w.studentId]: {
              studentId: w.studentId,
              balance: w.balance,
              maxBalance: w.maxBalance,
              version: w.version,
            },
          }
        : {},
      walletTransactions: ledgerRows.map((l) => ({
        id: l.id,
        studentId: l.studentId,
        type: l.type,
        amount: l.amount,
        balanceAfter: l.balanceAfter,
        reference: l.reference,
        reason: l.reason ?? undefined,
        idempotencyKey: l.idempotencyKey ?? undefined,
        createdAt: l.createdAt.toISOString(),
      })),
      orders: mapOrdersWithItems(orderRows, itemRows),
      payments: paymentRows.map((p) => ({
        ...p,
        method: p.method as PaymentMethod,
        status: p.status as Order['paymentStatus'],
        recordedBy: p.recordedBy ?? undefined,
        note: p.note ?? undefined,
        createdAt: p.createdAt.toISOString(),
      })),
      ingredients: [],
      stockMovements: [],
      wastageRecords: [],
      notifications: notifRows.map((n) => ({
        ...n,
        userId: n.userId ?? undefined,
        type: n.type as 'order' | 'pickup' | 'payment' | 'stock' | 'complaint' | 'system',
        createdAt: n.createdAt.toISOString(),
      })),
      complaints: complaintRows.map((c) => ({
        ...c,
        orderId: c.orderId ?? undefined,
        tokenSnapshot: c.tokenSnapshot ?? undefined,
        stallId: c.stallId ?? undefined,
        category: c.category as ComplaintCategory,
        priority: c.priority as ComplaintPriority,
        status: c.status as ComplaintStatus,
        assigneeName: c.assigneeName ?? undefined,
        resolution: c.resolution ?? undefined,
        internalNote: undefined,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      })),
      priceHistory: [],
      auditLogs: [],
    };
  }

  // Staff or Admin full operational snapshot
  const [
    allProfiles,
    allCards,
    allWallets,
    allLedger,
    allOrders,
    allOrderItems,
    allPayments,
    allIngredients,
    allStockTx,
    allWastage,
    allNotifs,
    allComplaints,
    allPriceHistory,
    allAuditLogs,
  ] = await Promise.all([
    db.select().from(profiles),
    db.select().from(idCards),
    db.select().from(wallets),
    db.select().from(walletLedger).orderBy(desc(walletLedger.createdAt)),
    db.select().from(orders).orderBy(desc(orders.createdAt)),
    db.select().from(orderItems),
    db.select().from(payments).orderBy(desc(payments.createdAt)),
    db.select().from(ingredients),
    db.select().from(stockTransactions).orderBy(desc(stockTransactions.createdAt)),
    db.select().from(wastageRecords).orderBy(desc(wastageRecords.createdAt)),
    db.select().from(notifications).orderBy(desc(notifications.createdAt)),
    db.select().from(complaints).orderBy(desc(complaints.createdAt)),
    db.select().from(priceHistory).orderBy(desc(priceHistory.effectiveAt)),
    actor.role === 'admin' || actor.permissions.includes('AUDIT_VIEW')
      ? db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(250)
      : Promise.resolve([]),
  ]);

  const cardByStudentId = new Map(allCards.map((c) => [c.studentId, c]));
  const studentsList = allProfiles
    .filter((p) => p.role === 'student')
    .map((p) => mapStudentRow(p, cardByStudentId.get(p.id)));
  const staffList = allProfiles.filter((p) => p.role === 'staff').map(mapStaffRow);
  const adminProfile = allProfiles.find((p) => p.role === 'admin');
  const currentActorProfile = allProfiles.find((p) => p.id === actor.id);

  const authenticatedUser = currentActorProfile
    ? currentActorProfile.role === 'admin'
      ? mapAdminRow(currentActorProfile)
      : currentActorProfile.role === 'staff'
        ? mapStaffRow(currentActorProfile)
        : mapStudentRow(currentActorProfile, cardByStudentId.get(currentActorProfile.id))
    : null;

  const walletMap: Record<string, { studentId: string; balance: number; maxBalance: number; version: number }> = {};
  for (const w of allWallets) {
    walletMap[w.studentId] = {
      studentId: w.studentId,
      balance: w.balance,
      maxBalance: w.maxBalance,
      version: w.version,
    };
  }

  return {
    ...mappedCatalog,
    authenticatedUser,
    demoAccounts,
    students: studentsList,
    staff: staffList,
    admin: adminProfile ? mapAdminRow(adminProfile) : null,
    wallets: walletMap,
    walletTransactions: allLedger.map((l) => ({
      id: l.id,
      studentId: l.studentId,
      type: l.type,
      amount: l.amount,
      balanceAfter: l.balanceAfter,
      reference: l.reference,
      reason: l.reason ?? undefined,
      idempotencyKey: l.idempotencyKey ?? undefined,
      createdAt: l.createdAt.toISOString(),
    })),
    orders: mapOrdersWithItems(allOrders, allOrderItems),
    payments: allPayments.map((p) => ({
      ...p,
      method: p.method as PaymentMethod,
      status: p.status as Order['paymentStatus'],
      recordedBy: p.recordedBy ?? undefined,
      note: p.note ?? undefined,
      createdAt: p.createdAt.toISOString(),
    })),
    ingredients: allIngredients.map((i) => ({
      id: i.id,
      foodItemId: i.foodItemId ?? undefined,
      name: i.name,
      unit: i.unit,
      currentStock: i.currentStock,
      reservedStock: i.reservedStock,
      minThreshold: i.minThreshold,
      supplier: i.supplier,
      updatedAt: i.updatedAt.toISOString(),
    })),
    stockMovements: allStockTx.map((s) => ({
      id: s.id,
      targetType: s.targetType,
      targetId: s.targetId,
      targetName: s.targetName,
      type: s.type,
      delta: s.delta,
      unit: s.unit,
      reason: s.reason,
      actorLabel: s.actorLabel,
      orderId: s.orderId ?? undefined,
      createdAt: s.createdAt.toISOString(),
    })),
    wastageRecords: allWastage.map((w) => ({
      ...w,
      createdAt: w.createdAt.toISOString(),
    })),
    notifications: allNotifs.map((n) => ({
      ...n,
      userId: n.userId ?? undefined,
      type: n.type as 'order' | 'pickup' | 'payment' | 'stock' | 'complaint' | 'system',
      createdAt: n.createdAt.toISOString(),
    })),
    complaints: allComplaints.map((c) => ({
      ...c,
      orderId: c.orderId ?? undefined,
      tokenSnapshot: c.tokenSnapshot ?? undefined,
      stallId: c.stallId ?? undefined,
      category: c.category as ComplaintCategory,
      priority: c.priority as ComplaintPriority,
      status: c.status as ComplaintStatus,
      assigneeName: c.assigneeName ?? undefined,
      resolution: c.resolution ?? undefined,
      internalNote: c.internalNote ?? undefined,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
    priceHistory: allPriceHistory.map((p) => ({
      ...p,
      approvedBy: p.approvedBy ?? undefined,
      effectiveAt: p.effectiveAt.toISOString(),
    })),
    auditLogs: allAuditLogs.map((a) => ({
      ...a,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

export async function loginWithEmailPassword(emailInput: string, passwordInput: string) {
  await ensureDatabaseSeeded();
  const email = emailInput.trim().toLowerCase();
  if (!email || !passwordInput) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Email and password are required.');
  }

  const rows = await db.select().from(profiles).where(eq(profiles.email, email)).limit(1);
  const user = rows[0];
  if (!user) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  if (user.loginLockedUntil && user.loginLockedUntil.getTime() > Date.now()) {
    throw new AppError(423, 'LOGIN_LOCKED', 'Account temporarily locked after 5 failed sign-in attempts. Try again in 10 minutes.');
  }

  if (user.status !== 'active') {
    throw new AppError(403, 'ACCOUNT_INACTIVE', `Your account is ${user.status}. Please contact an administrator.`);
  }

  if (!verifySecret(passwordInput, user.passwordHash)) {
    const nextAttempts = user.failedLoginAttempts + 1;
    const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 10 * 60_000) : null;
    await db
      .update(profiles)
      .set({
        failedLoginAttempts: lockedUntil ? 0 : nextAttempts,
        loginLockedUntil: lockedUntil,
        updatedAt: new Date(),
      })
      .where(eq(profiles.id, user.id));

    await db.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: user.id,
      actorLabel: user.name,
      action: 'LOGIN_FAILED',
      entity: 'profile',
      entityId: user.id,
      details: { attempts: nextAttempts, locked: Boolean(lockedUntil) },
    });

    throw new AppError(
      lockedUntil ? 423 : 401,
      lockedUntil ? 'LOGIN_LOCKED' : 'INVALID_CREDENTIALS',
      lockedUntil
        ? '5 incorrect password attempts. Login locked for 10 minutes.'
        : `Invalid email or password (${nextAttempts}/5 attempts).`,
    );
  }

  await db
    .update(profiles)
    .set({ failedLoginAttempts: 0, loginLockedUntil: null, updatedAt: new Date() })
    .where(eq(profiles.id, user.id));

  await db.insert(auditLogs).values({
    id: makeId('aud'),
    actorId: user.id,
    actorLabel: user.name,
    action: 'LOGIN_SUCCESS',
    entity: 'profile',
    entityId: user.id,
    details: { method: 'password', role: user.role },
  });

  const token = signSessionToken({ sub: user.id, email: user.email, role: user.role });
  return { token, role: user.role, userId: user.id, name: user.name, email: user.email };
}

export async function loginWithDemoAccount(emailOrRoleInput: string) {
  await ensureDatabaseSeeded();
  const settingsRows = await db.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1);
  if (!settingsRows[0]?.demoMode) {
    throw new AppError(403, 'DEMO_MODE_REQUIRED', 'Quick demo sign-in is disabled when Demo Mode is turned off.');
  }

  const normalized = emailOrRoleInput.trim().toLowerCase();
  const email =
    normalized === 'student'
      ? 'ananya.k@campus.edu'
      : normalized === 'staff'
        ? 'ramesh.staff@campus.edu'
        : normalized === 'admin'
          ? 'admin@campus.edu'
          : normalized;

  const rows = await db.select().from(profiles).where(eq(profiles.email, email)).limit(1);
  const user = rows[0];
  if (!user) {
    throw new AppError(404, 'DEMO_ACCOUNT_NOT_FOUND', 'Demo account not found.');
  }
  if (user.status !== 'active') {
    throw new AppError(403, 'ACCOUNT_INACTIVE', `Account is ${user.status}.`);
  }

  await db.insert(auditLogs).values({
    id: makeId('aud'),
    actorId: user.id,
    actorLabel: user.name,
    action: 'DEMO_SIGN_IN',
    entity: 'profile',
    entityId: user.id,
    details: { role: user.role },
  });

  const token = signSessionToken({ sub: user.id, email: user.email, role: user.role });
  return { token, role: user.role, userId: user.id, name: user.name, email: user.email };
}

export async function syncFirebaseGoogleUser(decoded: DecodedIdToken) {
  await ensureDatabaseSeeded();
  const email = (decoded.email ?? '').trim().toLowerCase();
  if (!email) {
    throw new AppError(400, 'EMAIL_REQUIRED', 'Google account did not return an email address.');
  }

  const byUid = await db.select().from(profiles).where(eq(profiles.firebaseUid, decoded.uid)).limit(1);
  let user = byUid[0];

  if (!user) {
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

  if (user) {
    if (user.status !== 'active') {
      throw new AppError(403, 'ACCOUNT_INACTIVE', `Your account is ${user.status}.`);
    }
    await db.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: user.id,
      actorLabel: user.name,
      action: 'LOGIN_SUCCESS',
      entity: 'profile',
      entityId: user.id,
      details: { method: 'firebase_google', role: user.role },
    });
    return { role: user.role, userId: user.id, name: user.name, email: user.email };
  }

  // Provision new student profile + wallet + ID card
  const id = makeId('stu');
  const cardId = makeId('card');
  const cardUid = `NC-CARD-${Math.floor(2000 + Math.random() * 7999)}`;
  const displayName = (decoded.name ?? email.split('@')[0] ?? 'Campus Student').trim();

  await db.transaction(async (tx) => {
    await tx.insert(profiles).values({
      id,
      firebaseUid: decoded.uid,
      email,
      name: displayName,
      role: 'student',
      status: 'active',
      rollNumber: `NC${Math.floor(24000 + Math.random() * 5000)}`,
      department: 'Campus Member',
      dietaryPreferences: [],
      preferences: {
        spiceLevel: 'medium',
        defaultPaymentMethod: 'wallet',
        notifyOrderUpdates: true,
        notifyAnnouncements: true,
        notifyPromos: false,
      },
    });
    await tx.insert(wallets).values({ studentId: id, balance: 250, maxBalance: 2000, version: 1 });
    await tx.insert(walletLedger).values({
      id: makeId('wt'),
      studentId: id,
      type: 'top_up',
      amount: 250,
      balanceAfter: 250,
      reference: 'WELCOME-CREDIT',
      reason: 'Starter campus wallet balance',
      actorId: id,
    });
    await tx.insert(idCards).values({
      id: cardId,
      studentId: id,
      cardUid,
      isFrozen: false,
      failedPinAttempts: 0,
    });
    await tx.insert(cardPins).values({
      cardId,
      pinHash: hashSecret('1234'),
    });
    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: id,
      actorLabel: displayName,
      action: 'STUDENT_REGISTERED',
      entity: 'student',
      entityId: id,
      details: { method: 'firebase_google', cardUid },
    });
  });

  return { role: 'student' as UserRole, userId: id, name: displayName, email };
}

export async function registerStudentAccount(input: {
  name: string;
  email: string;
  rollNumber: string;
  department: string;
  password: string;
  pin: string;
}) {
  await ensureDatabaseSeeded();
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  const rollNumber = input.rollNumber.trim().toUpperCase();
  const department = input.department.trim() || 'General';
  const pin = input.pin.trim();

  if (name.length < 2) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Full name must be at least 2 characters.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Please enter a valid email address.');
  }
  if (!rollNumber) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Campus roll number is required.');
  }
  if (input.password.length < 6) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Password must be at least 6 characters.');
  }
  if (!/^\d{4,6}$/.test(pin)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Card PIN must be 4 to 6 numeric digits.');
  }

  const existing = await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.email, email)).limit(1);
  if (existing[0]) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
  }

  const settingsRows = await db.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1);
  const maxBalance = settingsRows[0]?.maxWalletBalance ?? 2000;
  const starterBalance = Math.min(250, maxBalance);

  const id = makeId('stu');
  const cardId = makeId('card');
  const cardUid = `NC-CARD-${Math.floor(2000 + Math.random() * 7999)}`;

  await db.transaction(async (tx) => {
    await tx.insert(profiles).values({
      id,
      email,
      name,
      passwordHash: hashSecret(input.password),
      role: 'student',
      status: 'active',
      rollNumber,
      department,
      dietaryPreferences: [],
      preferences: {
        spiceLevel: 'medium',
        defaultPaymentMethod: 'wallet',
        notifyOrderUpdates: true,
        notifyAnnouncements: true,
        notifyPromos: false,
      },
    });
    await tx.insert(wallets).values({
      studentId: id,
      balance: starterBalance,
      maxBalance,
      version: 1,
    });
    await tx.insert(walletLedger).values({
      id: makeId('wt'),
      studentId: id,
      type: 'top_up',
      amount: starterBalance,
      balanceAfter: starterBalance,
      reference: 'WELCOME-DEMO',
      reason: 'Starter campus wallet balance',
      actorId: id,
    });
    await tx.insert(idCards).values({
      id: cardId,
      studentId: id,
      cardUid,
      isFrozen: false,
      failedPinAttempts: 0,
    });
    await tx.insert(cardPins).values({
      cardId,
      pinHash: hashSecret(pin),
    });
    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: id,
      actorLabel: name,
      action: 'STUDENT_REGISTERED',
      entity: 'student',
      entityId: id,
      details: { cardUid, rollNumber },
    });
  });

  const token = signSessionToken({ sub: id, email, role: 'student' });
  return { token, role: 'student' as UserRole, userId: id, name, email, cardUid };
}

export async function updateStudentProfile(
  actor: AuthenticatedActor,
  input: {
    name: string;
    department: string;
    dietaryPreferences: DietaryTag[];
    preferences: StudentPreferences;
  },
) {
  if (input.name.trim().length < 2) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Name cannot be empty.');
  }
  await db
    .update(profiles)
    .set({
      name: input.name.trim(),
      department: input.department.trim(),
      dietaryPreferences: input.dietaryPreferences,
      preferences: input.preferences,
      updatedAt: new Date(),
    })
    .where(eq(profiles.id, actor.id));
}

export async function tapInStudentCard(actor: AuthenticatedActor, pin: string) {
  const trimmedPin = pin.trim();
  const res = await db.transaction(async (tx) => {
    const cardRows = await tx.select().from(idCards).where(eq(idCards.studentId, actor.id)).for('update');
    const card = cardRows[0];
    if (!card) throw new AppError(404, 'CARD_NOT_FOUND', 'No ID card found for this student.');
    if (card.isFrozen) {
      throw new AppError(403, 'CARD_FROZEN', 'Your ID card is frozen. Unfreeze it with your PIN first.');
    }
    if (card.lockedUntil && card.lockedUntil.getTime() > Date.now()) {
      throw new AppError(423, 'PIN_LOCKED', 'Tap-in is temporarily locked for 10 minutes after 5 failed PIN attempts.');
    }

    const pinRows = await tx.select().from(cardPins).where(eq(cardPins.cardId, card.id)).limit(1);
    const pinRecord = pinRows[0];

    if (!verifySecret(trimmedPin, pinRecord?.pinHash)) {
      const nextAttempts = card.failedPinAttempts + 1;
      const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 10 * 60_000) : null;
      await tx
        .update(idCards)
        .set({
          failedPinAttempts: lockedUntil ? 0 : nextAttempts,
          lockedUntil,
        })
        .where(eq(idCards.id, card.id));

      await tx.insert(auditLogs).values({
        id: makeId('aud'),
        actorId: actor.id,
        actorLabel: actor.name,
        action: 'CARD_PIN_FAILED',
        entity: 'id_card',
        entityId: card.cardUid,
        details: { attempt: nextAttempts, locked: Boolean(lockedUntil) },
      });

      return {
        ok: false as const,
        locked: Boolean(lockedUntil),
        attempts: nextAttempts,
      };
    }

    const now = new Date();
    await tx
      .update(idCards)
      .set({
        lastCheckInAt: now,
        failedPinAttempts: 0,
        lockedUntil: null,
      })
      .where(eq(idCards.id, card.id));

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'CARD_CHECK_IN',
      entity: 'id_card',
      entityId: card.cardUid,
      details: { method: 'pin_verified' },
    });

    return { ok: true as const, lastCheckInAt: now.toISOString(), cardUid: card.cardUid };
  });

  if (!res.ok) {
    throw new AppError(
      res.locked ? 423 : 401,
      res.locked ? 'PIN_LOCKED' : 'INVALID_PIN',
      res.locked
        ? '5 incorrect PINs entered. Tap-in blocked for 10 minutes.'
        : `Incorrect PIN (${res.attempts}/5 attempts). Demo PIN is 1234.`,
    );
  }

  emitRealtimeEvent({ channel: 'wallet', type: 'CARD_CHECK_IN', targetUserId: actor.id });
  return res;
}

export async function freezeStudentCard(actor: AuthenticatedActor) {
  const cardRows = await db.select().from(idCards).where(eq(idCards.studentId, actor.id)).limit(1);
  const card = cardRows[0];
  if (!card) throw new AppError(404, 'CARD_NOT_FOUND', 'ID card not found.');

  await db.transaction(async (tx) => {
    await tx.update(idCards).set({ isFrozen: true }).where(eq(idCards.id, card.id));
    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'CARD_FROZEN',
      entity: 'id_card',
      entityId: card.cardUid,
      details: {},
    });
  });

  emitRealtimeEvent({ channel: 'wallet', type: 'CARD_FROZEN', targetUserId: actor.id });
  return { cardUid: card.cardUid, isFrozen: true };
}

export async function unfreezeStudentCard(actor: AuthenticatedActor, pin: string) {
  const trimmedPin = pin.trim();
  const cardRows = await db.select().from(idCards).where(eq(idCards.studentId, actor.id)).limit(1);
  const card = cardRows[0];
  if (!card) throw new AppError(404, 'CARD_NOT_FOUND', 'ID card not found.');

  const pinRows = await db.select().from(cardPins).where(eq(cardPins.cardId, card.id)).limit(1);
  if (!verifySecret(trimmedPin, pinRows[0]?.pinHash)) {
    await db.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'CARD_PIN_FAILED',
      entity: 'id_card',
      entityId: card.cardUid,
      details: { action: 'unfreeze' },
    });
    throw new AppError(401, 'INVALID_PIN', 'Incorrect PIN. Unfreezing requires your 4–6 digit card PIN (demo: 1234).');
  }

  await db.transaction(async (tx) => {
    await tx
      .update(idCards)
      .set({ isFrozen: false, failedPinAttempts: 0, lockedUntil: null })
      .where(eq(idCards.id, card.id));
    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'CARD_UNFROZEN',
      entity: 'id_card',
      entityId: card.cardUid,
      details: {},
    });
  });

  emitRealtimeEvent({ channel: 'wallet', type: 'CARD_UNFROZEN', targetUserId: actor.id });
  return { cardUid: card.cardUid, isFrozen: false };
}

export async function topUpStudentWallet(actor: AuthenticatedActor, amount: number, idempotencyKey?: string) {
  if (!Number.isFinite(amount) || amount < 10) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Minimum wallet top-up is ₹10.');
  }

  const key = idempotencyKey?.trim() || makeId('topup');

  const result = await db.transaction(async (tx) => {
    const existingLedger = await tx
      .select()
      .from(walletLedger)
      .where(eq(walletLedger.idempotencyKey, key))
      .limit(1);
    if (existingLedger[0]) {
      return { balanceAfter: existingLedger[0].balanceAfter, deduplicated: true };
    }

    const settingsRows = await tx.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1);
    const maxCap = settingsRows[0]?.maxWalletBalance ?? 2000;

    const walletRows = await tx.select().from(wallets).where(eq(wallets.studentId, actor.id)).for('update');
    const wallet = walletRows[0];
    if (!wallet) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found for student.');

    const nextBalance = roundMoney(wallet.balance + amount);
    if (nextBalance > maxCap) {
      throw new AppError(
        400,
        'WALLET_CAP_EXCEEDED',
        `Balance cannot exceed maximum cap of ₹${maxCap.toFixed(2)} (FR-51).`,
      );
    }

    await tx
      .update(wallets)
      .set({
        balance: nextBalance,
        maxBalance: maxCap,
        version: wallet.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(wallets.studentId, actor.id));

    await tx.insert(walletLedger).values({
      id: makeId('wt'),
      studentId: actor.id,
      type: 'top_up',
      amount: roundMoney(amount),
      balanceAfter: nextBalance,
      reference: `TOPUP-DEMO-${Math.floor(100 + Math.random() * 899)}`,
      reason: 'Simulated wallet top-up (Track B)',
      idempotencyKey: key,
      actorId: actor.id,
    });

    await tx.insert(notifications).values({
      id: makeId('not'),
      targetRole: 'student',
      userId: actor.id,
      type: 'payment',
      title: `Wallet topped up ₹${amount.toFixed(2)}`,
      message: `New wallet balance: ₹${nextBalance.toFixed(2)}.`,
      isRead: false,
    });

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'WALLET_TOPUP_DEMO',
      entity: 'wallet',
      entityId: actor.id,
      details: { amount: roundMoney(amount), balanceAfter: nextBalance },
    });

    return { balanceAfter: nextBalance, deduplicated: false };
  });

  emitRealtimeEvent({ channel: 'wallet', type: 'WALLET_UPDATED', targetUserId: actor.id });
  return result;
}

export async function adjustStudentWallet(
  actor: AuthenticatedActor,
  studentId: string,
  delta: number,
  reason: string,
) {
  if (!Number.isFinite(delta) || delta === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Adjustment amount must be non-zero.');
  }
  if (!reason.trim()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Adjustment reason is required.');
  }

  const nextBalance = await db.transaction(async (tx) => {
    const settingsRows = await tx.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1);
    const maxCap = settingsRows[0]?.maxWalletBalance ?? 2000;

    const walletRows = await tx.select().from(wallets).where(eq(wallets.studentId, studentId)).for('update');
    const wallet = walletRows[0];
    if (!wallet) throw new AppError(404, 'WALLET_NOT_FOUND', 'Student wallet not found.');

    const candidate = roundMoney(wallet.balance + delta);
    if (candidate < 0) {
      throw new AppError(400, 'INSUFFICIENT_WALLET_BALANCE', 'Adjustment would make wallet balance negative.');
    }
    if (candidate > maxCap) {
      throw new AppError(400, 'WALLET_CAP_EXCEEDED', `Balance cannot exceed ₹${maxCap.toFixed(2)}.`);
    }

    await tx
      .update(wallets)
      .set({ balance: candidate, version: wallet.version + 1, updatedAt: new Date() })
      .where(eq(wallets.studentId, studentId));

    await tx.insert(walletLedger).values({
      id: makeId('wt'),
      studentId,
      type: 'adjustment',
      amount: roundMoney(delta),
      balanceAfter: candidate,
      reference: `ADJ-${Date.now().toString(36).toUpperCase()}`,
      reason: reason.trim(),
      actorId: actor.id,
    });

    await tx.insert(notifications).values({
      id: makeId('not'),
      targetRole: 'student',
      userId: studentId,
      type: 'payment',
      title: `Wallet adjusted by ₹${delta.toFixed(2)}`,
      message: `${reason.trim()}. New balance: ₹${candidate.toFixed(2)}.`,
      isRead: false,
    });

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'WALLET_ADJUSTED',
      entity: 'wallet',
      entityId: studentId,
      details: { delta: roundMoney(delta), reason: reason.trim(), balanceAfter: candidate },
    });

    return candidate;
  });

  emitRealtimeEvent({ channel: 'wallet', type: 'WALLET_UPDATED', targetUserId: studentId });
  return { studentId, balance: nextBalance };
}

export async function placeStudentOrder(
  actor: AuthenticatedActor,
  input: {
    items: Array<{ foodItemId: string; quantity: number; notes?: string }>;
    paymentMethod: 'wallet' | 'upi_demo' | 'cash_counter';
    pickupSlotId?: string;
    idempotencyKey?: string;
    confirmDuplicate?: boolean;
  },
) {
  await ensureDatabaseSeeded();
  if (!input.items || input.items.length === 0) {
    throw new AppError(400, 'EMPTY_CART', 'Your cart is empty.');
  }

  for (const item of input.items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Item quantities must be positive integers.');
    }
  }

  const key = input.idempotencyKey?.trim() || makeId('ordkey');
  const cartHash = computeCartHash(input.items);

  const createdOrder = await db.transaction(async (tx) => {
    const existingByKey = await tx.select().from(orders).where(eq(orders.idempotencyKey, key)).limit(1);
    if (existingByKey[0]) {
      const existingItems = await tx
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, existingByKey[0].id));
      return {
        order: mapOrdersWithItems([existingByKey[0]], existingItems)[0],
        deduplicated: true,
      };
    }

    const settingsRows = await tx.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1);
    const settings = settingsRows[0];
    if (settings?.isCanteenClosed) {
      throw new AppError(
        409,
        'CANTEEN_CLOSED',
        settings.closureNotice || 'Canteen is currently closed for pre-orders.',
      );
    }

    const activeOrders = await tx
      .select({ id: orders.id, cartHash: orders.cartHash, createdAt: orders.createdAt })
      .from(orders)
      .where(
        and(
          eq(orders.studentId, actor.id),
          inArray(orders.status, ['pending_payment', 'received', 'accepted', 'preparing', 'ready']),
        ),
      );

    if (activeOrders.length >= 3) {
      throw new AppError(
        409,
        'MAX_ACTIVE_ORDERS_EXCEEDED',
        'You already have 3 active orders (maximum allowed per BR-03).',
      );
    }

    if (!input.confirmDuplicate) {
      const twoMinutesAgo = Date.now() - 2 * 60_000;
      const recentIdentical = activeOrders.find(
        (o) => o.cartHash === cartHash && o.createdAt.getTime() >= twoMinutesAgo,
      );
      if (recentIdentical) {
        throw new AppError(
          409,
          'DUPLICATE_CART_SUBMISSION',
          'You placed an identical order within the last 2 minutes. Confirm if you want to place it again.',
        );
      }
    }

    const uniqueIds = [...new Set(input.items.map((i) => i.foodItemId))];
    const lockedMenuRows = await tx
      .select()
      .from(menuItems)
      .where(inArray(menuItems.id, uniqueIds))
      .for('update');
    const menuById = new Map(lockedMenuRows.map((m) => [m.id, m]));

    // Aggregate quantities per foodItemId in case duplicate lines were submitted
    const qtyByItem = new Map<string, number>();
    for (const line of input.items) {
      qtyByItem.set(line.foodItemId, (qtyByItem.get(line.foodItemId) ?? 0) + line.quantity);
    }

    for (const [foodItemId, reqQty] of qtyByItem.entries()) {
      const menu = menuById.get(foodItemId);
      if (!menu || menu.isArchived || !menu.manualAvailable) {
        throw new AppError(409, 'ITEM_UNAVAILABLE', `${menu?.name ?? 'Selected item'} is no longer available.`);
      }
      if (menu.stockCount < reqQty) {
        throw new AppError(
          409,
          'INSUFFICIENT_STOCK',
          `Only ${menu.stockCount} portion(s) left of ${menu.name}.`,
        );
      }
    }

    const needsLunchTapIn = uniqueIds.some((id) => menuById.get(id)?.requiresLunchCheckIn);
    const cardRows = await tx.select().from(idCards).where(eq(idCards.studentId, actor.id)).for('update');
    const card = cardRows[0];

    if (needsLunchTapIn) {
      const windowHours = settings?.lunchCheckInWindowHours ?? 3;
      const validSince = Date.now() - windowHours * 3_600_000;
      const isCheckedIn =
        card && !card.isFrozen && card.lastCheckInAt && card.lastCheckInAt.getTime() >= validSince;
      if (!isCheckedIn) {
        throw new AppError(
          403,
          'CHECKIN_REQUIRED',
          `Lunch items require a campus ID card tap-in within the last ${windowHours} hours (BR-22).`,
        );
      }
    }

    let subtotal = 0;
    let totalPortions = 0;
    for (const line of input.items) {
      const menu = menuById.get(line.foodItemId)!;
      subtotal += menu.price * line.quantity;
      totalPortions += line.quantity;
    }
    subtotal = roundMoney(subtotal);
    const taxRate = settings?.taxRatePercent ?? 0;
    const taxAmount = roundMoney(subtotal * (taxRate / 100));
    const total = roundMoney(subtotal + taxAmount);

    if (input.paymentMethod === 'wallet') {
      if (card?.isFrozen) {
        throw new AppError(403, 'CARD_FROZEN', 'Your ID card is frozen. Unfreeze it before paying by wallet.');
      }
      const walletRows = await tx.select().from(wallets).where(eq(wallets.studentId, actor.id)).for('update');
      const wallet = walletRows[0];
      if (!wallet || wallet.balance < total) {
        throw new AppError(
          402,
          'INSUFFICIENT_WALLET_BALANCE',
          'Insufficient wallet balance. Top up or choose another payment method.',
        );
      }
      const nextBal = roundMoney(wallet.balance - total);
      await tx
        .update(wallets)
        .set({ balance: nextBal, version: wallet.version + 1, updatedAt: new Date() })
        .where(eq(wallets.studentId, actor.id));

      await tx.insert(walletLedger).values({
        id: makeId('wt'),
        studentId: actor.id,
        type: 'payment',
        amount: -total,
        balanceAfter: nextBal,
        reference: key,
        reason: 'Order payment (wallet)',
        idempotencyKey: key,
        actorId: actor.id,
      });
    }

    let slotLabel = 'Counter pickup';
    let resolvedSlotId: string | null = null;
    if (input.pickupSlotId) {
      const slotRows = await tx
        .select()
        .from(pickupSlots)
        .where(eq(pickupSlots.id, input.pickupSlotId))
        .for('update');
      const slot = slotRows[0];
      if (!slot || !slot.isActive || slot.portionsBooked + totalPortions > slot.maxPortions) {
        throw new AppError(
          409,
          'SLOT_CAPACITY_EXCEEDED',
          'Selected pickup slot does not have enough remaining capacity.',
        );
      }
      slotLabel = slot.label;
      resolvedSlotId = slot.id;
      await tx
        .update(pickupSlots)
        .set({ portionsBooked: slot.portionsBooked + totalPortions })
        .where(eq(pickupSlots.id, slot.id));
    }

    // Generate sequential NC-001..NC-999 token via PostgreSQL stored function
    const tokenRes = await tx.execute(
      sql`SELECT sequence_no, token_text FROM fn_next_daily_token(${'canteen-1'}, ${todayDateStr()})`,
    );
    const tokenRow = tokenRes.rows[0] as { sequence_no: number; token_text: string } | undefined;
    if (!tokenRow?.token_text) {
      throw new AppError(500, 'TOKEN_GENERATION_FAILED', 'Failed to allocate daily pickup token.');
    }
    const token = tokenRow.token_text;

    if (input.paymentMethod === 'wallet') {
      await tx
        .update(walletLedger)
        .set({ reference: token })
        .where(eq(walletLedger.idempotencyKey, key));
    }

    const now = new Date();
    const orderId = makeId('ord');
    const primaryStallId = menuById.get(input.items[0].foodItemId)!.stallId;
    const paymentStatus = input.paymentMethod === 'cash_counter' ? 'pending' : 'paid';
    const timeline: OrderStatusEvent[] = [{ status: 'received', at: now.toISOString(), actorLabel: actor.name }];

    const [insertedOrder] = await tx
      .insert(orders)
      .values({
        id: orderId,
        token,
        canteenId: 'canteen-1',
        stallId: primaryStallId,
        studentId: actor.id,
        studentName: actor.name,
        pickupSlotId: resolvedSlotId,
        pickupLabel: slotLabel,
        status: 'received',
        paymentMethod: input.paymentMethod,
        paymentStatus,
        subtotal,
        taxAmount,
        total,
        prepStarted: false,
        readyAt: null,
        expiryProcessed: false,
        idempotencyKey: key,
        cartHash,
        onBehalf: false,
        timeline,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const itemValues = input.items.map((line) => {
      const menu = menuById.get(line.foodItemId)!;
      return {
        id: makeId('oi'),
        orderId,
        foodItemId: menu.id,
        nameSnapshot: menu.name,
        quantity: line.quantity,
        unitPrice: menu.price,
        isRestockEligible: menu.isRestockEligible,
        notes: line.notes?.trim() || null,
      };
    });
    const insertedItems = await tx.insert(orderItems).values(itemValues).returning();

    await tx.insert(payments).values({
      id: makeId('pay'),
      orderId,
      tokenSnapshot: token,
      studentName: actor.name,
      method: input.paymentMethod,
      amount: total,
      status: paymentStatus,
      reference:
        input.paymentMethod === 'wallet'
          ? `WAL-DEMO-${token}`
          : input.paymentMethod === 'upi_demo'
            ? `UPI-DEMO-${Math.floor(1000 + Math.random() * 9000)}`
            : `CASH-PEND-${token}`,
      isSimulated: true,
      note: input.paymentMethod === 'upi_demo' ? 'Demo UPI payment — no real money moved' : null,
      createdAt: now,
    });

    const lowThreshold = settings?.lowStockThreshold ?? 5;
    for (const [foodItemId, qty] of qtyByItem.entries()) {
      const menu = menuById.get(foodItemId)!;
      const nextStock = Math.max(0, menu.stockCount - qty);
      await tx
        .update(menuItems)
        .set({
          stockCount: nextStock,
          manualAvailable: nextStock > 0 ? menu.manualAvailable : false,
          version: menu.version + 1,
          updatedAt: now,
        })
        .where(eq(menuItems.id, foodItemId));

      await tx.insert(stockTransactions).values({
        id: makeId('sm'),
        targetType: 'menu_item',
        targetId: menu.id,
        targetName: menu.name,
        type: 'order_deduction',
        delta: -qty,
        unit: 'portions',
        reason: `Order ${token} placed`,
        actorId: actor.id,
        actorLabel: actor.name,
        orderId,
      });

      if (nextStock <= lowThreshold) {
        await tx.insert(notifications).values({
          id: makeId('not'),
          targetRole: 'staff',
          userId: null,
          type: 'stock',
          title: nextStock === 0 ? `Sold out: ${menu.name}` : `Low stock: ${menu.name} (${nextStock} left)`,
          message: `Updated automatically after token ${token}.`,
          isRead: false,
        });
      }
    }

    await tx.insert(notifications).values([
      {
        id: makeId('not'),
        targetRole: 'student',
        userId: actor.id,
        type: 'order',
        title: `Order ${token} placed`,
        message: `Your order (₹${total.toFixed(2)}) has been added to the live queue.`,
        isRead: false,
      },
      {
        id: makeId('not'),
        targetRole: 'staff',
        userId: null,
        type: 'order',
        title: `New order ${token}`,
        message: `${actor.name} · ${totalPortions} item(s) · ${slotLabel}.`,
        isRead: false,
      },
    ]);

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'ORDER_PLACED',
      entity: 'order',
      entityId: token,
      details: { total, paymentMethod: input.paymentMethod, onBehalf: false },
    });

    return {
      order: mapOrdersWithItems([insertedOrder], insertedItems)[0],
      deduplicated: false,
    };
  });

  if (!createdOrder.deduplicated) {
    emitRealtimeEvent({
      channel: 'orders',
      type: 'ORDER_CREATED',
      targetUserId: actor.id,
      payload: { orderId: createdOrder.order.id, token: createdOrder.order.token },
    });
  }

  return createdOrder;
}

export async function placeWalkInOrder(
  actor: AuthenticatedActor,
  input: {
    customerName: string;
    studentId?: string | null;
    items: Array<{ foodItemId: string; quantity: number; notes?: string }>;
    paymentMethod: 'cash_counter' | 'card_counter' | 'wallet';
    pickupSlotId?: string;
  },
) {
  await ensureDatabaseSeeded();
  if (!input.items || input.items.length === 0) {
    throw new AppError(400, 'EMPTY_CART', 'Add at least one menu item.');
  }

  const labelName = input.customerName.trim() || 'Walk-in Guest';
  const key = makeId('walkin');

  const created = await db.transaction(async (tx) => {
    const uniqueIds = [...new Set(input.items.map((i) => i.foodItemId))];
    const lockedMenu = await tx.select().from(menuItems).where(inArray(menuItems.id, uniqueIds)).for('update');
    const menuById = new Map(lockedMenu.map((m) => [m.id, m]));

    const qtyByItem = new Map<string, number>();
    for (const line of input.items) {
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Quantities must be positive.');
      }
      qtyByItem.set(line.foodItemId, (qtyByItem.get(line.foodItemId) ?? 0) + line.quantity);
    }

    let subtotal = 0;
    for (const [foodItemId, qty] of qtyByItem.entries()) {
      const m = menuById.get(foodItemId);
      if (!m || m.isArchived || !m.manualAvailable || m.stockCount < qty) {
        throw new AppError(409, 'INSUFFICIENT_STOCK', `${m?.name ?? 'Item'} has insufficient stock.`);
      }
    }
    for (const line of input.items) {
      subtotal += menuById.get(line.foodItemId)!.price * line.quantity;
    }
    const total = roundMoney(subtotal);

    if (input.paymentMethod === 'wallet') {
      if (!input.studentId) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Select a student account for wallet walk-in payments.');
      }
      const walletRows = await tx.select().from(wallets).where(eq(wallets.studentId, input.studentId)).for('update');
      const wallet = walletRows[0];
      if (!wallet || wallet.balance < total) {
        throw new AppError(402, 'INSUFFICIENT_WALLET_BALANCE', 'Selected student has insufficient wallet balance.');
      }
      const nextBal = roundMoney(wallet.balance - total);
      await tx
        .update(wallets)
        .set({ balance: nextBal, version: wallet.version + 1, updatedAt: new Date() })
        .where(eq(wallets.studentId, input.studentId));
      await tx.insert(walletLedger).values({
        id: makeId('wt'),
        studentId: input.studentId,
        type: 'payment',
        amount: -total,
        balanceAfter: nextBal,
        reference: key,
        reason: 'Walk-in counter order',
        idempotencyKey: key,
        actorId: actor.id,
      });
    }

    let slotLabel = 'Walk-in · Immediate';
    let slotId: string | null = null;
    if (input.pickupSlotId) {
      const slotRows = await tx.select().from(pickupSlots).where(eq(pickupSlots.id, input.pickupSlotId)).limit(1);
      if (slotRows[0]) {
        slotLabel = slotRows[0].label;
        slotId = slotRows[0].id;
      }
    }

    const tokenRes = await tx.execute(
      sql`SELECT sequence_no, token_text FROM fn_next_daily_token(${'canteen-1'}, ${todayDateStr()})`,
    );
    const token = (tokenRes.rows[0] as { token_text: string }).token_text;

    if (input.paymentMethod === 'wallet') {
      await tx.update(walletLedger).set({ reference: token }).where(eq(walletLedger.idempotencyKey, key));
    }

    const now = new Date();
    const orderId = makeId('ord');
    const [insertedOrder] = await tx
      .insert(orders)
      .values({
        id: orderId,
        token,
        canteenId: 'canteen-1',
        stallId: menuById.get(input.items[0].foodItemId)!.stallId,
        studentId: input.studentId || null,
        studentName: labelName,
        pickupSlotId: slotId,
        pickupLabel: slotLabel,
        status: 'received',
        paymentMethod: input.paymentMethod,
        paymentStatus: 'paid',
        subtotal: total,
        taxAmount: 0,
        total,
        prepStarted: false,
        readyAt: null,
        expiryProcessed: false,
        idempotencyKey: key,
        onBehalf: true,
        timeline: [{ status: 'received', at: now.toISOString(), actorLabel: actor.name, note: 'Walk-in order' }],
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const insertedItems = await tx
      .insert(orderItems)
      .values(
        input.items.map((line) => {
          const m = menuById.get(line.foodItemId)!;
          return {
            id: makeId('oi'),
            orderId,
            foodItemId: m.id,
            nameSnapshot: m.name,
            quantity: line.quantity,
            unitPrice: m.price,
            isRestockEligible: m.isRestockEligible,
            notes: line.notes?.trim() || null,
          };
        }),
      )
      .returning();

    await tx.insert(payments).values({
      id: makeId('pay'),
      orderId,
      tokenSnapshot: token,
      studentName: labelName,
      method: input.paymentMethod,
      amount: total,
      status: 'paid',
      reference: `WALKIN-${token}`,
      recordedBy: actor.name,
      isSimulated: true,
      createdAt: now,
    });

    for (const [foodItemId, qty] of qtyByItem.entries()) {
      const m = menuById.get(foodItemId)!;
      const nextStock = Math.max(0, m.stockCount - qty);
      await tx
        .update(menuItems)
        .set({
          stockCount: nextStock,
          manualAvailable: nextStock > 0 ? m.manualAvailable : false,
          version: m.version + 1,
          updatedAt: now,
        })
        .where(eq(menuItems.id, foodItemId));
      await tx.insert(stockTransactions).values({
        id: makeId('sm'),
        targetType: 'menu_item',
        targetId: m.id,
        targetName: m.name,
        type: 'order_deduction',
        delta: -qty,
        unit: 'portions',
        reason: `Walk-in order ${token}`,
        actorId: actor.id,
        actorLabel: actor.name,
        orderId,
      });
    }

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'ORDER_PLACED',
      entity: 'order',
      entityId: token,
      details: { total, paymentMethod: input.paymentMethod, onBehalf: true },
    });

    return mapOrdersWithItems([insertedOrder], insertedItems)[0];
  });

  emitRealtimeEvent({ channel: 'orders', type: 'ORDER_CREATED', targetUserId: created.studentId ?? undefined });
  return { order: created };
}

export async function advanceOrderStatus(actor: AuthenticatedActor, orderId: string, nextStatus: OrderStatus) {
  const updated = await db.transaction(async (tx) => {
    const orderRows = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    const order = orderRows[0];
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');

    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
    const allSnacks = items.length > 0 && items.every((i) => i.isRestockEligible);

    const allowed: OrderStatus[] =
      order.status === 'pending_payment'
        ? ['received']
        : order.status === 'received'
          ? ['accepted']
          : order.status === 'accepted'
            ? allSnacks
              ? ['preparing', 'ready']
              : ['preparing']
            : order.status === 'preparing'
              ? ['ready']
              : order.status === 'ready'
                ? ['collected']
                : [];

    if (!allowed.includes(nextStatus)) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Invalid status transition from ${order.status} to ${nextStatus}.`,
      );
    }

    const now = new Date();
    const isDirectSnackReady = order.status === 'accepted' && nextStatus === 'ready';
    const nextTimeline: OrderStatusEvent[] = [
      ...(order.timeline ?? []),
      {
        status: nextStatus,
        at: now.toISOString(),
        actorLabel: actor.name,
        note: isDirectSnackReady ? 'Packaged snack direct to Ready (prep_started = false)' : undefined,
      },
    ];

    const [saved] = await tx
      .update(orders)
      .set({
        status: nextStatus,
        prepStarted: nextStatus === 'preparing' ? true : order.prepStarted,
        readyAt: nextStatus === 'ready' ? now : order.readyAt,
        timeline: nextTimeline,
        version: order.version + 1,
        updatedAt: now,
      })
      .where(eq(orders.id, orderId))
      .returning();

    if (order.studentId && (nextStatus === 'accepted' || nextStatus === 'ready' || nextStatus === 'collected')) {
      const settingsRows = await tx.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1);
      const grace = settingsRows[0]?.gracePeriodMinutes ?? 15;
      await tx.insert(notifications).values({
        id: makeId('not'),
        targetRole: 'student',
        userId: order.studentId,
        type: nextStatus === 'ready' ? 'pickup' : 'order',
        title:
          nextStatus === 'ready'
            ? `Order ${order.token} is ready for pickup`
            : `Order ${order.token} ${nextStatus === 'accepted' ? 'confirmed' : 'collected'}`,
        message:
          nextStatus === 'ready'
            ? `Please collect within ${grace} minutes.`
            : `Updated by ${actor.name}.`,
        isRead: false,
      });
    }

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'ORDER_STATUS_UPDATED',
      entity: 'order',
      entityId: order.token,
      details: { from: order.status, to: nextStatus },
    });

    return mapOrdersWithItems([saved], items)[0];
  });

  emitRealtimeEvent({
    channel: 'orders',
    type: 'ORDER_STATUS_UPDATED',
    targetUserId: updated.studentId ?? undefined,
    payload: { orderId, status: nextStatus },
  });
  return updated;
}

export async function cancelOrder(
  actor: AuthenticatedActor,
  orderId: string,
  reasonCode: string,
  note?: string,
) {
  if (!reasonCode.trim()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Please provide a cancellation reason.');
  }

  const cancelled = await db.transaction(async (tx) => {
    const orderRows = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    const order = orderRows[0];
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');

    if (actor.role === 'student') {
      if (order.studentId !== actor.id) {
        throw new AppError(403, 'UNAUTHORIZED', 'You can only cancel your own orders.');
      }
      if (order.status !== 'received' && order.status !== 'accepted') {
        throw new AppError(
          409,
          'CANCELLATION_WINDOW_CLOSED',
          'Orders can only be cancelled by students before preparation starts (BR-04).',
        );
      }
    } else if (actor.role === 'staff' && !actor.permissions.includes('ORDER_CANCEL')) {
      throw new AppError(403, 'PERMISSION_DENIED', 'Missing permission: ORDER_CANCEL.');
    }

    const activeStatuses = ['pending_payment', 'received', 'accepted', 'preparing', 'ready'];
    if (!activeStatuses.includes(order.status)) {
      throw new AppError(409, 'ORDER_NOT_ACTIVE', 'Only active orders can be cancelled.');
    }

    const now = new Date();
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));

    if (order.studentId && order.paymentMethod === 'wallet' && order.paymentStatus === 'paid') {
      const walletRows = await tx.select().from(wallets).where(eq(wallets.studentId, order.studentId)).for('update');
      const wallet = walletRows[0];
      if (wallet) {
        const nextBal = roundMoney(wallet.balance + order.total);
        await tx
          .update(wallets)
          .set({ balance: nextBal, version: wallet.version + 1, updatedAt: now })
          .where(eq(wallets.studentId, order.studentId));
        await tx.insert(walletLedger).values({
          id: makeId('wt'),
          studentId: order.studentId,
          type: 'refund',
          amount: order.total,
          balanceAfter: nextBal,
          reference: order.token,
          reason: `Cancellation refund (${reasonCode.trim()})`,
          actorId: actor.id,
        });
      }
    }

    for (const oi of items) {
      if (!order.prepStarted) {
        await tx
          .update(menuItems)
          .set({ stockCount: sql`${menuItems.stockCount} + ${oi.quantity}`, updatedAt: now })
          .where(eq(menuItems.id, oi.foodItemId));
        await tx.insert(stockTransactions).values({
          id: makeId('sm'),
          targetType: 'menu_item',
          targetId: oi.foodItemId,
          targetName: oi.nameSnapshot,
          type: 'restock',
          delta: oi.quantity,
          unit: 'portions',
          reason: `Cancelled ${order.token} before prep`,
          actorId: actor.id,
          actorLabel: actor.name,
          orderId,
        });
      } else {
        await tx.insert(wastageRecords).values({
          id: makeId('wst'),
          date: now.toISOString().slice(0, 10),
          foodItemId: oi.foodItemId,
          foodItemName: oi.nameSnapshot,
          portions: oi.quantity,
          estimatedCost: roundMoney(oi.unitPrice * oi.quantity),
          reason: `Cancelled ${order.token} after prep (${reasonCode.trim()})`,
          actorId: actor.id,
          actorLabel: actor.name,
        });
      }
    }

    const nextPaymentStatus =
      order.paymentMethod === 'wallet' && order.paymentStatus === 'paid' ? 'refunded' : order.paymentStatus;
    const nextTimeline: OrderStatusEvent[] = [
      ...(order.timeline ?? []),
      { status: 'cancelled', at: now.toISOString(), actorLabel: actor.name, note: reasonCode.trim() },
    ];

    const [saved] = await tx
      .update(orders)
      .set({
        status: 'cancelled',
        paymentStatus: nextPaymentStatus,
        cancelReasonCode: reasonCode.trim(),
        cancelNote: note?.trim() || null,
        timeline: nextTimeline,
        version: order.version + 1,
        updatedAt: now,
      })
      .where(eq(orders.id, orderId))
      .returning();

    if (order.paymentMethod === 'wallet' && order.paymentStatus === 'paid') {
      await tx
        .update(payments)
        .set({ status: 'refunded', note: `Full refund on cancellation (${reasonCode.trim()})` })
        .where(eq(payments.orderId, orderId));
    }

    if (order.studentId) {
      await tx.insert(notifications).values({
        id: makeId('not'),
        targetRole: 'student',
        userId: order.studentId,
        type: 'order',
        title: `Order ${order.token} cancelled`,
        message: `Reason: ${reasonCode.trim()}.`,
        isRead: false,
      });
    }

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'ORDER_CANCELLED',
      entity: 'order',
      entityId: order.token,
      details: { reasonCode: reasonCode.trim(), prepStarted: order.prepStarted },
    });

    return mapOrdersWithItems([saved], items)[0];
  });

  emitRealtimeEvent({ channel: 'orders', type: 'ORDER_CANCELLED', targetUserId: cancelled.studentId ?? undefined });
  return cancelled;
}

export async function expireReadyOrder(actor: AuthenticatedActor, orderId: string, forceDemo: boolean) {
  const expired = await db.transaction(async (tx) => {
    const settingsRows = await tx.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1);
    const settings = settingsRows[0];

    if (forceDemo && !settings?.demoMode) {
      throw new AppError(
        403,
        'DEMO_MODE_REQUIRED',
        'Demo expiry override is disabled. Turn on Demo Mode in Admin Settings (FR-H08).',
      );
    }

    const orderRows = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    const order = orderRows[0];
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    if (order.status !== 'ready' || order.expiryProcessed) {
      throw new AppError(409, 'INVALID_EXPIRY_STATE', 'Only un-expired Ready orders can be processed.');
    }

    const graceMins = settings?.gracePeriodMinutes ?? 15;
    const elapsedMins = order.readyAt ? (Date.now() - order.readyAt.getTime()) / 60_000 : 0;
    if (!forceDemo && elapsedMins < graceMins) {
      throw new AppError(
        409,
        'GRACE_PERIOD_NOT_ELAPSED',
        `Grace period (${graceMins} min) has not elapsed yet (${Math.floor(elapsedMins)} min).`,
      );
    }

    const now = new Date();
    const refundAmount = roundMoney(order.total * 0.8);
    const retainedAmount = roundMoney(order.total - refundAmount);
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));

    const shouldRefundWallet =
      Boolean(order.studentId) && order.paymentMethod === 'wallet' && order.paymentStatus === 'paid';

    if (shouldRefundWallet && order.studentId) {
      const walletRows = await tx.select().from(wallets).where(eq(wallets.studentId, order.studentId)).for('update');
      const wallet = walletRows[0];
      if (wallet) {
        const nextBal = roundMoney(wallet.balance + refundAmount);
        await tx
          .update(wallets)
          .set({ balance: nextBal, version: wallet.version + 1, updatedAt: now })
          .where(eq(wallets.studentId, order.studentId));
        await tx.insert(walletLedger).values({
          id: makeId('wt'),
          studentId: order.studentId,
          type: 'refund',
          amount: refundAmount,
          balanceAfter: nextBal,
          reference: order.token,
          reason: `80% missed-pickup refund; ₹${retainedAmount.toFixed(2)} retained (FR-H07)`,
          actorId: actor.id,
        });
      }
    }

    let anyRestocked = false;
    for (const oi of items) {
      if (!order.prepStarted && oi.isRestockEligible) {
        anyRestocked = true;
        await tx
          .update(menuItems)
          .set({ stockCount: sql`${menuItems.stockCount} + ${oi.quantity}`, updatedAt: now })
          .where(eq(menuItems.id, oi.foodItemId));
        await tx.insert(stockTransactions).values({
          id: makeId('sm'),
          targetType: 'menu_item',
          targetId: oi.foodItemId,
          targetName: oi.nameSnapshot,
          type: 'restock',
          delta: oi.quantity,
          unit: 'portions',
          reason: `Expired unprepped snack ${order.token} returned (BR-20)`,
          actorId: actor.id,
          actorLabel: actor.name,
          orderId,
        });
      } else {
        await tx.insert(wastageRecords).values({
          id: makeId('wst'),
          date: now.toISOString().slice(0, 10),
          foodItemId: oi.foodItemId,
          foodItemName: oi.nameSnapshot,
          portions: oi.quantity,
          estimatedCost: roundMoney(oi.unitPrice * oi.quantity),
          reason: `Missed pickup ${order.token}`,
          actorId: actor.id,
          actorLabel: actor.name,
        });
      }
    }

    const missedResolution = shouldRefundWallet
      ? 'refunded_80'
      : anyRestocked
        ? 'restocked'
        : 'wastage_logged';

    const nextTimeline: OrderStatusEvent[] = [
      ...(order.timeline ?? []),
      {
        status: 'missed_pickup',
        at: now.toISOString(),
        actorLabel: actor.name,
        note: shouldRefundWallet
          ? `80% refunded (₹${refundAmount.toFixed(2)}), 20% retained`
          : forceDemo
            ? 'Expired via Demo Mode'
            : 'Grace period expired',
      },
    ];

    const [saved] = await tx
      .update(orders)
      .set({
        status: 'missed_pickup',
        expiryProcessed: true,
        paymentStatus: shouldRefundWallet ? 'refunded' : order.paymentStatus,
        missedResolution,
        timeline: nextTimeline,
        version: order.version + 1,
        updatedAt: now,
      })
      .where(eq(orders.id, orderId))
      .returning();

    if (shouldRefundWallet) {
      await tx
        .update(payments)
        .set({
          status: 'refunded',
          note: `₹${refundAmount.toFixed(2)} refunded (80%), ₹${retainedAmount.toFixed(2)} retained`,
        })
        .where(eq(payments.orderId, orderId));
    }

    if (order.studentId) {
      await tx.insert(notifications).values({
        id: makeId('not'),
        targetRole: 'student',
        userId: order.studentId,
        type: 'pickup',
        title: `Order ${order.token} marked missed pickup`,
        message: shouldRefundWallet
          ? `₹${refundAmount.toFixed(2)} (80%) returned to wallet. Contact support to appeal.`
          : 'Not collected within the pickup window.',
        isRead: false,
      });
    }

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'ORDER_EXPIRED',
      entity: 'order',
      entityId: order.token,
      details: { forceDemo, refundAmount, restocked: anyRestocked },
    });

    return mapOrdersWithItems([saved], items)[0];
  });

  emitRealtimeEvent({ channel: 'orders', type: 'ORDER_EXPIRED', targetUserId: expired.studentId ?? undefined });
  return expired;
}

export async function verifyAndCollectToken(
  actor: AuthenticatedActor,
  tokenInput: string,
  recordCashIfPending = false,
): Promise<{
  ok: boolean;
  message: string;
  state: 'collected' | 'invalid' | 'already_used' | 'not_ready' | 'inactive';
  order?: Order;
}> {
  const parsed = verifyQrPayload(tokenInput);
  if (!parsed.token) {
    return { ok: false, message: 'Enter or scan a token number.', state: 'invalid' };
  }
  if (parsed.signatureValid === false) {
    return { ok: false, message: 'Invalid or tampered QR token signature.', state: 'invalid' };
  }

  return await db.transaction(async (tx) => {
    const orderRows = parsed.orderId
      ? await tx.select().from(orders).where(eq(orders.id, parsed.orderId)).for('update')
      : await tx
          .select()
          .from(orders)
          .where(eq(orders.token, parsed.token))
          .orderBy(desc(orders.createdAt))
          .limit(1)
          .for('update');

    const order = orderRows[0];
    if (!order) {
      return { ok: false, message: `Token ${parsed.token} was not found.`, state: 'invalid' };
    }

    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    const mapped = mapOrdersWithItems([order], items)[0];

    if (order.status === 'collected') {
      return {
        ok: false,
        message: `Token ${order.token} was already collected.`,
        state: 'already_used',
        order: mapped,
      };
    }
    if (order.status === 'cancelled' || order.status === 'missed_pickup' || order.status === 'failed') {
      return {
        ok: false,
        message: `Token ${order.token} is ${order.status.replace('_', ' ')} and cannot be collected.`,
        state: 'inactive',
        order: mapped,
      };
    }
    if (order.status !== 'ready') {
      return {
        ok: false,
        message: `Token ${order.token} is currently "${order.status}", not Ready for Pickup yet.`,
        state: 'not_ready',
        order: mapped,
      };
    }

    const now = new Date();
    const nextPaymentStatus =
      recordCashIfPending && order.paymentStatus === 'pending' ? 'paid' : order.paymentStatus;
    const nextTimeline: OrderStatusEvent[] = [
      ...(order.timeline ?? []),
      { status: 'collected', at: now.toISOString(), actorLabel: actor.name, note: 'Token verified at counter' },
    ];

    const [saved] = await tx
      .update(orders)
      .set({
        status: 'collected',
        paymentStatus: nextPaymentStatus,
        timeline: nextTimeline,
        version: order.version + 1,
        updatedAt: now,
      })
      .where(eq(orders.id, order.id))
      .returning();

    if (recordCashIfPending) {
      await tx
        .update(payments)
        .set({ status: 'paid', recordedBy: actor.name })
        .where(and(eq(payments.orderId, order.id), eq(payments.status, 'pending')));
    }

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'TOKEN_VERIFIED',
      entity: 'order',
      entityId: order.token,
      details: { recordCashIfPending },
    });

    emitRealtimeEvent({
      channel: 'orders',
      type: 'ORDER_COLLECTED',
      targetUserId: order.studentId ?? undefined,
    });

    return {
      ok: true,
      message: `Token ${order.token} verified and marked Collected.`,
      state: 'collected',
      order: mapOrdersWithItems([saved], items)[0],
    };
  });
}

export async function recordCounterPayment(
  actor: AuthenticatedActor,
  paymentId: string,
  method: 'cash_counter' | 'card_counter' = 'cash_counter',
) {
  const rows = await db.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
  const pay = rows[0];
  if (!pay) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment record not found.');

  await db.transaction(async (tx) => {
    await tx
      .update(payments)
      .set({
        status: 'paid',
        method,
        recordedBy: actor.name,
        reference: `${method === 'cash_counter' ? 'CASH' : 'CARD'}-${pay.tokenSnapshot}`,
      })
      .where(eq(payments.id, paymentId));

    await tx
      .update(orders)
      .set({ paymentStatus: 'paid', paymentMethod: method, updatedAt: new Date() })
      .where(eq(orders.id, pay.orderId));

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'COUNTER_PAYMENT_RECORDED',
      entity: 'payment',
      entityId: pay.tokenSnapshot,
      details: { method, amount: pay.amount },
    });
  });

  emitRealtimeEvent({ channel: 'orders', type: 'PAYMENT_RECORDED' });
}

export async function toggleMenuItemAvailability(actor: AuthenticatedActor, itemId: string) {
  const rows = await db.select().from(menuItems).where(eq(menuItems.id, itemId)).limit(1);
  const item = rows[0];
  if (!item) throw new AppError(404, 'ITEM_NOT_FOUND', 'Menu item not found.');
  const nextVal = !item.manualAvailable;

  await db.transaction(async (tx) => {
    await tx
      .update(menuItems)
      .set({ manualAvailable: nextVal, version: item.version + 1, updatedAt: new Date() })
      .where(eq(menuItems.id, itemId));

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'AVAILABILITY_TOGGLED',
      entity: 'menu_item',
      entityId: item.id,
      details: { available: nextVal },
    });
  });

  emitRealtimeEvent({ channel: 'menu', type: 'MENU_UPDATED', targetRole: 'all' });
  return { manualAvailable: nextVal };
}

export async function saveMenuItem(
  actor: AuthenticatedActor,
  input: {
    id?: string;
    name: string;
    tamilName?: string;
    description: string;
    stallId: string;
    categoryId: string;
    imageUrl: string;
    prepMinutes: number;
    isRestockEligible: boolean;
    requiresLunchCheckIn: boolean;
    dietaryTags: DietaryTag[];
    allergens: Allergen[];
    price?: number;
    stockCount?: number;
  },
) {
  if (input.name.trim().length < 2) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Item name is required.');
  }

  const now = new Date();
  if (input.id) {
    const rows = await db.select().from(menuItems).where(eq(menuItems.id, input.id)).limit(1);
    const existing = rows[0];
    if (!existing) throw new AppError(404, 'ITEM_NOT_FOUND', 'Menu item not found.');

    await db.transaction(async (tx) => {
      // Strictly preserves existing price & stockCount (FR-103 separation of duties)
      await tx
        .update(menuItems)
        .set({
          name: input.name.trim(),
          tamilName: input.tamilName?.trim() || null,
          description: input.description.trim(),
          stallId: input.stallId,
          categoryId: input.categoryId,
          imageUrl: input.imageUrl,
          prepMinutes: Math.max(1, input.prepMinutes),
          isRestockEligible: input.isRestockEligible,
          requiresLunchCheckIn: input.requiresLunchCheckIn,
          dietaryTags: input.dietaryTags,
          allergens: input.allergens,
          version: existing.version + 1,
          updatedAt: now,
        })
        .where(eq(menuItems.id, input.id!));

      await tx.insert(auditLogs).values({
        id: makeId('aud'),
        actorId: actor.id,
        actorLabel: actor.name,
        action: 'MENU_ITEM_EDITED',
        entity: 'menu_item',
        entityId: input.id!,
        details: { name: input.name.trim() },
      });
    });

    emitRealtimeEvent({ channel: 'menu', type: 'MENU_UPDATED', targetRole: 'all' });
    return { id: input.id };
  }

  if (actor.role !== 'admin') {
    throw new AppError(403, 'UNAUTHORIZED', 'Creating new priced menu items requires Admin role.');
  }

  const id = makeId('item');
  const price = Math.max(1, input.price ?? 40);
  const stockCount = Math.max(0, input.stockCount ?? 20);

  await db.transaction(async (tx) => {
    await tx.insert(menuItems).values({
      id,
      stallId: input.stallId,
      categoryId: input.categoryId,
      name: input.name.trim(),
      tamilName: input.tamilName?.trim() || null,
      description: input.description.trim(),
      imageUrl: input.imageUrl,
      price,
      prepMinutes: Math.max(1, input.prepMinutes),
      stockCount,
      dailyCap: 60,
      manualAvailable: stockCount > 0,
      isArchived: false,
      isRestockEligible: input.isRestockEligible,
      requiresLunchCheckIn: input.requiresLunchCheckIn,
      isFeatured: false,
      dietaryTags: input.dietaryTags,
      allergens: input.allergens,
      version: 1,
      updatedAt: now,
    });

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'MENU_ITEM_CREATED',
      entity: 'menu_item',
      entityId: id,
      details: { name: input.name.trim(), price },
    });
  });

  emitRealtimeEvent({ channel: 'menu', type: 'MENU_UPDATED', targetRole: 'all' });
  return { id };
}

export async function updateMenuItemPrice(actor: AuthenticatedActor, itemId: string, newPrice: number) {
  if (!Number.isFinite(newPrice) || newPrice <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Price must be greater than zero.');
  }

  const rounded = roundMoney(newPrice);
  const rows = await db.select().from(menuItems).where(eq(menuItems.id, itemId)).limit(1);
  const item = rows[0];
  if (!item) throw new AppError(404, 'ITEM_NOT_FOUND', 'Menu item not found.');

  await db.transaction(async (tx) => {
    await tx
      .update(menuItems)
      .set({ price: rounded, version: item.version + 1, updatedAt: new Date() })
      .where(eq(menuItems.id, itemId));

    await tx.insert(priceHistory).values({
      id: makeId('ph'),
      foodItemId: item.id,
      foodItemName: item.name,
      oldPrice: item.price,
      newPrice: rounded,
      changedBy: actor.name,
      approvedBy: actor.name,
      source: 'direct',
    });

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'PRICE_UPDATED',
      entity: 'menu_item',
      entityId: item.id,
      details: { oldPrice: item.price, newPrice: rounded },
    });
  });

  emitRealtimeEvent({ channel: 'menu', type: 'PRICE_UPDATED', targetRole: 'all' });
}

export async function updateMenuItemStock(
  actor: AuthenticatedActor,
  itemId: string,
  deltaOrAbsolute: number,
  mode: 'add' | 'set',
  reason: string,
) {
  const rows = await db.select().from(menuItems).where(eq(menuItems.id, itemId)).limit(1);
  const item = rows[0];
  if (!item) throw new AppError(404, 'ITEM_NOT_FOUND', 'Menu item not found.');

  const nextStock = Math.max(0, mode === 'add' ? item.stockCount + deltaOrAbsolute : deltaOrAbsolute);
  const delta = nextStock - item.stockCount;

  await db.transaction(async (tx) => {
    await tx
      .update(menuItems)
      .set({
        stockCount: nextStock,
        manualAvailable: nextStock > 0 ? true : false,
        version: item.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(menuItems.id, itemId));

    await tx.insert(stockTransactions).values({
      id: makeId('sm'),
      targetType: 'menu_item',
      targetId: item.id,
      targetName: item.name,
      type: delta >= 0 ? 'delivery' : 'adjustment',
      delta,
      unit: 'portions',
      reason: reason.trim() || 'Counter stock update',
      actorId: actor.id,
      actorLabel: actor.name,
    });

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'STOCK_UPDATED',
      entity: 'menu_item',
      entityId: item.id,
      details: { from: item.stockCount, to: nextStock, reason: reason.trim() || 'Counter stock update' },
    });
  });

  emitRealtimeEvent({ channel: 'inventory', type: 'STOCK_UPDATED', targetRole: 'all' });
}

export async function archiveMenuItem(actor: AuthenticatedActor, itemId: string) {
  await db.transaction(async (tx) => {
    await tx
      .update(menuItems)
      .set({ isArchived: true, manualAvailable: false, updatedAt: new Date() })
      .where(eq(menuItems.id, itemId));
    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'MENU_ITEM_ARCHIVED',
      entity: 'menu_item',
      entityId: itemId,
      details: {},
    });
  });
  emitRealtimeEvent({ channel: 'menu', type: 'MENU_UPDATED', targetRole: 'all' });
}

export async function addIngredient(
  actor: AuthenticatedActor,
  input: { name: string; unit: string; currentStock: number; minThreshold: number; supplier: string },
) {
  if (!input.name.trim()) throw new AppError(400, 'VALIDATION_ERROR', 'Ingredient name is required.');
  const id = makeId('ing');
  await db.transaction(async (tx) => {
    await tx.insert(ingredients).values({
      id,
      name: input.name.trim(),
      unit: input.unit.trim() || 'kg',
      currentStock: Math.max(0, input.currentStock),
      reservedStock: 0,
      minThreshold: Math.max(0, input.minThreshold),
      supplier: input.supplier.trim() || 'Campus Supplier',
      version: 1,
    });
    await tx.insert(stockTransactions).values({
      id: makeId('sm'),
      targetType: 'ingredient',
      targetId: id,
      targetName: input.name.trim(),
      type: 'delivery',
      delta: Math.max(0, input.currentStock),
      unit: input.unit.trim() || 'kg',
      reason: 'Initial stock entry',
      actorId: actor.id,
      actorLabel: actor.name,
    });
  });
  emitRealtimeEvent({ channel: 'inventory', type: 'INGREDIENT_ADDED' });
  return { id };
}

export async function adjustIngredientStock(
  actor: AuthenticatedActor,
  ingredientId: string,
  delta: number,
  reason: string,
  type: 'delivery' | 'adjustment',
) {
  if (!Number.isFinite(delta) || delta === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Enter a non-zero quantity change.');
  }
  const rows = await db.select().from(ingredients).where(eq(ingredients.id, ingredientId)).limit(1);
  const ing = rows[0];
  if (!ing) throw new AppError(404, 'INGREDIENT_NOT_FOUND', 'Ingredient not found.');

  const nextStock = roundMoney(Math.max(0, ing.currentStock + delta));
  await db.transaction(async (tx) => {
    await tx
      .update(ingredients)
      .set({ currentStock: nextStock, version: ing.version + 1, updatedAt: new Date() })
      .where(eq(ingredients.id, ingredientId));
    await tx.insert(stockTransactions).values({
      id: makeId('sm'),
      targetType: 'ingredient',
      targetId: ing.id,
      targetName: ing.name,
      type,
      delta,
      unit: ing.unit,
      reason: reason.trim() || (type === 'delivery' ? 'Supplier delivery' : 'Stock adjustment'),
      actorId: actor.id,
      actorLabel: actor.name,
    });
    if (nextStock <= ing.minThreshold) {
      await tx.insert(notifications).values({
        id: makeId('not'),
        targetRole: 'staff',
        userId: null,
        type: 'stock',
        title: `Low ingredient: ${ing.name}`,
        message: `${nextStock} ${ing.unit} remaining (threshold ${ing.minThreshold} ${ing.unit}).`,
        isRead: false,
      });
    }
  });
  emitRealtimeEvent({ channel: 'inventory', type: 'STOCK_UPDATED' });
}

export async function recordWastage(actor: AuthenticatedActor, foodItemId: string, portions: number, reason: string) {
  if (!Number.isInteger(portions) || portions <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Wastage portions must be greater than zero.');
  }
  const rows = await db.select().from(menuItems).where(eq(menuItems.id, foodItemId)).limit(1);
  const item = rows[0];
  if (!item) throw new AppError(404, 'ITEM_NOT_FOUND', 'Menu item not found.');

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(wastageRecords).values({
      id: makeId('wst'),
      date: now.toISOString().slice(0, 10),
      foodItemId: item.id,
      foodItemName: item.name,
      portions,
      estimatedCost: roundMoney(item.price * portions),
      reason: reason.trim() || 'End-of-period wastage',
      actorId: actor.id,
      actorLabel: actor.name,
    });
    await tx.insert(stockTransactions).values({
      id: makeId('sm'),
      targetType: 'menu_item',
      targetId: item.id,
      targetName: item.name,
      type: 'wastage',
      delta: -portions,
      unit: 'portions',
      reason: reason.trim() || 'Wastage logged',
      actorId: actor.id,
      actorLabel: actor.name,
    });
  });
  emitRealtimeEvent({ channel: 'inventory', type: 'WASTAGE_RECORDED' });
}

export async function saveStall(
  actor: AuthenticatedActor,
  input: {
    id?: string;
    name: string;
    category: string;
    description: string;
    imageUrl: string;
    openingTime: string;
    closingTime: string;
    prepCapacityPerPeriod: number;
    isActive: boolean;
  },
) {
  if (!input.name.trim()) throw new AppError(400, 'VALIDATION_ERROR', 'Stall name is required.');
  if (input.id) {
    await db
      .update(stalls)
      .set({
        name: input.name.trim(),
        category: input.category,
        description: input.description,
        imageUrl: input.imageUrl,
        openingTime: input.openingTime,
        closingTime: input.closingTime,
        prepCapacityPerPeriod: input.prepCapacityPerPeriod,
        isActive: input.isActive,
      })
      .where(eq(stalls.id, input.id));
    emitRealtimeEvent({ channel: 'menu', type: 'STALL_UPDATED', targetRole: 'all' });
    return { id: input.id };
  }
  const id = makeId('stall');
  await db.insert(stalls).values({
    id,
    canteenId: 'canteen-1',
    name: input.name.trim(),
    category: input.category,
    description: input.description,
    imageUrl: input.imageUrl,
    openingTime: input.openingTime,
    closingTime: input.closingTime,
    prepCapacityPerPeriod: input.prepCapacityPerPeriod,
    popularityScore: 80,
    historicalDemandIndex: 1.0,
    isActive: input.isActive,
  });
  await db.insert(auditLogs).values({
    id: makeId('aud'),
    actorId: actor.id,
    actorLabel: actor.name,
    action: 'STALL_CREATED',
    entity: 'stall',
    entityId: id,
    details: { name: input.name.trim() },
  });
  emitRealtimeEvent({ channel: 'menu', type: 'STALL_UPDATED', targetRole: 'all' });
  return { id };
}

export async function toggleStallActive(stallId: string) {
  const rows = await db.select().from(stalls).where(eq(stalls.id, stallId)).limit(1);
  if (!rows[0]) throw new AppError(404, 'STALL_NOT_FOUND', 'Stall not found.');
  await db.update(stalls).set({ isActive: !rows[0].isActive }).where(eq(stalls.id, stallId));
  emitRealtimeEvent({ channel: 'menu', type: 'STALL_UPDATED', targetRole: 'all' });
}

export async function savePickupSlot(input: {
  id?: string;
  slotTime: string;
  label: string;
  maxPortions: number;
  maxOrders?: number;
  isActive: boolean;
}) {
  if (!input.label.trim()) throw new AppError(400, 'VALIDATION_ERROR', 'Slot label is required.');
  if (input.id) {
    await db
      .update(pickupSlots)
      .set({
        slotTime: input.slotTime,
        label: input.label.trim(),
        maxPortions: Math.max(1, input.maxPortions),
        maxOrders: input.maxOrders ?? null,
        isActive: input.isActive,
      })
      .where(eq(pickupSlots.id, input.id));
    emitRealtimeEvent({ channel: 'menu', type: 'SLOT_UPDATED', targetRole: 'all' });
    return { id: input.id };
  }
  const id = makeId('slot');
  await db.insert(pickupSlots).values({
    id,
    canteenId: 'canteen-1',
    slotTime: input.slotTime,
    label: input.label.trim(),
    maxPortions: Math.max(1, input.maxPortions),
    portionsBooked: 0,
    maxOrders: input.maxOrders ?? null,
    isActive: input.isActive,
  });
  emitRealtimeEvent({ channel: 'menu', type: 'SLOT_UPDATED', targetRole: 'all' });
  return { id };
}

export async function toggleSlotActive(slotId: string) {
  const rows = await db.select().from(pickupSlots).where(eq(pickupSlots.id, slotId)).limit(1);
  if (!rows[0]) throw new AppError(404, 'SLOT_NOT_FOUND', 'Slot not found.');
  await db.update(pickupSlots).set({ isActive: !rows[0].isActive }).where(eq(pickupSlots.id, slotId));
  emitRealtimeEvent({ channel: 'menu', type: 'SLOT_UPDATED', targetRole: 'all' });
}

export async function toggleUserStatus(actor: AuthenticatedActor, userId: string) {
  const rows = await db.select().from(profiles).where(eq(profiles.id, userId)).limit(1);
  const user = rows[0];
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
  const nextStatus = user.status === 'active' ? 'suspended' : 'active';
  await db.transaction(async (tx) => {
    await tx.update(profiles).set({ status: nextStatus, updatedAt: new Date() }).where(eq(profiles.id, userId));
    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'USER_STATUS_CHANGED',
      entity: user.role,
      entityId: userId,
      details: { status: nextStatus },
    });
  });
  return { status: nextStatus };
}

export async function addStaffMember(
  actor: AuthenticatedActor,
  input: { name: string; email: string; assignedStallIds: string[]; password?: string },
) {
  if (!input.name.trim() || !input.email.trim()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Name and email are required.');
  }
  const email = input.email.trim().toLowerCase();
  const existing = await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.email, email)).limit(1);
  if (existing[0]) {
    throw new AppError(409, 'EMAIL_EXISTS', 'A staff or user account already uses this email.');
  }

  const id = makeId('staff');
  await db.transaction(async (tx) => {
    await tx.insert(profiles).values({
      id,
      email,
      name: input.name.trim(),
      passwordHash: hashSecret(input.password?.trim() || 'Namma@1234'),
      role: 'staff',
      status: 'active',
      canteenId: 'canteen-1',
      assignedStallIds: input.assignedStallIds,
      permissions: ['ORDER_STATUS', 'CASH_RECORD', 'AVAILABILITY_TOGGLE', 'MENU_EDIT', 'STOCK_EDIT'],
    });
    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'STAFF_CREATED',
      entity: 'staff',
      entityId: id,
      details: { email },
    });
  });
  return { id };
}

export async function assignStaffStall(staffId: string, stallId: string) {
  const rows = await db.select().from(profiles).where(eq(profiles.id, staffId)).limit(1);
  const staffUser = rows[0];
  if (!staffUser) throw new AppError(404, 'USER_NOT_FOUND', 'Staff member not found.');
  const current = staffUser.assignedStallIds ?? [];
  const next = current.includes(stallId) ? current.filter((id) => id !== stallId) : [...current, stallId];
  await db.update(profiles).set({ assignedStallIds: next, updatedAt: new Date() }).where(eq(profiles.id, staffId));
}

export async function toggleStaffPermission(actor: AuthenticatedActor, staffId: string, code: PermissionCode) {
  const rows = await db.select().from(profiles).where(eq(profiles.id, staffId)).limit(1);
  const staffUser = rows[0];
  if (!staffUser) throw new AppError(404, 'USER_NOT_FOUND', 'Staff member not found.');
  const current = staffUser.permissions ?? [];
  const next = current.includes(code) ? current.filter((p) => p !== code) : [...current, code];
  await db.transaction(async (tx) => {
    await tx.update(profiles).set({ permissions: next, updatedAt: new Date() }).where(eq(profiles.id, staffId));
    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'PERMISSION_UPDATED',
      entity: 'staff',
      entityId: staffId,
      details: { permission: code, granted: next.includes(code) },
    });
  });
}

export async function submitComplaint(
  actor: AuthenticatedActor,
  input: { category: ComplaintCategory; description: string; orderId?: string; stallId?: string },
) {
  if (input.description.trim().length < 8) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Please describe the issue (at least 8 characters).');
  }
  let tokenSnapshot: string | null = null;
  if (input.orderId) {
    const ord = await db.select({ token: orders.token }).from(orders).where(eq(orders.id, input.orderId)).limit(1);
    tokenSnapshot = ord[0]?.token ?? null;
  }

  const id = makeId('cmp');
  await db.transaction(async (tx) => {
    await tx.insert(complaints).values({
      id,
      studentId: actor.id,
      studentName: actor.name,
      orderId: input.orderId || null,
      tokenSnapshot,
      stallId: input.stallId || null,
      category: input.category,
      priority: input.category === 'hygiene' ? 'high' : 'medium',
      description: input.description.trim(),
      status: 'open',
    });
    await tx.insert(notifications).values({
      id: makeId('not'),
      targetRole: 'admin',
      userId: null,
      type: 'complaint',
      title: `New complaint from ${actor.name}`,
      message: `${input.category.replace('_', ' ')} — ${input.description.trim().slice(0, 72)}`,
      isRead: false,
    });
  });
  emitRealtimeEvent({ channel: 'complaints', type: 'COMPLAINT_SUBMITTED' });
  return { id };
}

export async function updateComplaint(
  actor: AuthenticatedActor,
  complaintId: string,
  patch: {
    status: ComplaintStatus;
    priority: ComplaintPriority;
    resolution?: string;
    internalNote?: string;
    assigneeName?: string;
  },
) {
  const rows = await db.select().from(complaints).where(eq(complaints.id, complaintId)).limit(1);
  const existing = rows[0];
  if (!existing) throw new AppError(404, 'COMPLAINT_NOT_FOUND', 'Complaint not found.');

  await db.transaction(async (tx) => {
    await tx
      .update(complaints)
      .set({
        status: patch.status,
        priority: patch.priority,
        resolution: patch.resolution ?? existing.resolution,
        internalNote: patch.internalNote ?? existing.internalNote,
        assigneeName: patch.assigneeName ?? existing.assigneeName,
        updatedAt: new Date(),
      })
      .where(eq(complaints.id, complaintId));

    await tx.insert(notifications).values({
      id: makeId('not'),
      targetRole: 'student',
      userId: existing.studentId,
      type: 'complaint',
      title: `Complaint updated: ${patch.status.replace('_', ' ')}`,
      message: patch.resolution || 'Support team reviewed your ticket.',
      isRead: false,
    });

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'COMPLAINT_UPDATED',
      entity: 'complaint',
      entityId: complaintId,
      details: { status: patch.status },
    });
  });
  emitRealtimeEvent({ channel: 'complaints', type: 'COMPLAINT_UPDATED', targetUserId: existing.studentId });
}

export async function submitFeedback(
  actor: AuthenticatedActor,
  input: { orderId: string; rating: 1 | 2 | 3 | 4 | 5; comment: string },
) {
  const orderRows = await db.select().from(orders).where(eq(orders.id, input.orderId)).limit(1);
  const order = orderRows[0];
  if (!order || order.status !== 'collected') {
    throw new AppError(409, 'FEEDBACK_NOT_ELIGIBLE', 'Feedback can only be submitted for collected orders (FR-84).');
  }
  const existing = await db.select().from(feedback).where(eq(feedback.orderId, input.orderId)).limit(1);
  if (existing[0]) {
    throw new AppError(409, 'DUPLICATE_FEEDBACK', 'You already submitted feedback for this order.');
  }

  const id = makeId('fb');
  await db.insert(feedback).values({
    id,
    orderId: order.id,
    tokenSnapshot: order.token,
    studentId: actor.id,
    studentName: actor.name,
    stallId: order.stallId,
    rating: input.rating,
    comment: input.comment.trim() || 'Rated order',
  });
  emitRealtimeEvent({ channel: 'system', type: 'FEEDBACK_SUBMITTED', targetRole: 'all' });
  return { id };
}

export async function markNotificationRead(actor: AuthenticatedActor, notificationId: string) {
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(
      actor.role === 'student'
        ? and(eq(notifications.id, notificationId), eq(notifications.userId, actor.id))
        : eq(notifications.id, notificationId),
    );
}

export async function markAllNotificationsRead(actor: AuthenticatedActor, role: UserRole) {
  if (role === 'student') {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(sql`${notifications.userId} = ${actor.id} OR (${notifications.targetRole} IN ('student', 'all') AND ${notifications.userId} IS NULL)`);
    return;
  }
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(inArray(notifications.targetRole, [role, 'all']));
}

export async function publishAnnouncement(
  actor: AuthenticatedActor,
  input: { title: string; message: string; audience: 'all' | 'students' | 'staff' },
) {
  if (!input.title.trim() || !input.message.trim()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Title and message are required.');
  }
  const id = makeId('ann');
  await db.transaction(async (tx) => {
    await tx.insert(announcements).values({
      id,
      title: input.title.trim(),
      message: input.message.trim(),
      audience: input.audience,
      publishedBy: actor.name,
    });
    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'ANNOUNCEMENT_PUBLISHED',
      entity: 'announcement',
      entityId: id,
      details: { audience: input.audience },
    });
  });
  emitRealtimeEvent({ channel: 'notifications', type: 'ANNOUNCEMENT_PUBLISHED', targetRole: 'all' });
  return { id };
}

export async function updateSystemSettings(
  actor: AuthenticatedActor,
  patch: Partial<SystemSettings> & { campusContext?: Partial<CampusContext> },
) {
  const rows = await db.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1);
  const current = rows[0];
  if (!current) throw new AppError(404, 'SETTINGS_NOT_FOUND', 'System settings record missing.');

  const nextCampusContext: CampusContext = patch.campusContext
    ? { ...current.campusContext, ...patch.campusContext }
    : current.campusContext;

  await db.transaction(async (tx) => {
    await tx
      .update(systemSettings)
      .set({
        demoMode: patch.demoMode ?? current.demoMode,
        taxRatePercent: patch.taxRatePercent ?? current.taxRatePercent,
        maxWalletBalance: patch.maxWalletBalance ?? current.maxWalletBalance,
        gracePeriodMinutes: patch.gracePeriodMinutes ?? current.gracePeriodMinutes,
        dailyTokenLimit: patch.dailyTokenLimit ?? current.dailyTokenLimit,
        lowStockThreshold: patch.lowStockThreshold ?? current.lowStockThreshold,
        lunchCheckInWindowHours: patch.lunchCheckInWindowHours ?? current.lunchCheckInWindowHours,
        stockDeductionTrigger: patch.stockDeductionTrigger ?? current.stockDeductionTrigger,
        closureNotice: patch.closureNotice ?? current.closureNotice,
        isCanteenClosed: patch.isCanteenClosed ?? current.isCanteenClosed,
        campusContext: nextCampusContext,
        updatedAt: new Date(),
      })
      .where(eq(systemSettings.id, 'global'));

    await tx.insert(auditLogs).values({
      id: makeId('aud'),
      actorId: actor.id,
      actorLabel: actor.name,
      action: 'SETTINGS_UPDATED',
      entity: 'system_settings',
      entityId: 'global',
      details: { demoMode: patch.demoMode ?? current.demoMode, isCanteenClosed: patch.isCanteenClosed ?? current.isCanteenClosed },
    });
  });

  emitRealtimeEvent({ channel: 'settings', type: 'SETTINGS_UPDATED', targetRole: 'all' });
}

export async function resetDemoDatabase(actor: AuthenticatedActor) {
  const rows = await db.select().from(systemSettings).where(eq(systemSettings.id, 'global')).limit(1);
  if (!rows[0]?.demoMode) {
    throw new AppError(403, 'DEMO_MODE_REQUIRED', 'Demo reset is only allowed when Demo Mode is enabled.');
  }
  await ensureDatabaseSeeded(true);
  await db.insert(auditLogs).values({
    id: makeId('aud'),
    actorId: actor.id,
    actorLabel: actor.name,
    action: 'DEMO_DATA_RESET_BY_USER',
    entity: 'system',
    entityId: 'global',
    details: {},
  });
  emitRealtimeEvent({ channel: 'system', type: 'DEMO_RESET', targetRole: 'all' });
}
