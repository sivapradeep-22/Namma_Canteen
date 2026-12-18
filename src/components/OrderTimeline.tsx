import { Check, XCircle } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { OrderStatus } from '../types';
import { cn } from '../utils';
import { MOTION_EASE } from './MotionPrimitives';

const STEPS: Array<{ key: OrderStatus; label: string; hint: string }> = [
  { key: 'received', label: 'Order Placed', hint: 'Token issued' },
  { key: 'accepted', label: 'Confirmed', hint: 'Accepted by counter' },
  { key: 'preparing', label: 'Preparing', hint: 'Kitchen in progress' },
  { key: 'ready', label: 'Ready for Pickup', hint: 'Collect within 15 min' },
  { key: 'collected', label: 'Completed', hint: 'Order collected' },
];

export function OrderTimeline({ status, prepStarted }: { status: OrderStatus; prepStarted: boolean }) {
  const reduced = useReducedMotion();
  const isTerminalError = status === 'cancelled' || status === 'missed_pickup' || status === 'failed';
  const currentIdx = STEPS.findIndex((s) => s.key === status);

  if (isTerminalError) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger">
        <XCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium">
            {status === 'cancelled'
              ? 'Order cancelled'
              : status === 'missed_pickup'
                ? 'Marked missed pickup'
                : 'Payment failed'}
          </p>
          <p className="text-xs opacity-90">
            See the event log below for exact timestamps and refund details.
          </p>
        </div>
      </div>
    );
  }

  return (
    <ol className="grid grid-cols-1 gap-3 sm:grid-cols-5">
      {STEPS.map((step, idx) => {
        const done = currentIdx > idx || (status === 'collected' && idx === STEPS.length - 1);
        const active = currentIdx === idx && status !== 'collected';
        const skippedPrep = step.key === 'preparing' && currentIdx > idx && !prepStarted;
        return (
          <motion.li
            key={step.key}
            animate={
              reduced
                ? undefined
                : {
                    scale: active ? 1.015 : 1,
                    opacity: done || active ? 1 : 0.78,
                  }
            }
            transition={{ duration: 0.24, ease: MOTION_EASE }}
            className={cn(
              'flex items-start gap-3 rounded-lg border p-3 transition-colors duration-200 sm:flex-col sm:gap-2',
              active
                ? 'border-action bg-action-soft'
                : done
                  ? 'border-success-border bg-success-soft'
                  : 'border-line bg-canvas',
            )}
          >
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-semibold transition-colors duration-200',
                active
                  ? 'bg-action text-white'
                  : done
                    ? 'bg-success text-white'
                    : 'border border-line-strong bg-surface text-ink-muted',
              )}
            >
              {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
            </span>
            <div className="min-w-0">
              <p className={cn('text-xs font-semibold', active ? 'text-action' : done ? 'text-success' : 'text-ink')}>
                {step.label}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-secondary">
                {skippedPrep ? 'Skipped (packaged snack)' : step.hint}
              </p>
            </div>
          </motion.li>
        );
      })}
    </ol>
  );
}
