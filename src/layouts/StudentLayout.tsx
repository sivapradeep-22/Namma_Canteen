import {
  ArrowRight,
  Bell,
  Home,
  LogOut,
  Minus,
  Plus,
  ReceiptText,
  ShoppingBag,
  Trash2,
  User,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BrandMark,
  Button,
  FoodImage,
  PageTransition,
  SkipLink,
  SlideOverDrawer,
  WorkspaceSkeleton,
} from '../components';
import { STUDENT_ROUTES } from '../navigation';
import { useAppState } from '../state';
import { cn, formatCurrency } from '../utils';

const PRIMARY_LINKS = STUDENT_ROUTES.filter((route) => route.showInPrimaryNav);

const MOBILE_NAV_ITEMS = [
  { to: '/student', label: 'Home', icon: Home, end: true },
  { to: '/student/menu', label: 'Menu', icon: UtensilsCrossed, end: false },
  { to: '/student/cart', label: 'Cart', icon: ShoppingBag, end: false },
  { to: '/student/orders', label: 'Orders', icon: ReceiptText, end: false },
  { to: '/student/profile', label: 'Profile', icon: User, end: false },
] as const;

export function StudentLayout() {
  const {
    activeStudent,
    cart,
    cartItemCount,
    clearCart,
    connectionStatus,
    getUnreadNotificationCount,
    isLoading,
    loginAsRole,
    logout,
    menuItems,
    removeFromCart,
    session,
    settings,
    updateCartQty,
    wallets,
  } = useAppState();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const autoLoginAttemptedRef = useRef(false);

  const balance = activeStudent ? (wallets[activeStudent.id]?.balance ?? 0) : 0;
  const unread = getUnreadNotificationCount('student');

  useEffect(() => {
    if (isLoading) return;
    if (session.isAuthenticated && session.role === 'student') return;
    if (!settings.demoMode) {
      navigate('/login', { replace: true });
      return;
    }
    if (!autoLoginAttemptedRef.current && (!session.isAuthenticated || session.role !== 'student')) {
      autoLoginAttemptedRef.current = true;
      void loginAsRole('student');
    }
  }, [isLoading, loginAsRole, navigate, session.isAuthenticated, session.role, settings.demoMode]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const cartLines = useMemo(
    () =>
      cart
        .map((line) => ({
          line,
          item: menuItems.find((m) => m.id === line.foodItemId),
        }))
        .filter((entry) => Boolean(entry.item)),
    [cart, menuItems],
  );

  const cartSubtotal = useMemo(
    () => cartLines.reduce((sum, entry) => sum + (entry.item?.price ?? 0) * entry.line.quantity, 0),
    [cartLines],
  );

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <SkipLink />

      <header className="relative z-30 border-b border-line bg-surface md:sticky md:top-0">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
          <BrandMark to="/student" />

          <nav aria-label="Student primary navigation" className="hidden items-center gap-6 md:flex">
            {PRIMARY_LINKS.map((route) => (
              <NavLink
                key={route.id}
                to={route.path}
                end={route.path === '/student'}
                className={({ isActive }) =>
                  cn(
                    'relative py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0',
                    isActive
                      ? 'text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-brand'
                      : 'text-ink-secondary hover:text-ink',
                  )
                }
              >
                {route.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-surface-subtle whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShoppingBag className="h-4 w-4 text-brand" aria-hidden="true" />
              <span className="tabular-nums">Cart ({cartItemCount})</span>
            </button>
            <Link
              to="/student/menu"
              className="inline-flex min-h-10 items-center justify-center rounded-lg bg-action px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-action-hover whitespace-nowrap shrink-0"
            >
              Pre-Order Food
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-5 pb-24 sm:px-6 lg:px-8 md:pb-12">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line pb-3 text-xs text-ink-secondary">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <Link to="/student/cart" className="inline-flex items-center gap-1.5 font-medium text-ink hover:text-action whitespace-nowrap">
              <ShoppingBag className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              <span className="tabular-nums">Cart ({cartItemCount})</span>
            </Link>
            <Link to="/student/wallet" className="inline-flex items-center gap-1.5 hover:text-ink whitespace-nowrap">
              <Wallet className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              <span className="tabular-nums">Wallet · {formatCurrency(balance)}</span>
            </Link>
            <Link to="/student/notifications" className="inline-flex items-center gap-1.5 hover:text-ink whitespace-nowrap">
              <Bell className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              <span className={cn('tabular-nums', unread > 0 && 'font-medium text-brand')}>
                Notifications{unread > 0 ? ` (${unread})` : ''}
              </span>
            </Link>
            <Link to="/student/support" className="hover:text-ink whitespace-nowrap">
              Complaints &amp; Feedback
            </Link>
          </div>
          <div className="flex items-center gap-x-4 text-ink-muted">
            <span className="font-mono text-[11px] uppercase tracking-wide text-ink-secondary">
              {connectionStatus === 'live' ? 'Live sync' : connectionStatus === 'reconnecting' ? 'Syncing' : 'Offline'}
            </span>
            <span className="hidden sm:inline font-medium text-ink">{activeStudent?.name ?? 'Student'}</span>
            <Link to="/" className="hover:text-ink whitespace-nowrap">
              Switch role
            </Link>
            <button
              type="button"
              onClick={() => {
                void logout().then(() => navigate('/login'));
              }}
              className="inline-flex items-center gap-1 hover:text-danger whitespace-nowrap cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>

        {isLoading && !activeStudent ? (
          <WorkspaceSkeleton />
        ) : (
          <PageTransition key={pathname}>
            <Outlet />
          </PageTransition>
        )}
      </main>

      <footer className="hidden border-t border-line bg-surface md:block">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 py-4 text-xs text-ink-muted lg:px-8">
          <div className="flex flex-wrap items-center gap-5">
            <Link to="/student/queue-forecast" className="hover:text-ink whitespace-nowrap">
              Queue Forecast
            </Link>
            <Link to="/student/wallet" className="hover:text-ink whitespace-nowrap">
              Wallet &amp; ID Card
            </Link>
            <Link to="/student/support" className="hover:text-ink whitespace-nowrap">
              Support
            </Link>
            <Link to="/login" className="hover:text-ink whitespace-nowrap">
              Account Sign In
            </Link>
            <Link to="/" className="hover:text-ink whitespace-nowrap">
              Workspace switcher
            </Link>
          </div>
          <p>Namma Canteen · Track B Cloud SQL &amp; Realtime Queue Platform</p>
        </div>
      </footer>

      <nav
        aria-label="Student mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid h-14 grid-cols-5 border-t border-line bg-surface md:hidden"
      >
        {MOBILE_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
                isActive ? 'text-brand' : 'text-ink-muted hover:text-ink',
              )
            }
          >
            <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
            <span className="truncate tabular-nums">
              {label === 'Cart' && cartItemCount > 0 ? `Cart (${cartItemCount})` : label}
            </span>
          </NavLink>
        ))}
      </nav>

      <SlideOverDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Your Tray"
        subtitle={cartItemCount > 0 ? `${cartItemCount} item(s) ready for checkout` : 'Your tray is currently empty'}
      >
        {cartLines.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <ShoppingBag className="h-10 w-10 text-ink-muted" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-ink">No dishes in your cart yet</p>
            <p className="mt-1 text-xs text-ink-secondary">
              Browse the live canteen menu to reserve portions for your pickup slot.
            </p>
            <Button
              variant="primary"
              className="mt-5"
              onClick={() => {
                setDrawerOpen(false);
                navigate('/student/menu');
              }}
            >
              Browse Menu
            </Button>
          </div>
        ) : (
          <div className="flex h-full flex-col justify-between gap-6">
            <ul className="divide-y divide-line">
              {cartLines.map(({ line, item }) => {
                if (!item) return null;
                return (
                  <li key={item.id} className="flex items-start gap-3 py-3.5">
                    <FoodImage
                      src={item.imageUrl}
                      alt={item.name}
                      className="h-14 w-14 shrink-0 rounded-lg border border-line object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{item.name}</p>
                      <p className="font-mono text-xs text-ink-secondary tabular-nums">
                        {formatCurrency(item.price)} each
                      </p>
                      {line.notes && (
                        <p className="mt-1 truncate text-xs text-ink-muted">Note: {line.notes}</p>
                      )}
                      <div className="mt-2 flex items-center gap-2">
                        <button
                          type="button"
                          aria-label={`Decrease ${item.name} quantity`}
                          onClick={() => updateCartQty(item.id, line.quantity - 1)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-line bg-canvas text-ink hover:bg-surface-subtle cursor-pointer"
                        >
                          <Minus className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <span className="min-w-5 text-center font-mono text-xs font-semibold tabular-nums">
                          {line.quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase ${item.name} quantity`}
                          onClick={() => updateCartQty(item.id, Math.min(item.stockCount, line.quantity + 1))}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-line bg-canvas text-ink hover:bg-surface-subtle cursor-pointer"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${item.name}`}
                          onClick={() => removeFromCart(item.id)}
                          className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded text-ink-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <p className="font-mono text-sm font-semibold text-ink tabular-nums">
                      {formatCurrency(item.price * line.quantity)}
                    </p>
                  </li>
                );
              })}
            </ul>

            <div className="space-y-3 border-t border-line pt-4">
              <div className="flex items-center justify-between text-sm">
                <span className="text-ink-secondary">Estimated subtotal</span>
                <span className="font-mono text-base font-bold text-ink tabular-nums">
                  {formatCurrency(cartSubtotal)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <Button
                  variant="outline"
                  onClick={() => {
                    setDrawerOpen(false);
                    navigate('/student/cart');
                  }}
                >
                  Edit Cart
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    setDrawerOpen(false);
                    navigate('/student/checkout');
                  }}
                >
                  <span>Checkout</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              <button
                type="button"
                onClick={clearCart}
                className="w-full py-1 text-center text-xs text-ink-muted hover:text-danger cursor-pointer"
              >
                Clear tray
              </button>
            </div>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
