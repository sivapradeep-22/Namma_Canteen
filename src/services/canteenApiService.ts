import type {
  Administrator,
  Allergen,
  Announcement,
  AuditLogEntry,
  CampusContext,
  Canteen,
  Category,
  Complaint,
  ComplaintCategory,
  ComplaintPriority,
  ComplaintStatus,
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
  SystemSettings,
  UserRole,
  Wallet,
  WalletTransaction,
  WastageRecord,
} from '../types';
import { apiRequest, resolveAuthBearerToken } from './client';

export interface DemoAccountSummary {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  rollNumber: string | null;
  status: string;
}

export interface BootstrapSnapshot {
  canteen: Canteen;
  stalls: Stall[];
  categories: Category[];
  pickupSlots: PickupSlot[];
  menuItems: FoodItem[];
  announcements: Announcement[];
  feedback: Feedback[];
  settings: SystemSettings;
  campusContext: CampusContext;
  authenticatedUser: Student | StaffMember | Administrator | null;
  demoAccounts?: DemoAccountSummary[];
  students: Student[];
  staff: StaffMember[];
  admin: Administrator | null;
  wallets: Record<string, Wallet>;
  walletTransactions: WalletTransaction[];
  orders: Order[];
  payments: Payment[];
  ingredients: InventoryItem[];
  stockMovements: StockMovement[];
  wastageRecords: WastageRecord[];
  notifications: Notification[];
  complaints: Complaint[];
  priceHistory: PriceHistoryEntry[];
  auditLogs: AuditLogEntry[];
}

export const canteenService = {
  getBootstrap(): Promise<BootstrapSnapshot> {
    return apiRequest<BootstrapSnapshot>('/api/bootstrap');
  },
};

