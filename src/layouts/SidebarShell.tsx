import { ChevronDown, ChevronRight, LogOut, Menu, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { BrandMark, MOTION_EASE, PageTransition, SkipLink, WorkspaceSkeleton } from '../components';
import { isPlannedTrack } from '../navigation';
import { useAppState } from '../state';
import type { AppRouteDefinition, UserRole } from '../types';
import { cn } from '../utils';

export interface SidebarSection {
  readonly id: string;
  readonly heading: string;
  readonly routes: readonly AppRouteDefinition[];
  readonly collapsible?: boolean;
}

interface SidebarShellProps {
  role: UserRole;
  roleLabel: string;
  rootPath: string;
  sections: readonly SidebarSection[];
  allRoutes: readonly AppRouteDefinition[];
}

export function SidebarShell({ role, roleLabel, rootPath, sections, allRoutes }: SidebarShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const autoLoginAttemptedRef = useRef(false);

  const {
    admin,
    connectionStatus,
    getUnreadNotificationCount,
    isLoading,
    loginAsRole,
    logout,
    session,
    settings,
    staff,
  } = useAppState();

  useEffect(() => {
    if (isLoading) return;
    if (session.isAuthenticated && session.role === role) return;
    if (!settings.demoMode) {
      navigate('/login', { replace: true });
      return;
    }
    if (!autoLoginAttemptedRef.current && (!session.isAuthenticated || session.role !== role)) {
      autoLoginAttemptedRef.current = true;
      void loginAsRole(role);
    }
  }, [isLoading, loginAsRole, navigate, role, session.isAuthenticated, session.role, settings.demoMode]);

  const activeRoute =
    allRoutes.find((route) => route.path === pathname) ??
    allRoutes.find((route) => route.path === rootPath);

  const unreadCount = getUnreadNotificationCount(role);
  const userName =
    role === 'admin'
      ? admin.name
      : (staff.find((s) => s.id === session.userId)?.name ?? staff[0]?.name ?? 'Staff');

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [drawerOpen]);

  const toggleSection = (id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderSidebarContent = (showCloseButton: boolean) => (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex h-14 items-center justify-between gap-3 border-b border-line px-4">
        <BrandMark to={rootPath} />
        {showCloseButton && (
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close navigation menu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav aria-label={`${roleLabel} navigation`} className="flex-1 overflow-y-auto px-3 py-4">
        <div className="space-y-5">
          {sections.map((section) => {
            const isCollapsed = Boolean(section.collapsible && collapsed[section.id]);
            return (
              <div key={section.id}>
                {section.collapsible ? (
                  <button
                    type="button"
                    onClick={() => toggleSection(section.id)}
                    aria-expanded={!isCollapsed}
                    className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs font-medium text-ink-muted transition-colors hover:text-ink cursor-pointer"
                  >
                    <span>
                      {section.heading} ({section.routes.length})
                    </span>
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                  </button>
                ) : (
                  <p className="px-2 py-1 text-xs font-medium text-ink-muted">{section.heading}</p>
                )}

                {!isCollapsed && (
                  <ul className="mt-1 space-y-0.5">
                    {section.routes.map((route) => {
                      const isTrackA = isPlannedTrack(route.track);
                      const isNotif = route.id.endsWith('notifications');
                      return (
                        <li key={route.id}>
                          <NavLink
                            to={route.path}
                            end={route.path === rootPath}
                            className={({ isActive }) =>
                              cn(
                                'flex min-h-9 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-colors',
                                isActive
                                  ? 'bg-surface-subtle font-medium text-ink'
                                  : 'text-ink-secondary hover:bg-surface-subtle/70 hover:text-ink',
                              )
                            }
                          >
                            <span className="truncate">{route.label}</span>
                            {isNotif && unreadCount > 0 ? (
                              <span className="font-mono text-xs font-semibold text-brand tabular-nums">
                                {unreadCount}
                              </span>
                            ) : isTrackA ? (
                              <span className="text-[11px] text-ink-muted whitespace-nowrap shrink-0">
                                Track A
                              </span>
                            ) : null}
                          </NavLink>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </nav>

      <div className="border-t border-line px-4 py-3 text-xs text-ink-muted">
        <p className="truncate font-medium text-ink">{userName}</p>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span>
            {roleLabel} ·{' '}
            {connectionStatus === 'live' ? 'Live' : connectionStatus === 'reconnecting' ? 'Syncing' : 'Offline'}
          </span>
          <button
            type="button"
            onClick={() => {
              void logout().then(() => navigate('/login'));
            }}
            className="inline-flex items-center gap-1 text-ink-secondary hover:text-danger cursor-pointer"
          >
            <LogOut className="h-3 w-3" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-canvas">
      <SkipLink />

      <aside className="hidden w-64 shrink-0 border-r border-line lg:sticky lg:top-0 lg:block lg:h-screen">
        {renderSidebarContent(false)}
      </aside>

      <AnimatePresence>
        {drawerOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
            <motion.button
              type="button"
              aria-label="Dismiss navigation overlay"
              onClick={() => setDrawerOpen(false)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? 0.01 : 0.18 }}
              className="fixed inset-0 bg-charcoal/40"
            />
            <motion.aside
              initial={reduced ? { opacity: 0 } : { x: '-100%' }}
              animate={reduced ? { opacity: 1 } : { x: 0 }}
              exit={reduced ? { opacity: 0 } : { x: '-100%' }}
              transition={{ duration: reduced ? 0.01 : 0.24, ease: MOTION_EASE }}
              className="relative z-10 h-full w-72 max-w-[85vw] border-r border-line shadow-drawer"
            >
              {renderSidebarContent(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-line bg-surface px-4 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink lg:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
              <Link to={rootPath} className="text-ink-muted transition-colors hover:text-ink whitespace-nowrap shrink-0">
                {roleLabel}
              </Link>
              <span aria-hidden="true" className="text-line-strong">/</span>
              <span className="truncate font-medium text-ink">{activeRoute?.label ?? roleLabel}</span>
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden font-mono text-[11px] uppercase tracking-wide text-ink-muted sm:inline">
              {connectionStatus === 'live' ? 'Live DB' : connectionStatus === 'reconnecting' ? 'Syncing' : 'Offline'}
            </span>
            <Link
              to="/"
              className="inline-flex min-h-9 items-center rounded-lg border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-subtle whitespace-nowrap shrink-0"
            >
              Switch workspace
            </Link>
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 sm:px-6 lg:px-8">
          {isLoading || session.role !== role ? (
            <WorkspaceSkeleton />
          ) : (
            <PageTransition key={pathname}>
              <Outlet />
            </PageTransition>
          )}
        </main>
      </div>
    </div>
  );
}
