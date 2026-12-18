import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createInitialSeedData } from '../data';
import { auth } from '../lib/firebase';
import {
  adminService,
  ApiClientError,
  authService,
  canteenService,
  cardService,
  createIdempotencyKey,
  getInMemorySessionToken,
  inventoryService,
  menuService,
  orderService,
  realtimeService,
  setInMemorySessionToken,
  staffService,
  supportService,
  walletService,
  type BootstrapSnapshot,
  type DemoAccountSummary,
} from '../services';
import type {
  Administrator,
  Allergen,
  Announcement,
  AuditLogEntry,
  CampusContext,
  Canteen,
  CartItem,
  Category,
  Complaint,
  ComplaintCategory,
  ComplaintPriority,
  ComplaintStatus,
  DemoSession,
  DietaryTag,
  Feedback,
  FoodItem,
  InventoryItem,
  Notification,
  Order,
  OrderStatus,
  Payment,
  PermissionCode,
  PickupSlot,
  PriceHistoryEntry,
  StaffMember,
  Stall,
  StockMovement,
  Student,
  StudentPreferences,
  SystemSettings,
  ToastMessage,
  UserRole,
  Wallet,
  WalletTransaction,
  WastageRecord,
} from '../types';
import { isActiveOrderStatus } from '../utils';

const CART_STORAGE_KEY = 'namma_canteen_cart_v2';

export interface ActionResult<T = unknown> {
  ok: boolean;
  message: string;
  code?: string;
  data?: T;
}

function loadSavedCart(): { cart: CartItem[]; selectedSlotId: string } {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return { cart: [], selectedSlotId: 'slot-3' };
    const parsed = JSON.parse(raw) as { cart?: CartItem[]; selectedSlotId?: string };
    return {
      cart: Array.isArray(parsed.cart) ? parsed.cart : [],
      selectedSlotId: typeof parsed.selectedSlotId === 'string' ? parsed.selectedSlotId : 'slot-3',
    };
  } catch {
    return { cart: [], selectedSlotId: 'slot-3' };
  }
}

export interface AppStateContextValue {
  canteen: Canteen;
  stalls: Stall[];
  categories: Category[];
  pickupSlots: PickupSlot[];
  menuItems: FoodItem[];
  students: Student[];
  staff: StaffMember[];
  admin: Administrator;
  wallets: Record<string, Wallet>;
  walletTransactions: WalletTransaction[];
  orders: Order[];
  payments: Payment[];
  ingredients: InventoryItem[];
  stockMovements: StockMovement[];
  wastageRecords: WastageRecord[];
  notifications: Notification[];
  announcements: Announcement[];
  complaints: Complaint[];
  feedback: Feedback[];
  priceHistory: PriceHistoryEntry[];
  auditLogs: AuditLogEntry[];
  settings: SystemSettings;
  campusContext: CampusContext;
  demoAccounts: DemoAccountSummary[];
  session: DemoSession;
  cart: CartItem[];
  selectedSlotId: string;
  isLoading: boolean;
  isSyncing: boolean;
  connectionStatus: 'live' | 'reconnecting' | 'offline';
  lastSyncedAt: string | null;
  recentOrderIds: string[];

  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  notify: (message: string, tone?: ToastMessage['tone']) => void;
  refreshState: (silent?: boolean) => Promise<void>;

  activeStudent: Student | null;
  activeActorLabel: string;
  cartItemCount: number;
  getUnreadNotificationCount: (role: UserRole) => number;
  isLunchCheckInValid: (student: Student | null) => boolean;
  getNextAllowedStatuses: (order: Order) => OrderStatus[];

  // Auth & session
  loginDemo: (email: string, password: string) => Promise<ActionResult<{ role: UserRole }>>;
  loginWithGoogle: () => Promise<ActionResult<{ role: UserRole }>>;
  loginAsRole: (role: UserRole, emailOrUserId?: string) => Promise<ActionResult<{ role: UserRole }>>;
  registerStudent: (input: {
    name: string;
    email: string;
    rollNumber: string;
    department: string;
    password: string;
    pin: string;
  }) => Promise<ActionResult>;
  logout: () => Promise<void>;
  updateStudentProfile: (input: {
    name: string;
    department: string;
    dietaryPreferences: DietaryTag[];
    preferences: StudentPreferences;
  }) => Promise<ActionResult>;

  // Context
  setCampusContext: (patch: Partial<CampusContext>) => void;
  setSelectedSlotId: (slotId: string) => void;

  // ID Card (FR-H01..H04)
  tapInCard: (pin: string) => Promise<ActionResult>;
  freezeCard: () => Promise<ActionResult>;
  unfreezeCard: (pin: string) => Promise<ActionResult>;

