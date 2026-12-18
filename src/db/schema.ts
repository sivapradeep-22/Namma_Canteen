import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  Allergen,
  CampusContext,
  DietaryTag,
  OrderStatusEvent,
  PermissionCode,
  StudentPreferences,
} from '../types/domain.ts';

export const profiles = pgTable(
  'profiles',
  {
    id: text('id').primaryKey(),
    firebaseUid: text('firebase_uid').unique(),
    email: text('email').notNull().unique(),
    name: text('name').notNull(),
    passwordHash: text('password_hash'),
    role: text('role').$type<'student' | 'staff' | 'admin'>().notNull().default('student'),
    status: text('status').$type<'active' | 'suspended' | 'offboarded'>().notNull().default('active'),
    rollNumber: text('roll_number'),
    department: text('department'),
    canteenId: text('canteen_id'),
    assignedStallIds: jsonb('assigned_stall_ids').$type<string[]>().notNull().default([]),
    permissions: jsonb('permissions').$type<PermissionCode[]>().notNull().default([]),
    dietaryPreferences: jsonb('dietary_preferences').$type<DietaryTag[]>().notNull().default([]),
    preferences: jsonb('preferences').$type<StudentPreferences | null>(),
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    loginLockedUntil: timestamp('login_locked_until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_profiles_role_status').on(table.role, table.status),
  ],
);

export const wallets = pgTable(
  'wallets',
  {
    studentId: text('student_id')
      .primaryKey()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    balance: doublePrecision('balance').notNull().default(0),
    maxBalance: doublePrecision('max_balance').notNull().default(2000),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('chk_wallets_balance_nonneg', sql`${table.balance} >= 0`),
    check('chk_wallets_max_positive', sql`${table.maxBalance} > 0`),
  ],
);