export const cardService = {
  tapIn(pin: string): Promise<{ ok: true; lastCheckInAt: string; cardUid: string }> {
    return apiRequest('/api/cards/tap-in', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
  },
  freeze(): Promise<{ cardUid: string; isFrozen: boolean }> {
    return apiRequest('/api/cards/freeze', { method: 'POST' });
  },
  unfreeze(pin: string): Promise<{ cardUid: string; isFrozen: boolean }> {
    return apiRequest('/api/cards/unfreeze', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
  },
};

export const walletService = {
  topUp(amount: number, idempotencyKey?: string): Promise<{ balanceAfter: number; deduplicated: boolean }> {
    return apiRequest('/api/wallet/top-up', {
      method: 'POST',
      body: JSON.stringify({ amount, idempotencyKey }),
    });
  },
  adjust(studentId: string, delta: number, reason: string): Promise<{ studentId: string; balance: number }> {
    return apiRequest(`/api/admin/wallets/${encodeURIComponent(studentId)}/adjust`, {
      method: 'POST',
      body: JSON.stringify({ delta, reason }),
    });
  },
};

export const orderService = {
  placeOrder(input: {
    items: Array<{ foodItemId: string; quantity: number; notes?: string }>;
    paymentMethod: 'wallet' | 'upi_demo' | 'cash_counter';
    pickupSlotId?: string;
    idempotencyKey?: string;
    confirmDuplicate?: boolean;
  }): Promise<{ order: Order; deduplicated: boolean }> {
    return apiRequest('/api/orders', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  cancelOrder(orderId: string, reasonCode: string, note?: string): Promise<{ order: Order }> {
    return apiRequest(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reasonCode, note }),
    });
  },
};

export const staffService = {
  placeWalkIn(input: {
    customerName: string;
    studentId?: string | null;
    items: Array<{ foodItemId: string; quantity: number; notes?: string }>;
    paymentMethod: 'cash_counter' | 'card_counter' | 'wallet';
    pickupSlotId?: string;
  }): Promise<{ order: Order }> {
    return apiRequest('/api/staff/orders/walk-in', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  advanceStatus(orderId: string, nextStatus: OrderStatus): Promise<{ order: Order }> {
    return apiRequest(`/api/staff/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ nextStatus }),
    });
  },
  expireOrder(orderId: string, forceDemo: boolean): Promise<{ order: Order }> {
    return apiRequest(`/api/staff/orders/${encodeURIComponent(orderId)}/expire`, {
      method: 'POST',
      body: JSON.stringify({ forceDemo }),
    });
  },
  verifyToken(
    tokenInput: string,
    recordCashIfPending = false,
  ): Promise<{
    ok: boolean;
    message: string;
    state: 'collected' | 'invalid' | 'already_used' | 'not_ready' | 'inactive';
    order?: Order;
  }> {
    return apiRequest('/api/staff/tokens/verify', {
      method: 'POST',
      body: JSON.stringify({ tokenInput, recordCashIfPending }),
    });
  },
  recordCounterPayment(paymentId: string, method: 'cash_counter' | 'card_counter' = 'cash_counter') {
    return apiRequest(`/api/staff/payments/${encodeURIComponent(paymentId)}/record`, {
      method: 'POST',
      body: JSON.stringify({ method }),
    });
  },
};

export const menuService = {
  toggleAvailability(itemId: string): Promise<{ manualAvailable: boolean }> {
    return apiRequest(`/api/menu-items/${encodeURIComponent(itemId)}/availability`, {
      method: 'PATCH',
    });
  },
  saveItem(input: {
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
  }): Promise<{ id: string }> {
    if (input.id) {
      return apiRequest(`/api/menu-items/${encodeURIComponent(input.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    }
    return apiRequest('/api/menu-items', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  updatePrice(itemId: string, newPrice: number) {
    return apiRequest(`/api/menu-items/${encodeURIComponent(itemId)}/price`, {
      method: 'PATCH',
      body: JSON.stringify({ newPrice }),
    });
  },
  updateStock(itemId: string, deltaOrAbsolute: number, mode: 'add' | 'set', reason: string) {
    return apiRequest(`/api/menu-items/${encodeURIComponent(itemId)}/stock`, {
      method: 'PATCH',
      body: JSON.stringify({ deltaOrAbsolute, mode, reason }),
    });
  },
  archiveItem(itemId: string) {
    return apiRequest(`/api/menu-items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
  },
};

export const inventoryService = {
  addIngredient(input: {
    name: string;
    unit: string;
    currentStock: number;
    minThreshold: number;
    supplier: string;
  }) {
    return apiRequest('/api/inventory/ingredients', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  adjustIngredient(
    ingredientId: string,
    delta: number,
    reason: string,
    type: 'delivery' | 'adjustment',
  ) {
    return apiRequest(`/api/inventory/ingredients/${encodeURIComponent(ingredientId)}/adjust`, {
      method: 'POST',
      body: JSON.stringify({ delta, reason, type }),
    });
  },
  recordWastage(foodItemId: string, portions: number, reason: string) {
    return apiRequest('/api/inventory/wastage', {
      method: 'POST',
      body: JSON.stringify({ foodItemId, portions, reason }),
    });
  },
};

export const adminService = {
  saveStall(
    stall: Omit<Stall, 'id' | 'canteenId' | 'popularityScore' | 'historicalDemandIndex'> & {
      id?: string;
    },
  ) {
    return apiRequest('/api/admin/stalls', {
      method: 'POST',
      body: JSON.stringify(stall),
    });
  },
  toggleStall(stallId: string) {
    return apiRequest(`/api/admin/stalls/${encodeURIComponent(stallId)}/toggle`, {
      method: 'PATCH',
    });
  },
  savePickupSlot(slot: Omit<PickupSlot, 'id' | 'canteenId' | 'portionsBooked'> & { id?: string }) {
    return apiRequest('/api/admin/pickup-slots', {
      method: 'POST',
      body: JSON.stringify(slot),
    });
  },
  toggleSlot(slotId: string) {
    return apiRequest(`/api/admin/pickup-slots/${encodeURIComponent(slotId)}/toggle`, {
      method: 'PATCH',
    });
  },
  toggleUserStatus(userId: string) {
    return apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/toggle-status`, {
      method: 'PATCH',
    });
  },
  addStaff(input: { name: string; email: string; assignedStallIds: string[] }) {
    return apiRequest('/api/admin/staff', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  assignStaffStall(staffId: string, stallId: string) {
    return apiRequest(`/api/admin/staff/${encodeURIComponent(staffId)}/assign-stall`, {
      method: 'PATCH',
      body: JSON.stringify({ stallId }),
    });
  },
  togglePermission(staffId: string, code: PermissionCode) {
    return apiRequest(`/api/admin/staff/${encodeURIComponent(staffId)}/permissions`, {
      method: 'PATCH',
      body: JSON.stringify({ code }),
    });
  },
  updateSettings(patch: Partial<SystemSettings>) {
    return apiRequest('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  resetDemoData() {
    return apiRequest('/api/admin/reset-demo', {
      method: 'POST',
    });
  },
  publishAnnouncement(input: { title: string; message: string; audience: 'all' | 'students' | 'staff' }) {
    return apiRequest('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
};

export const supportService = {
  submitComplaint(input: {
    category: ComplaintCategory;
    description: string;
    orderId?: string;
    stallId?: string;
  }) {
    return apiRequest('/api/complaints', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  updateComplaint(
    complaintId: string,
    patch: {
      status: ComplaintStatus;
      priority: ComplaintPriority;
      resolution?: string;
      internalNote?: string;
      assigneeName?: string;
    },
  ) {
    return apiRequest(`/api/admin/complaints/${encodeURIComponent(complaintId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  submitFeedback(input: { orderId: string; rating: 1 | 2 | 3 | 4 | 5; comment: string }) {
    return apiRequest('/api/feedback', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  markNotificationRead(notificationId: string) {
    return apiRequest(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: 'PATCH',
    });
  },
  markAllNotificationsRead(role: UserRole) {
    return apiRequest('/api/notifications/read-all', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
  },
};

export const realtimeService = {
  async subscribe(
    onUpdate: () => void,
    onStatusChange: (status: 'live' | 'reconnecting' | 'offline') => void,
  ): Promise<() => void> {
    let closed = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      if (closed) return;
      onStatusChange('reconnecting');
      const token = await resolveAuthBearerToken();
      if (closed) return;
      const url = token
        ? `/api/realtime/stream?token=${encodeURIComponent(token)}`
        : '/api/realtime/stream';
      source = new EventSource(url);

      source.addEventListener('connected', () => {
        onStatusChange('live');
      });
      source.addEventListener('update', () => {
        onUpdate();
      });
      source.onerror = () => {
        source?.close();
        source = null;
        if (closed) return;
        onStatusChange('reconnecting');
        reconnectTimer = setTimeout(() => {
          void connect();
        }, 3500);
      };
    };

    await connect();

    return () => {
      closed = true;
      onStatusChange('offline');
      if (reconnectTimer) clearTimeout(reconnectTimer);
      source?.close();
    };
  },
};