  // Cart
  addToCart: (foodItemId: string, quantity?: number, notes?: string) => ActionResult;
  updateCartQty: (foodItemId: string, quantity: number) => void;
  updateCartNote: (foodItemId: string, notes: string) => void;
  removeFromCart: (foodItemId: string) => void;
  clearCart: () => void;
  reorderFromOrder: (orderId: string) => ActionResult;

  // Orders & checkout
  placeOrder: (input: {
    paymentMethod: 'wallet' | 'upi_demo' | 'cash_counter';
    pickupSlotId: string;
    idempotencyKey?: string;
    confirmDuplicate?: boolean;
  }) => Promise<ActionResult<{ order: Order }>>;
  placeWalkInOrder: (input: {
    customerName: string;
    studentId?: string | null;
    items: Array<{ foodItemId: string; quantity: number; notes?: string }>;
    paymentMethod: 'cash_counter' | 'card_counter' | 'wallet';
    pickupSlotId?: string;
  }) => Promise<ActionResult<{ order: Order }>>;
  advanceOrderStatus: (orderId: string, nextStatus: OrderStatus) => Promise<ActionResult>;
  cancelOrder: (orderId: string, reasonCode: string, note?: string) => Promise<ActionResult>;
  expireReadyOrder: (orderId: string, forceDemo: boolean) => Promise<ActionResult>;
  verifyAndCollectToken: (
    tokenInput: string,
    recordCashIfPending?: boolean,
  ) => Promise<ActionResult<{ order?: Order; state: 'collected' | 'invalid' | 'already_used' | 'not_ready' | 'inactive' }>>;

  // Wallet & payments
  topUpWallet: (amount: number) => Promise<ActionResult>;
  adjustWallet: (studentId: string, delta: number, reason: string) => Promise<ActionResult>;
  recordCounterPayment: (paymentId: string, method?: 'cash_counter' | 'card_counter') => Promise<ActionResult>;

  // Menu & pricing
  toggleItemAvailability: (itemId: string) => Promise<ActionResult>;
  saveMenuItem: (input: {
    id?: string;
    name: string;
    tamilName: string;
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
  }) => Promise<ActionResult>;
  updateMenuItemPrice: (itemId: string, newPrice: number) => Promise<ActionResult>;
  updateMenuItemStock: (itemId: string, deltaOrAbsolute: number, mode: 'add' | 'set', reason: string) => Promise<ActionResult>;
  archiveMenuItem: (itemId: string) => Promise<ActionResult>;

  // Stalls & slots
  saveStall: (stall: Omit<Stall, 'id' | 'canteenId' | 'popularityScore' | 'historicalDemandIndex'> & { id?: string }) => Promise<ActionResult>;
  toggleStallActive: (stallId: string) => Promise<ActionResult>;
  savePickupSlot: (slot: Omit<PickupSlot, 'id' | 'canteenId' | 'portionsBooked'> & { id?: string }) => Promise<ActionResult>;
  toggleSlotActive: (slotId: string) => Promise<ActionResult>;

  // Inventory & wastage
  addIngredient: (input: {
    name: string;
    unit: string;
    currentStock: number;
    minThreshold: number;
    supplier: string;
  }) => Promise<ActionResult>;
  adjustIngredientStock: (ingredientId: string, delta: number, reason: string, type: 'delivery' | 'adjustment') => Promise<ActionResult>;
  recordWastage: (foodItemId: string, portions: number, reason: string) => Promise<ActionResult>;

  // Users & permissions
  toggleUserStatus: (role: 'student' | 'staff', userId: string) => Promise<ActionResult>;
  addStaffMember: (input: { name: string; email: string; assignedStallIds: string[] }) => Promise<ActionResult>;
  assignStaffStall: (staffId: string, stallId: string) => Promise<ActionResult>;
  toggleStaffPermission: (staffId: string, code: PermissionCode) => Promise<ActionResult>;

  // Complaints, feedback, notifications, announcements
  submitComplaint: (input: {
    category: ComplaintCategory;
    description: string;
    orderId?: string;
    stallId?: string;
  }) => Promise<ActionResult>;
  updateComplaint: (
    complaintId: string,
    patch: { status: ComplaintStatus; priority: ComplaintPriority; resolution?: string; internalNote?: string; assigneeName?: string },
  ) => Promise<ActionResult>;
  submitFeedback: (input: { orderId: string; rating: 1 | 2 | 3 | 4 | 5; comment: string }) => Promise<ActionResult>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  markAllNotificationsRead: (role: UserRole) => Promise<void>;
  publishAnnouncement: (input: { title: string; message: string; audience: 'all' | 'students' | 'staff' }) => Promise<ActionResult>;