export const walletLedger = pgTable(
  'wallet_ledger',
  {
    id: text('id').primaryKey(),
    studentId: text('student_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    type: text('type').$type<'top_up' | 'payment' | 'refund' | 'adjustment'>().notNull(),
    amount: doublePrecision('amount').notNull(),
    balanceAfter: doublePrecision('balance_after').notNull(),
    reference: text('reference').notNull(),
    reason: text('reason'),
    idempotencyKey: text('idempotency_key').unique(),
    actorId: text('actor_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_wallet_ledger_student_created').on(table.studentId, table.createdAt),
  ],
);

export const idCards = pgTable('id_cards', {
  id: text('id').primaryKey(),
  studentId: text('student_id')
    .notNull()
    .unique()
    .references(() => profiles.id, { onDelete: 'cascade' }),
  cardUid: text('card_uid').notNull().unique(),
  isFrozen: boolean('is_frozen').notNull().default(false),
  lastCheckInAt: timestamp('last_check_in_at', { withTimezone: true }),
  failedPinAttempts: integer('failed_pin_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cardPins = pgTable('card_pins', {
  cardId: text('card_id')
    .primaryKey()
    .references(() => idCards.id, { onDelete: 'cascade' }),
  pinHash: text('pin_hash').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const canteens = pgTable('canteens', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  location: text('location').notNull(),
  operatingStart: text('operating_start').notNull().default('07:30'),
  operatingEnd: text('operating_end').notNull().default('19:30'),
  dailyTokenLimit: integer('daily_token_limit').notNull().default(900),
  isActive: boolean('is_active').notNull().default(true),
});

export const stalls = pgTable(
  'stalls',
  {
    id: text('id').primaryKey(),
    canteenId: text('canteen_id')
      .notNull()
      .references(() => canteens.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: text('category').notNull(),
    description: text('description').notNull(),
    imageUrl: text('image_url').notNull(),
    openingTime: text('opening_time').notNull(),
    closingTime: text('closing_time').notNull(),
    prepCapacityPerPeriod: integer('prep_capacity_per_period').notNull().default(20),
    popularityScore: integer('popularity_score').notNull().default(85),
    historicalDemandIndex: doublePrecision('historical_demand_index').notNull().default(1.0),
    isActive: boolean('is_active').notNull().default(true),
  },
  (table) => [index('idx_stalls_canteen').on(table.canteenId)],
);

export const categories = pgTable('categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description'),
  requiresLunchCheckIn: boolean('requires_lunch_check_in').notNull().default(false),
});

export const pickupSlots = pgTable(
  'pickup_slots',
  {
    id: text('id').primaryKey(),
    canteenId: text('canteen_id')
      .notNull()
      .references(() => canteens.id, { onDelete: 'cascade' }),
    slotTime: text('slot_time').notNull(),
    label: text('label').notNull(),
    maxPortions: integer('max_portions').notNull().default(60),
    portionsBooked: integer('portions_booked').notNull().default(0),
    maxOrders: integer('max_orders'),
    isActive: boolean('is_active').notNull().default(true),
  },
  (table) => [
    check('chk_slots_booked_nonneg', sql`${table.portionsBooked} >= 0`),
    check('chk_slots_max_positive', sql`${table.maxPortions} > 0`),
  ],
);

export const menuItems = pgTable(
  'menu_items',
  {
    id: text('id').primaryKey(),
    stallId: text('stall_id')
      .notNull()
      .references(() => stalls.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    name: text('name').notNull(),
    tamilName: text('tamil_name'),
    description: text('description').notNull(),
    imageUrl: text('image_url'),
    price: doublePrecision('price').notNull(),
    prepMinutes: integer('prep_minutes').notNull().default(5),
    stockCount: integer('stock_count').notNull().default(0),
    dailyCap: integer('daily_cap'),
    manualAvailable: boolean('manual_available').notNull().default(true),
    isArchived: boolean('is_archived').notNull().default(false),
    isRestockEligible: boolean('is_restock_eligible').notNull().default(false),
    requiresLunchCheckIn: boolean('requires_lunch_check_in').notNull().default(false),
    isFeatured: boolean('is_featured').notNull().default(false),
    dietaryTags: jsonb('dietary_tags').$type<DietaryTag[]>().notNull().default([]),
    allergens: jsonb('allergens').$type<Allergen[]>().notNull().default([]),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('chk_menu_price_nonneg', sql`${table.price} >= 0`),
    check('chk_menu_stock_nonneg', sql`${table.stockCount} >= 0`),
    check('chk_menu_prep_positive', sql`${table.prepMinutes} > 0`),
    index('idx_menu_stall_category').on(table.stallId, table.categoryId),
  ],
);

export const tokenCounters = pgTable(
  'token_counters',
  {
    canteenId: text('canteen_id')
      .notNull()
      .references(() => canteens.id, { onDelete: 'cascade' }),
    tokenDate: text('token_date').notNull(),
    lastSequence: integer('last_sequence').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.canteenId, table.tokenDate] })],
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull(),
    canteenId: text('canteen_id')
      .notNull()
      .references(() => canteens.id),
    stallId: text('stall_id')
      .notNull()
      .references(() => stalls.id),
    studentId: text('student_id').references(() => profiles.id, { onDelete: 'set null' }),
    studentName: text('student_name').notNull(),
    pickupSlotId: text('pickup_slot_id'),
    pickupLabel: text('pickup_label'),
    status: text('status').notNull().default('received'),
    paymentMethod: text('payment_method').notNull(),
    paymentStatus: text('payment_status').notNull().default('pending'),
    subtotal: doublePrecision('subtotal').notNull().default(0),
    taxAmount: doublePrecision('tax_amount').notNull().default(0),
    total: doublePrecision('total').notNull().default(0),
    prepStarted: boolean('prep_started').notNull().default(false),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    expiryProcessed: boolean('expiry_processed').notNull().default(false),
    missedResolution: text('missed_resolution'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    cartHash: text('cart_hash'),
    onBehalf: boolean('on_behalf').notNull().default(false),
    cancelReasonCode: text('cancel_reason_code'),
    cancelNote: text('cancel_note'),
    timeline: jsonb('timeline').$type<OrderStatusEvent[]>().notNull().default([]),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_orders_status_created').on(table.status, table.createdAt),
    index('idx_orders_student_created').on(table.studentId, table.createdAt),
    index('idx_orders_token').on(table.token),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    foodItemId: text('food_item_id')
      .notNull()
      .references(() => menuItems.id),
    nameSnapshot: text('name_snapshot').notNull(),
    quantity: integer('quantity').notNull(),
    unitPrice: doublePrecision('unit_price').notNull(),
    isRestockEligible: boolean('is_restock_eligible').notNull().default(false),
    notes: text('notes'),
  },
  (table) => [
    check('chk_order_items_qty_pos', sql`${table.quantity} > 0`),
    index('idx_order_items_order').on(table.orderId),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    tokenSnapshot: text('token_snapshot').notNull(),
    studentName: text('student_name').notNull(),
    method: text('method').notNull(),
    amount: doublePrecision('amount').notNull(),
    status: text('status').notNull(),
    reference: text('reference').notNull(),
    recordedBy: text('recorded_by'),
    isSimulated: boolean('is_simulated').notNull().default(true),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_payments_order').on(table.orderId)],
);

export const ingredients = pgTable(
  'ingredients',
  {
    id: text('id').primaryKey(),
    foodItemId: text('food_item_id'),
    name: text('name').notNull(),
    unit: text('unit').notNull(),
    currentStock: doublePrecision('current_stock').notNull().default(0),
    reservedStock: doublePrecision('reserved_stock').notNull().default(0),
    minThreshold: doublePrecision('min_threshold').notNull().default(0),
    supplier: text('supplier').notNull(),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('chk_ingredients_stock_nonneg', sql`${table.currentStock} >= 0`)],
);

export const stockTransactions = pgTable(
  'stock_transactions',
  {
    id: text('id').primaryKey(),
    targetType: text('target_type').$type<'menu_item' | 'ingredient'>().notNull(),
    targetId: text('target_id').notNull(),
    targetName: text('target_name').notNull(),
    type: text('type')
      .$type<'delivery' | 'adjustment' | 'order_deduction' | 'restock' | 'wastage'>()
      .notNull(),
    delta: doublePrecision('delta').notNull(),
    unit: text('unit').notNull(),
    reason: text('reason').notNull(),
    actorId: text('actor_id'),
    actorLabel: text('actor_label').notNull(),
    orderId: text('order_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_stock_tx_created').on(table.createdAt)],
);

export const wastageRecords = pgTable(
  'wastage_records',
  {
    id: text('id').primaryKey(),
    date: text('date').notNull(),
    foodItemId: text('food_item_id')
      .notNull()
      .references(() => menuItems.id),
    foodItemName: text('food_item_name').notNull(),
    portions: integer('portions').notNull(),
    estimatedCost: doublePrecision('estimated_cost').notNull(),
    reason: text('reason').notNull(),
    actorId: text('actor_id').notNull(),
    actorLabel: text('actor_label').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('chk_wastage_portions_pos', sql`${table.portions} > 0`)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    targetRole: text('target_role').$type<'student' | 'staff' | 'admin' | 'all'>().notNull(),
    userId: text('user_id'),
    type: text('type').notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_notifications_role_user').on(table.targetRole, table.userId, table.createdAt)],
);

export const announcements = pgTable('announcements', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  audience: text('audience').$type<'all' | 'students' | 'staff'>().notNull().default('all'),
  publishedBy: text('published_by').notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
});

export const feedback = pgTable(
  'feedback',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .unique()
      .references(() => orders.id, { onDelete: 'cascade' }),
    tokenSnapshot: text('token_snapshot').notNull(),
    studentId: text('student_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    studentName: text('student_name').notNull(),
    stallId: text('stall_id')
      .notNull()
      .references(() => stalls.id),
    rating: integer('rating').notNull(),
    comment: text('comment').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('chk_feedback_rating', sql`${table.rating} >= 1 AND ${table.rating} <= 5`)],
);

export const complaints = pgTable('complaints', {
  id: text('id').primaryKey(),
  studentId: text('student_id')
    .notNull()
    .references(() => profiles.id, { onDelete: 'cascade' }),
  studentName: text('student_name').notNull(),
  orderId: text('order_id'),
  tokenSnapshot: text('token_snapshot'),
  stallId: text('stall_id'),
  category: text('category').notNull(),
  priority: text('priority').notNull().default('medium'),
  description: text('description').notNull(),
  status: text('status').notNull().default('open'),
  assigneeName: text('assignee_name'),
  resolution: text('resolution'),
  internalNote: text('internal_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const priceHistory = pgTable('price_history', {
  id: text('id').primaryKey(),
  foodItemId: text('food_item_id')
    .notNull()
    .references(() => menuItems.id, { onDelete: 'cascade' }),
  foodItemName: text('food_item_name').notNull(),
  oldPrice: doublePrecision('old_price').notNull(),
  newPrice: doublePrecision('new_price').notNull(),
  changedBy: text('changed_by').notNull(),
  approvedBy: text('approved_by'),
  source: text('source').$type<'direct' | 'proposal'>().notNull().default('direct'),
  effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull().defaultNow(),
});

export const systemSettings = pgTable('system_settings', {
  id: text('id').primaryKey().default('global'),
  demoMode: boolean('demo_mode').notNull().default(true),
  taxRatePercent: doublePrecision('tax_rate_percent').notNull().default(0),
  maxWalletBalance: doublePrecision('max_wallet_balance').notNull().default(2000),
  gracePeriodMinutes: integer('grace_period_minutes').notNull().default(15),
  dailyTokenLimit: integer('daily_token_limit').notNull().default(900),
  lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
  lunchCheckInWindowHours: integer('lunch_check_in_window_hours').notNull().default(3),
  stockDeductionTrigger: text('stock_deduction_trigger')
    .$type<'placed' | 'accepted' | 'completed'>()
    .notNull()
    .default('placed'),
  closureNotice: text('closure_notice').notNull().default(''),
  isCanteenClosed: boolean('is_canteen_closed').notNull().default(false),
  campusContext: jsonb('campus_context').$type<CampusContext>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id').notNull(),
    actorLabel: text('actor_label').notNull(),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    details: jsonb('details')
      .$type<Record<string, string | number | boolean | null>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_audit_entity_created').on(table.entity, table.createdAt),
    index('idx_audit_actor_created').on(table.actorId, table.createdAt),
  ],
);
