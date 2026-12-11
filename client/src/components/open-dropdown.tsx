import React from 'react';
import { motion, useReducedMotion, type MotionStyle } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface OpenDropdownProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'value'> {
  /** Whether the dropdown is currently open. */
  open?: boolean;
  /** Toggle handler for the trigger. */
  onClick?: () => void;
  /** Small text shown above the value. */
  label?: React.ReactNode;
  /** Primary text shown in the trigger. */
  value?: React.ReactNode;
  placeholder?: string;
  /** Custom trigger content, replaces `label`/`value`. */
  children?: React.ReactNode;
  /** Show the chevron on the right (default true). */
  chevron?: boolean;
}

/**
 * The standard button to open a dropdown. Pages with bespoke triggers can keep
 * their own; everywhere else this keeps every dropdown opener consistent.
 */
export const OpenDropdown = React.forwardRef<HTMLButtonElement, OpenDropdownProps>(
  (
    { open = false, onClick, label, value, placeholder = 'Select…', children, chevron = true, className, disabled, ...props },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          'group flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-full bg-[hsl(var(--stone))] px-2.5 py-1.5 text-left transition-colors duration-100 hover:bg-[hsl(var(--stone-medium))]',
          open && 'bg-[hsl(var(--stone-medium))]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          disabled && 'pointer-events-none opacity-50',
          className,
        )}
        {...props}
      >
        {children !== undefined ? (
          children
        ) : (
          <span className="min-w-0 flex-1">
            {label && (
              <span className="block truncate text-[10.5px] font-medium text-fg-muted">{label}</span>
            )}
            <span className="block truncate text-[12.5px] font-medium text-fg-soft">
              {value ?? placeholder}
            </span>
          </span>
        )}
        {chevron && (
          <ChevronDown
            size={13}
            className={cn(
              'shrink-0 text-fg-muted transition-transform duration-200',
              open && 'rotate-180',
            )}
          />
        )}
      </button>
    );
  },
);
OpenDropdown.displayName = 'OpenDropdown';

/** Invisible click-catcher so clicking anywhere outside closes the dropdown. */
export function OpenDropdownBackdrop({
  onClick,
  className,
}: {
  onClick: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn('fixed inset-0 z-20', className)}
      onClick={onClick}
      aria-hidden="true"
    />
  );
}

/** The dropdown surface, styled like the workspace switcher menu. */
export function OpenDropdownMenu({
  align = 'left',
  side = 'bottom',
  fixed = false,
  variant = 'default',
  className,
  style,
  children,
}: {
  align?: 'left' | 'right';
  side?: 'bottom' | 'top';
  /** Anchor to the viewport instead of the nearest positioned parent. */
  fixed?: boolean;
  variant?: 'default' | 'composer';
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const composer = variant === 'composer';
  const slideFrom = side === 'top' ? 32 : -32;
  const slideTo = side === 'top' ? 20 : -20;

  return (
    <motion.div
      role="menu"
      style={style as MotionStyle | undefined}
      initial={composer ? { y: reduceMotion ? 0 : slideFrom } : false}
      animate={composer ? { y: 0 } : undefined}
      exit={
        composer
          ? {
              y: reduceMotion ? 0 : slideTo,
              opacity: 0,
              transition: {
                duration: reduceMotion ? 0 : 0.2,
                ease: [0.22, 1, 0.36, 1],
              },
            }
          : undefined
      }
      transition={
        composer
          ? { duration: reduceMotion ? 0 : 0.3, ease: [0.22, 1, 0.36, 1] }
          : undefined
      }
      className={cn(
        fixed ? 'fixed' : 'absolute',
        'z-30 flex min-w-[150px] flex-col',
        !fixed && (side === 'top' ? 'bottom-[calc(100%+6px)]' : 'top-[calc(100%+6px)]'),
        !fixed && (align === 'right' ? 'right-0' : 'left-0'),
        composer
          ? side === 'top'
            ? 'gap-0.5 rounded-t-[16px] rounded-b-none border border-b-0 border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-2 pt-2 pb-4'
            : 'gap-0.5 rounded-b-[16px] rounded-t-none border border-t-0 border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-2 pt-4 pb-2'
          : 'animate-dropdown-in gap-1 rounded-[14px] border border-border bg-background p-1 shadow-md',
        className,
      )}
    >
      {children}
    </motion.div>
  );
}

export function OpenDropdownItem({
  selected = false,
  onClick,
  variant = 'default',
  className,
  children,
}: {
  selected?: boolean;
  onClick?: () => void;
  variant?: 'default' | 'composer';
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2 text-left transition-colors duration-100',
        variant === 'composer'
          ? 'group/item relative min-h-[34px] rounded-[9px] px-2.5 py-2 text-[13px] font-normal text-[var(--rocko-fg)] max-md:py-2.5'
          : cn(
              'rounded-[8px] border-none px-2 py-1.5 text-[12.5px] font-medium',
              selected
                ? 'bg-[hsl(var(--stone))] text-foreground'
                : 'text-fg-soft hover:bg-[hsl(var(--stone))]',
            ),
        className,
      )}
    >
      {variant === 'composer' ? (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-x-0 inset-y-[2px] rounded-[7px] transition-colors',
            selected
              ? 'bg-[var(--rocko-soft)]'
              : 'bg-transparent group-hover/item:bg-[var(--rocko-soft)]',
          )}
        />
      ) : null}
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          variant === 'composer' && 'relative z-10',
        )}
      >
        {children}
      </span>
      {selected && variant !== "composer" && (
        <Check size={13} className="shrink-0 text-fg-muted" />
      )}
    </button>
  );
}