  // Settings
  updateSettings: (patch: Partial<SystemSettings>) => Promise<ActionResult>;
  resetDemoData: () => Promise<ActionResult>;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

function extractError(err: unknown, fallback = 'Operation failed.'): { message: string; code: string } {
  if (err instanceof ApiClientError) {
    return { message: err.message, code: err.code };
  }
  if (err instanceof Error) {
    return { message: err.message || fallback, code: 'CLIENT_ERROR' };
  }
  return { message: fallback, code: 'UNKNOWN_ERROR' };
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const emptyFallback = useMemo(() => createInitialSeedData(), []);
  const savedCart = useMemo(() => loadSavedCart(), []);

  const [snapshot, setSnapshot] = useState<BootstrapSnapshot>(() => ({
    canteen: emptyFallback.canteen,
    stalls: emptyFallback.stalls,
    categories: emptyFallback.categories,
    pickupSlots: emptyFallback.pickupSlots,
    menuItems: emptyFallback.menuItems,
    announcements: emptyFallback.announcements,
    feedback: emptyFallback.feedback,
    settings: emptyFallback.settings,
    campusContext: emptyFallback.campusContext,
    authenticatedUser: null,
    demoAccounts: [],
    students: [],
    staff: [],
    admin: emptyFallback.admin,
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
  }));

  const [cart, setCart] = useState<CartItem[]>(savedCart.cart);
  const [selectedSlotId, setSelectedSlotIdState] = useState<string>(savedCart.selectedSlotId);
  const [campusContextOverride, setCampusContextOverride] = useState<Partial<CampusContext>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'live' | 'reconnecting' | 'offline'>('offline');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [recentOrderIds, setRecentOrderIds] = useState<string[]>([]);
  const knownOrderIdsRef = useRef<Set<string>>(new Set());
  const loggedOutExplicitlyRef = useRef(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify({ cart, selectedSlotId }));
    } catch {
      // Ignore storage quota errors
    }
  }, [cart, selectedSlotId]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: ToastMessage['tone'] = 'info') => {
    const id = `toast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshState = useCallback(async (silent = false) => {
    if (!silent) setIsSyncing(true);
    try {
      const next = await canteenService.getBootstrap();

      // Track newly arrived orders for subtle arrival highlight without full-screen flicker
      const incomingIds = new Set(next.orders.map((o) => o.id));
      if (knownOrderIdsRef.current.size > 0) {
        const newlyAdded = next.orders
          .filter((o) => !knownOrderIdsRef.current.has(o.id))
          .map((o) => o.id);
        if (newlyAdded.length > 0) {
          setRecentOrderIds(newlyAdded);
          window.setTimeout(() => setRecentOrderIds([]), 2500);
        }
      }
      knownOrderIdsRef.current = incomingIds;

      setSnapshot(next);
      setLastSyncedAt(new Date().toISOString());
    } catch (err) {
      if (!silent) {
        const { message } = extractError(err, 'Unable to reach Namma Canteen server.');
        notify(message, 'error');
      }
    } finally {
      setIsLoading(false);
      setIsSyncing(false);
    }
  }, [notify]);

  // Initial bootstrap (syncs Firebase session if active, else fetches public catalog)
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        await auth.authStateReady();
        if (auth.currentUser && !getInMemorySessionToken()) {
          const idToken = await auth.currentUser.getIdToken();
          await fetch('/api/auth/firebase', {
            method: 'POST',
            headers: { Authorization: `Bearer ${idToken}` },
          });
        }
      } catch {
        // Non-blocking
      }
      if (active) {
        await refreshState(true);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [refreshState]);

  // Realtime SSE subscription keyed by current authenticated user id
  const activeUserId = snapshot.authenticatedUser?.id ?? 'anon';
  useEffect(() => {
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const start = async () => {
      unsub = await realtimeService.subscribe(
        () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            void refreshState(true);
          }, 200);
        },
        setConnectionStatus,
      );
    };
    void start();

    return () => {
      if (timer) clearTimeout(timer);
      unsub?.();
    };
  }, [activeUserId, refreshState]);

  const session: DemoSession = useMemo(() => {
    if (snapshot.authenticatedUser) {
      return {
        userId: snapshot.authenticatedUser.id,
        role: snapshot.authenticatedUser.role,
        isAuthenticated: true,
      };
    }
    return { userId: '', role: 'student', isAuthenticated: false };
  }, [snapshot.authenticatedUser]);

  const activeStudent = useMemo(() => {
    if (snapshot.authenticatedUser?.role === 'student') {
      return snapshot.authenticatedUser as Student;
    }
    return null;
  }, [snapshot.authenticatedUser]);

  const activeActorLabel = useMemo(() => {
    if (snapshot.authenticatedUser) return snapshot.authenticatedUser.name;
    return 'Guest';
  }, [snapshot.authenticatedUser]);

  const cartItemCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart],
  );

  const getUnreadNotificationCount = useCallback(
    (role: UserRole) =>
      snapshot.notifications.filter(
        (n) =>
          !n.isRead &&
          (n.targetRole === role || n.targetRole === 'all') &&
          (!n.userId || n.userId === session.userId),
      ).length,
    [snapshot.notifications, session.userId],
  );

  const isLunchCheckInValid = useCallback(
    (student: Student | null) => {
      if (!student || student.idCard.isFrozen || !student.idCard.lastCheckInAt) return false;
      const elapsedHours = (Date.now() - new Date(student.idCard.lastCheckInAt).getTime()) / 3_600_000;
      return elapsedHours <= snapshot.settings.lunchCheckInWindowHours;
    },
    [snapshot.settings.lunchCheckInWindowHours],
  );

  const getNextAllowedStatuses = useCallback((order: Order): OrderStatus[] => {
    switch (order.status) {
      case 'pending_payment':
        return ['received'];
      case 'received':
        return ['accepted'];
      case 'accepted': {
        const allSnacks = order.items.length > 0 && order.items.every((i) => i.isRestockEligible);
        return allSnacks ? ['preparing', 'ready'] : ['preparing'];
      }
      case 'preparing':
        return ['ready'];
      case 'ready':
        return ['collected'];
      default:
        return [];
    }
  }, []);

  const runMutation = useCallback(
    async <T,>(
      fn: () => Promise<T>,
      options: { successMessage?: string; tone?: ToastMessage['tone']; refresh?: boolean } = {},
    ): Promise<ActionResult<T>> => {
      try {
        const data = await fn();
        if (options.refresh !== false) {
          await refreshState(true);
        }
        if (options.successMessage) {
          notify(options.successMessage, options.tone ?? 'success');
        }
        return { ok: true, message: options.successMessage ?? 'Done.', data };
      } catch (err) {
        const { message, code } = extractError(err);
        notify(message, 'error');
        return { ok: false, message, code };
      }
    },
    [notify, refreshState],
  );

  // Auth actions
  const loginDemo = useCallback(
    async (email: string, password: string): Promise<ActionResult<{ role: UserRole }>> => {
      loggedOutExplicitlyRef.current = false;
      const res = await runMutation(() => authService.loginWithPassword(email, password), {
        refresh: true,
      });
      if (res.ok && res.data) {
        notify(`Signed in as ${res.data.name}.`, 'success');
        return { ok: true, message: `Signed in as ${res.data.name}.`, data: { role: res.data.role } };
      }
      return { ok: false, message: res.message, code: res.code };
    },
    [notify, runMutation],
  );

  const loginWithGoogle = useCallback(async (): Promise<ActionResult<{ role: UserRole }>> => {
    loggedOutExplicitlyRef.current = false;
    const res = await runMutation(() => authService.loginWithGoogle(), { refresh: true });
    if (res.ok && res.data) {
      notify(`Signed in with Google as ${res.data.name}.`, 'success');
      return { ok: true, message: `Signed in as ${res.data.name}.`, data: { role: res.data.role } };
    }
    return { ok: false, message: res.message, code: res.code };
  }, [notify, runMutation]);

  const loginAsRole = useCallback(
    async (role: UserRole, emailOrUserId?: string): Promise<ActionResult<{ role: UserRole }>> => {
      // Avoid overriding an active authenticated session of the same role unless a specific persona was requested
      if (snapshot.authenticatedUser?.role === role && !emailOrUserId) {
        return { ok: true, message: 'Already signed in.', data: { role } };
      }
      loggedOutExplicitlyRef.current = false;

      let target = emailOrUserId || role;
      if (emailOrUserId) {
        const matched = snapshot.demoAccounts?.find((d) => d.id === emailOrUserId || d.email === emailOrUserId);
        if (matched) target = matched.email;
      }

      const res = await runMutation(() => authService.loginWithDemoAccount(target), { refresh: true });
      if (res.ok && res.data) {
        return { ok: true, message: `Switched to ${res.data.name}.`, data: { role: res.data.role } };
      }
      return { ok: false, message: res.message, code: res.code };
    },
    [runMutation, snapshot.authenticatedUser?.role, snapshot.demoAccounts],
  );

  const registerStudent: AppStateContextValue['registerStudent'] = useCallback(
    async (input) => {
      loggedOutExplicitlyRef.current = false;
      const res = await runMutation(() => authService.registerStudent(input), { refresh: true });
      if (res.ok && res.data) {
        notify(`Account created with campus card ${res.data.cardUid}.`, 'success');
        return { ok: true, message: `Registered with card ${res.data.cardUid}.` };
      }
      return { ok: false, message: res.message, code: res.code };
    },
    [notify, runMutation],
  );

  const logout = useCallback(async () => {
    loggedOutExplicitlyRef.current = true;
    await authService.logout();
    setInMemorySessionToken(null);
    setCart([]);
    await refreshState(true);
    notify('Signed out.', 'info');
  }, [notify, refreshState]);

  const updateStudentProfile: AppStateContextValue['updateStudentProfile'] = useCallback(
    (input) => runMutation(() => authService.updateProfile(input), { successMessage: 'Profile preferences saved.' }),
    [runMutation],
  );

  const setCampusContext = useCallback((patch: Partial<CampusContext>) => {
    setCampusContextOverride((prev) => ({ ...prev, ...patch }));
  }, []);

  const setSelectedSlotId = useCallback((slotId: string) => {
    setSelectedSlotIdState(slotId);
  }, []);

  const tapInCard = useCallback(
    (pin: string) =>
      runMutation(() => cardService.tapIn(pin), {
        successMessage: 'Canteen tap-in recorded (valid for 3 hours).',
      }),
    [runMutation],
  );

  const freezeCard = useCallback(
    () =>
      runMutation(() => cardService.freeze(), {
        successMessage: 'ID card frozen. Tap-in and wallet payments are now blocked.',
        tone: 'warning',
      }),
    [runMutation],
  );

  const unfreezeCard = useCallback(
    (pin: string) =>
      runMutation(() => cardService.unfreeze(pin), {
        successMessage: 'ID card unfrozen.',
      }),
    [runMutation],
  );

  // Cart (local client state validated against live DB items)
  const addToCart = useCallback(
    (foodItemId: string, quantity = 1, notes = ''): ActionResult => {
      const item = snapshot.menuItems.find((m) => m.id === foodItemId && !m.isArchived);
      if (!item || !item.manualAvailable || item.stockCount <= 0) {
        notify('This item is currently unavailable.', 'error');
        return { ok: false, message: 'Item unavailable.' };
      }
      const existing = cart.find((c) => c.foodItemId === foodItemId);
      const nextQty = (existing?.quantity ?? 0) + quantity;
      if (nextQty > item.stockCount) {
        notify(`Only ${item.stockCount} portion(s) of ${item.name} left.`, 'warning');
        return { ok: false, message: `Only ${item.stockCount} left in stock.` };
      }
      setCart((prev) => {
        const has = prev.some((c) => c.foodItemId === foodItemId);
        return has
          ? prev.map((c) =>
              c.foodItemId === foodItemId
                ? { ...c, quantity: c.quantity + quantity, notes: notes.trim() || c.notes }
                : c,
            )
          : [...prev, { foodItemId, quantity, notes: notes.trim() }];
      });
      notify(`Added ${item.name} to cart.`, 'success');
      return { ok: true, message: 'Added to cart.' };
    },
    [cart, notify, snapshot.menuItems],
  );

  const updateCartQty = useCallback((foodItemId: string, quantity: number) => {
    setCart((prev) =>
      quantity <= 0
        ? prev.filter((c) => c.foodItemId !== foodItemId)
        : prev.map((c) => (c.foodItemId === foodItemId ? { ...c, quantity } : c)),
    );
  }, []);

  const updateCartNote = useCallback((foodItemId: string, notes: string) => {
    setCart((prev) => prev.map((c) => (c.foodItemId === foodItemId ? { ...c, notes } : c)));
  }, []);

  const removeFromCart = useCallback((foodItemId: string) => {
    setCart((prev) => prev.filter((c) => c.foodItemId !== foodItemId));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
  }, []);

  const reorderFromOrder = useCallback(
    (orderId: string): ActionResult => {
      const order = snapshot.orders.find((o) => o.id === orderId);
      if (!order) return { ok: false, message: 'Order not found.' };
      const nextCart: CartItem[] = [];
      const skipped: string[] = [];
      for (const item of order.items) {
        const menu = snapshot.menuItems.find((m) => m.id === item.foodItemId && !m.isArchived);
        if (menu && menu.manualAvailable && menu.stockCount >= item.quantity) {
          nextCart.push({ foodItemId: menu.id, quantity: item.quantity, notes: item.notes ?? '' });
        } else {
          skipped.push(item.nameSnapshot);
        }
      }
      if (nextCart.length === 0) {
        notify('None of the items from this order are currently available.', 'warning');
        return { ok: false, message: 'No available items to reorder.' };
      }
      setCart(nextCart);
      const msg =
        skipped.length > 0
          ? `Added available items to cart. Skipped: ${skipped.join(', ')}.`
          : `Added ${nextCart.length} item(s) to cart.`;
      notify(msg, 'success');
      return { ok: true, message: msg };
    },
    [notify, snapshot.menuItems, snapshot.orders],
  );

  // Order & checkout
  const placeOrder: AppStateContextValue['placeOrder'] = useCallback(
    async ({ paymentMethod, pickupSlotId, idempotencyKey, confirmDuplicate }) => {
      if (cart.length === 0) {
        return { ok: false, message: 'Your cart is empty.' };
      }
      const key = idempotencyKey || createIdempotencyKey('ord');
      const res = await runMutation(
        () =>
          orderService.placeOrder({
            items: cart,
            paymentMethod,
            pickupSlotId,
            idempotencyKey: key,
            confirmDuplicate,
          }),
        { refresh: true },
      );
      if (res.ok && res.data) {
        setCart([]);
        notify(`Order ${res.data.order.token} placed.`, 'success');
        return {
          ok: true,
          message: `Token ${res.data.order.token} issued.`,
          data: { order: res.data.order },
        };
      }
      return { ok: false, message: res.message, code: res.code };
    },
    [cart, notify, runMutation],
  );

  const placeWalkInOrder: AppStateContextValue['placeWalkInOrder'] = useCallback(
    async (input) => {
      const res = await runMutation(() => staffService.placeWalkIn(input), { refresh: true });
      if (res.ok && res.data) {
        notify(`Walk-in token ${res.data.order.token} created.`, 'success');
        return {
          ok: true,
          message: `Walk-in token ${res.data.order.token} created.`,
          data: { order: res.data.order },
        };
      }
      return { ok: false, message: res.message, code: res.code };
    },
    [notify, runMutation],
  );

  const advanceOrderStatus = useCallback(
    async (orderId: string, nextStatus: OrderStatus) => {
      const res = await runMutation(() => staffService.advanceStatus(orderId, nextStatus), { refresh: true });
      if (res.ok && res.data) {
        notify(`${res.data.order.token} moved to ${nextStatus.replace('_', ' ')}.`, 'success');
      }
      return { ok: res.ok, message: res.message, code: res.code };
    },
    [notify, runMutation],
  );

  const cancelOrder = useCallback(
    (orderId: string, reasonCode: string, note?: string) =>
      runMutation(() => orderService.cancelOrder(orderId, reasonCode, note), {
        successMessage: 'Order cancelled and inventory/wallet reconciled.',
        tone: 'warning',
      }),
    [runMutation],
  );

  const expireReadyOrder = useCallback(
    (orderId: string, forceDemo: boolean) =>
      runMutation(() => staffService.expireOrder(orderId, forceDemo), {
        successMessage: 'Ready order expired and missed-pickup policy applied.',
        tone: 'warning',
      }),
    [runMutation],
  );

  const verifyAndCollectToken: AppStateContextValue['verifyAndCollectToken'] = useCallback(
    async (tokenInput, recordCashIfPending = false) => {
      try {
        const result = await staffService.verifyToken(tokenInput, recordCashIfPending);
        if (result.ok) {
          await refreshState(true);
          notify(result.message, 'success');
        }
        return {
          ok: result.ok,
          message: result.message,
          data: { order: result.order, state: result.state },
        };
      } catch (err) {
        const { message, code } = extractError(err);
        notify(message, 'error');
        return { ok: false, message, code, data: { state: 'invalid' } };
      }
    },
    [notify, refreshState],
  );

  // Wallet & payments
  const topUpWallet = useCallback(
    (amount: number) =>
      runMutation(() => walletService.topUp(amount, createIdempotencyKey('topup')), {
        successMessage: `Added ₹${amount.toFixed(2)} to wallet.`,
      }),
    [runMutation],
  );

  const adjustWallet = useCallback(
    (studentId: string, delta: number, reason: string) =>
      runMutation(() => walletService.adjust(studentId, delta, reason), {
        successMessage: 'Student wallet adjusted.',
      }),
    [runMutation],
  );

  const recordCounterPayment = useCallback(
    (paymentId: string, method: 'cash_counter' | 'card_counter' = 'cash_counter') =>
      runMutation(() => staffService.recordCounterPayment(paymentId, method), {
        successMessage: 'Counter payment recorded.',
      }),
    [runMutation],
  );

  // Menu & pricing
  const toggleItemAvailability = useCallback(
    (itemId: string) =>
      runMutation(() => menuService.toggleAvailability(itemId), {
        successMessage: 'Menu availability updated.',
      }),
    [runMutation],
  );

  const saveMenuItem: AppStateContextValue['saveMenuItem'] = useCallback(
    (input) =>
      runMutation(() => menuService.saveItem(input), {
        successMessage: input.id ? 'Menu item details saved.' : 'New menu item added.',
      }),
    [runMutation],
  );

  const updateMenuItemPrice = useCallback(
    (itemId: string, newPrice: number) =>
      runMutation(() => menuService.updatePrice(itemId, newPrice), {
        successMessage: 'Menu price updated and logged.',
      }),
    [runMutation],
  );

  const updateMenuItemStock = useCallback(
    (itemId: string, deltaOrAbsolute: number, mode: 'add' | 'set', reason: string) =>
      runMutation(() => menuService.updateStock(itemId, deltaOrAbsolute, mode, reason), {
        successMessage: 'Item stock updated.',
      }),
    [runMutation],
  );

  const archiveMenuItem = useCallback(
    (itemId: string) =>
      runMutation(() => menuService.archiveItem(itemId), {
        successMessage: 'Menu item archived.',
        tone: 'info',
      }),
    [runMutation],
  );

  // Stalls & slots
  const saveStall: AppStateContextValue['saveStall'] = useCallback(
    (stall) =>
      runMutation(() => adminService.saveStall(stall), {
        successMessage: stall.id ? 'Stall updated.' : 'Stall created.',
      }),
    [runMutation],
  );

  const toggleStallActive = useCallback(
    (stallId: string) => runMutation(() => adminService.toggleStall(stallId)),
    [runMutation],
  );

  const savePickupSlot: AppStateContextValue['savePickupSlot'] = useCallback(
    (slot) =>
      runMutation(() => adminService.savePickupSlot(slot), {
        successMessage: slot.id ? 'Pickup slot updated.' : 'Pickup slot created.',
      }),
    [runMutation],
  );

  const toggleSlotActive = useCallback(
    (slotId: string) => runMutation(() => adminService.toggleSlot(slotId)),
    [runMutation],
  );

  // Inventory & wastage
  const addIngredient: AppStateContextValue['addIngredient'] = useCallback(
    (input) =>
      runMutation(() => inventoryService.addIngredient(input), {
        successMessage: 'Ingredient added.',
      }),
    [runMutation],
  );

  const adjustIngredientStock = useCallback(
    (ingredientId: string, delta: number, reason: string, type: 'delivery' | 'adjustment') =>
      runMutation(() => inventoryService.adjustIngredient(ingredientId, delta, reason, type), {
        successMessage: 'Ingredient stock updated.',
      }),
    [runMutation],
  );

  const recordWastage = useCallback(
    (foodItemId: string, portions: number, reason: string) =>
      runMutation(() => inventoryService.recordWastage(foodItemId, portions, reason), {
        successMessage: 'Wastage recorded.',
        tone: 'warning',
      }),
    [runMutation],
  );

  // Users & permissions
  const toggleUserStatus = useCallback(
    (_role: 'student' | 'staff', userId: string) =>
      runMutation(() => adminService.toggleUserStatus(userId), {
        successMessage: 'Account status updated.',
        tone: 'info',
      }),
    [runMutation],
  );

  const addStaffMember: AppStateContextValue['addStaffMember'] = useCallback(
    (input) =>
      runMutation(() => adminService.addStaff(input), {
        successMessage: 'Staff member invited.',
      }),
    [runMutation],
  );

  const assignStaffStall = useCallback(
    (staffId: string, stallId: string) => runMutation(() => adminService.assignStaffStall(staffId, stallId)),
    [runMutation],
  );

  const toggleStaffPermission = useCallback(
    (staffId: string, code: PermissionCode) =>
      runMutation(() => adminService.togglePermission(staffId, code), {
        successMessage: 'Staff permission updated.',
      }),
    [runMutation],
  );

  // Complaints, feedback, notifications, announcements
  const submitComplaint: AppStateContextValue['submitComplaint'] = useCallback(
    (input) =>
      runMutation(() => supportService.submitComplaint(input), {
        successMessage: 'Complaint submitted to support queue.',
      }),
    [runMutation],
  );

  const updateComplaint: AppStateContextValue['updateComplaint'] = useCallback(
    (complaintId, patch) =>
      runMutation(() => supportService.updateComplaint(complaintId, patch), {
        successMessage: 'Complaint ticket updated.',
      }),
    [runMutation],
  );

  const submitFeedback: AppStateContextValue['submitFeedback'] = useCallback(
    (input) =>
      runMutation(() => supportService.submitFeedback(input), {
        successMessage: 'Thank you for rating your order.',
      }),
    [runMutation],
  );

  const markNotificationRead = useCallback(
    async (notificationId: string) => {
      await runMutation(() => supportService.markNotificationRead(notificationId), { refresh: true });
    },
    [runMutation],
  );

  const markAllNotificationsRead = useCallback(
    async (role: UserRole) => {
      await runMutation(() => supportService.markAllNotificationsRead(role), { refresh: true });
    },
    [runMutation],
  );

  const publishAnnouncement: AppStateContextValue['publishAnnouncement'] = useCallback(
    (input) =>
      runMutation(() => adminService.publishAnnouncement(input), {
        successMessage: 'Announcement published.',
      }),
    [runMutation],
  );

  const updateSettings = useCallback(
    (patch: Partial<SystemSettings>) =>
      runMutation(() => adminService.updateSettings(patch), {
        successMessage: 'System settings saved.',
      }),
    [runMutation],
  );

  const resetDemoData = useCallback(
    () =>
      runMutation(() => adminService.resetDemoData(), {
        successMessage: 'Demo database reset to initial state.',
        tone: 'info',
      }),
    [runMutation],
  );

  const mergedCampusContext = useMemo(
    () => ({ ...snapshot.campusContext, ...campusContextOverride }),
    [campusContextOverride, snapshot.campusContext],
  );

  const value: AppStateContextValue = {
    canteen: snapshot.canteen,
    stalls: snapshot.stalls,
    categories: snapshot.categories,
    pickupSlots: snapshot.pickupSlots,
    menuItems: snapshot.menuItems,
    students: snapshot.students,
    staff: snapshot.staff,
    admin: snapshot.admin ?? emptyFallback.admin,
    wallets: snapshot.wallets,
    walletTransactions: snapshot.walletTransactions,
    orders: snapshot.orders,
    payments: snapshot.payments,
    ingredients: snapshot.ingredients,
    stockMovements: snapshot.stockMovements,
    wastageRecords: snapshot.wastageRecords,
    notifications: snapshot.notifications,
    announcements: snapshot.announcements,
    complaints: snapshot.complaints,
    feedback: snapshot.feedback,
    priceHistory: snapshot.priceHistory,
    auditLogs: snapshot.auditLogs,
    settings: snapshot.settings,
    campusContext: mergedCampusContext,
    demoAccounts: snapshot.demoAccounts ?? [],
    session,
    cart,
    selectedSlotId,
    isLoading,
    isSyncing,
    connectionStatus,
    lastSyncedAt,
    recentOrderIds,

    toasts,
    dismissToast,
    notify,
    refreshState,

    activeStudent,
    activeActorLabel,
    cartItemCount,
    getUnreadNotificationCount,
    isLunchCheckInValid,
    getNextAllowedStatuses,

    loginDemo,
    loginWithGoogle,
    loginAsRole,
    registerStudent,
    logout,
    updateStudentProfile,

    setCampusContext,
    setSelectedSlotId,

    tapInCard,
    freezeCard,
    unfreezeCard,

    addToCart,
    updateCartQty,
    updateCartNote,
    removeFromCart,
    clearCart,
    reorderFromOrder,

    placeOrder,
    placeWalkInOrder,
    advanceOrderStatus,
    cancelOrder,
    expireReadyOrder,
    verifyAndCollectToken,

    topUpWallet,
    adjustWallet,
    recordCounterPayment,

    toggleItemAvailability,
    saveMenuItem,
    updateMenuItemPrice,
    updateMenuItemStock,
    archiveMenuItem,

    saveStall,
    toggleStallActive,
    savePickupSlot,
    toggleSlotActive,

    addIngredient,
    adjustIngredientStock,
    recordWastage,

    toggleUserStatus,
    addStaffMember,
    assignStaffStall,
    toggleStaffPermission,

    submitComplaint,
    updateComplaint,
    submitFeedback,
    markNotificationRead,
    markAllNotificationsRead,
    publishAnnouncement,

    updateSettings,
    resetDemoData,
  };

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState must be used inside AppStateProvider.');
  return ctx;
}

export { isActiveOrderStatus };
