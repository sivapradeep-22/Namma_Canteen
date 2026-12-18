# UI/UX & Purposeful Motion System

## 1. Visual Design Language

- **Surface & Palette (`src/index.css`)**: Warm campus editorial canvas (`#faf9f6`) paired with crisp white cards (`#ffffff`), dark espresso ink (`#1a1816`), culinary terracotta accent (`#c24e0c`) for primary calls to action, and cobalt (`#1d4ed8`) for operational/navigation highlights.
- **Typography**: `Plus Jakarta Sans` for headings/KPI labels, `DM Sans` for UI copy, and `IBM Plex Mono` with `tabular-nums` on every token (`NC-001`), currency figure (`₹`), timer, and table metric.
- **Layout Grid**: Responsive desktop shells bounded cleanly at `max-w-[1440px]` across `StudentLayout`, `StaffLayout`, and `AdminLayout` with persistent skip-link navigation (`SkipLink`), sticky contextual bars, and slide-over cart drawer access.

## 2. Accessibility & State Hygiene

- **WCAG 2.1 AA**: High-contrast text/surfaces (`#1a1816` on `#faf9f6`/`#ffffff`), visible keyboard focus rings, semantic `<button>` / `role="tab"` / `aria-pressed` / `aria-label` attributes, and minimum `36px–44px` interactive hit targets (`min-h-9`, `min-h-10`, `min-h-11`).
- **Loading, Empty & Error States**: Async mutations disable duplicate submits with inline `Button` spinners (`loading={...}`), empty filters render structured `EmptyState` cards, and API/business-rule rejections surface actionable feedback banners and `ToastViewport` alerts.

## 3. Motion Architecture (`src/components/MotionPrimitives.tsx`)

- **Accessibility First**: Application root (`src/App.tsx`) wraps all routes in `<MotionConfig reducedMotion="user">` so OS `prefers-reduced-motion` preferences automatically disable translational motion.
- **Timing Budget**:
  - `PageTransition`: Subtle vertical entrance (`10px` -> `0px`, `220ms` cubic-out) on page navigation without blocking pointer interactions.
  - `StaggerList` & `StaggerItem`: Lightweight staggered reveals (`35ms` step) on popular dishes, menu cards, and order feeds.
  - `AnimatedNumber`: Smooth spring-eased numeric interpolation on live wallet balances (`StudentWalletPage`) and `StatCard` counters.
  - **Live SSE Queue Highlights**: `StaffLiveQueuePage` subtly highlights newly created or SSE-updated order rows via `recentOrderIds` without full-table flashes.
