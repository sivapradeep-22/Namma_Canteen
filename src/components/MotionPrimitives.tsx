import {
  animate,
  AnimatePresence,
  motion,
  MotionConfig,
  useMotionValue,
  useReducedMotion,
} from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '../utils';

export const MOTION_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function MotionRoot({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

export function PageTransition({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: MOTION_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerList({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : 'hidden'}
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: 0.04,
            delayChildren: 0.02,
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      variants={
        reduced
          ? undefined
          : {
              hidden: { opacity: 0, y: 10 },
              visible: {
                opacity: 1,
                y: 0,
                transition: { duration: 0.24, ease: MOTION_EASE },
              },
            }
      }
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function AnimatedNumber({
  value,
  format,
  className,
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const motionVal = useMotionValue(value);
  const [display, setDisplay] = useState<string>(() =>
    format ? format(value) : String(Math.round(value)),
  );

  useEffect(() => {
    if (reduced) {
      motionVal.set(value);
      setDisplay(format ? format(value) : String(Math.round(value)));
      return;
    }
    const controls = animate(motionVal, value, {
      duration: 0.65,
      ease: MOTION_EASE,
      onUpdate: (latest) => {
        setDisplay(format ? format(latest) : String(Math.round(latest)));
      },
    });
    return () => controls.stop();
  }, [format, motionVal, reduced, value]);

  return <span className={cn('tabular-nums', className)}>{display}</span>;
}

export function LoadingSkeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'animate-pulse rounded-lg border border-line/60 bg-surface-subtle/90',
        className,
      )}
    />
  );
}

export function WorkspaceSkeleton() {
  return (
    <div className="space-y-6 py-2" aria-label="Loading workspace data" role="status">
      <div className="space-y-2">
        <LoadingSkeleton className="h-7 w-64" />
        <LoadingSkeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <LoadingSkeleton className="h-24" />
        <LoadingSkeleton className="h-24" />
        <LoadingSkeleton className="h-24" />
        <LoadingSkeleton className="h-24" />
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <LoadingSkeleton className="h-64 lg:col-span-2" />
        <LoadingSkeleton className="h-64" />
      </div>
    </div>
  );
}

export function SlideOverDrawer({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.button
            type="button"
            aria-label="Close cart drawer"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0.01 : 0.2 }}
            className="fixed inset-0 bg-charcoal/45"
          />
          <motion.aside
            initial={reduced ? { opacity: 0 } : { x: '100%' }}
            animate={reduced ? { opacity: 1 } : { x: 0 }}
            exit={reduced ? { opacity: 0 } : { x: '100%' }}
            transition={{ duration: reduced ? 0.01 : 0.26, ease: MOTION_EASE }}
            className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-line bg-surface shadow-drawer"
          >
            <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
                {subtitle && <p className="mt-0.5 text-xs text-ink-secondary">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close drawer"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-canvas text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink cursor-pointer"
              >
                ESC
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
