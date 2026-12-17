import { useEffect, useId, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Inbox, Loader2, Search, X } from 'lucide-react';
import { initials } from '../lib/format.js';

const BUTTON_VARIANTS = {
  primary:
    'bg-brand-900 text-surface hover:bg-brand-800 active:bg-brand-950 disabled:bg-brand-600 disabled:text-brand-100',
  secondary:
    'border border-line-strong bg-surface text-ink-soft hover:border-brand-500 hover:text-brand-800 disabled:text-ink-faint',
  soft: 'border border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100 disabled:text-brand-300',
  ghost: 'text-ink-muted hover:bg-brand-50 hover:text-ink disabled:text-ink-faint',
  danger: 'border border-critical/30 bg-critical/10 text-critical hover:bg-critical/15 disabled:opacity-50',
  dark: 'bg-ink text-surface hover:bg-ink-soft disabled:opacity-50',
};

const BUTTON_SIZES = {
  sm: 'h-8 gap-1.5 px-3 text-[12px]',
  md: 'h-9 gap-2 px-4 text-[13px]',
  lg: 'h-11 gap-2 px-5 text-sm',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon: Icon,
  iconRight: IconRight,
  className = '',
  children,
  type = 'button',
  disabled,
  ...props
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-[2px] font-semibold tracking-[0.01em] transition duration-150 disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
      {...props}
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : (
        Icon && <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {children}
      {IconRight && !loading && <IconRight className="h-3.5 w-3.5" aria-hidden="true" />}
    </button>
  );
}

export function IconButton({ label, icon: Icon, className = '', ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-[2px] text-ink-muted transition hover:bg-brand-50 hover:text-ink disabled:opacity-40 ${className}`}
      {...props}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

export function Card({ as: Tag = 'div', className = '', children, ...props }) {
  return (
    <Tag
      className={`rounded-[2px] border border-line bg-surface ${className}`}
      {...props}
    >
      {children}
    </Tag>
  );
}

export function SectionHeading({ eyebrow, title, description, action, className = '' }) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow mb-1">{eyebrow}</p>}
        <h2 className="text-[19px] font-semibold leading-6">{title}</h2>
        {description && <p className="mt-1 max-w-2xl text-[13px] leading-5 text-ink-muted">{description}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions, children }) {
  return (
    <header className="mb-6 border-b-2 border-brand-900 pb-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-3xl">
          {eyebrow && <p className="eyebrow mb-1.5">{eyebrow}</p>}
          <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.02em] sm:text-[34px]">
            {title}
          </h1>
          {description && (
            <p className="mt-2 max-w-[68ch] text-[13.5px] leading-6 text-ink-muted">{description}</p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

export const BADGE_TONES = {
  slate: 'border-line-strong bg-canvas text-ink-muted',
  navy: 'border-brand-200 bg-brand-50 text-brand-800',
  blue: 'border-info/30 bg-info/10 text-info',
  indigo: 'border-brand-300 bg-brand-50 text-brand-700',
  violet: 'border-brand-300 bg-brand-50 text-brand-700',
  amber: 'border-inferred/30 bg-[#f6eedb] text-inferred',
  orange: 'border-review/30 bg-[#f7e8dc] text-review',
  red: 'border-critical/30 bg-[#f6e0dc] text-critical',
  green: 'border-confirmed/30 bg-brand-50 text-confirmed',
  teal: 'border-confirmed/30 bg-confirmed/10 text-confirmed',
  sky: 'border-info/30 bg-info/10 text-info',
};

export function Badge({ tone = 'slate', dot = false, className = '', children, title }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-[2px] border px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.08em] ${BADGE_TONES[tone] || BADGE_TONES.slate} ${className}`}
    >
      {dot && <span className="h-1.5 w-1.5 bg-current" />}
      {children}
    </span>
  );
}

const AVATAR_TONES = [
  'bg-brand-100 text-brand-800',
  'bg-[#e8e1cf] text-[#5b4a1d]',
  'bg-[#dbe5ea] text-[#2c4e61]',
  'bg-[#e6dfe9] text-[#56405f]',
  'bg-[#f0dfd9] text-[#7a3a2c]',
  'bg-[#dce7df] text-brand-700',
];

export function Avatar({ name = '?', size = 'md', className = '', title }) {
  const tone = useMemo(() => {
    const total = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    return AVATAR_TONES[total % AVATAR_TONES.length];
  }, [name]);
  const sizes = {
    xs: 'h-6 w-6 text-[9px]',
    sm: 'h-8 w-8 text-[10px]',
    md: 'h-9 w-9 text-[11px]',
    lg: 'h-11 w-11 text-[13px]',
    xl: 'h-14 w-14 text-base',
  };
  return (
    <span
      title={title || name}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${sizes[size]} ${tone} ${className}`}
      aria-hidden={!title}
    >
      {initials(name) || '?'}
    </span>
  );
}

export function Spinner({ className = 'h-5 w-5' }) {
  return <Loader2 className={`animate-spin text-brand-600 ${className}`} aria-hidden="true" />;
}

export function LoadingBlock({ label = 'Loading', rows = 3, className = '' }) {
  return (
    <div className={`space-y-3 ${className}`} role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="rounded-[2px] border border-line bg-surface p-5">
          <div className="skeleton mb-3 h-3 w-24" />
          <div className="skeleton mb-2 h-4 w-3/4" />
          <div className="skeleton h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

export function LoadingScreen({ label = 'Preparing your workspace' }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-ink-muted">
      <div className="flex h-12 w-12 items-center justify-center rounded-[2px] border-2 border-brand-900 bg-surface">
        <Spinner />
      </div>
      <p className="text-[13px]">{label}…</p>
    </div>
  );
}

export function ErrorState({ title = 'That did not work', error, onRetry, compact = false }) {
  const message =
    error?.message || (typeof error === 'string' ? error : 'The request could not be completed.');
  return (
    <div
      className={`rounded-[2px] border-l-2 border-l-critical bg-[#fbf1ee] ${compact ? 'p-4' : 'p-6'}`}
      role="alert"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-critical" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-critical">{title}</p>
          <p className="mt-1 text-[12.5px] leading-5 text-ink-soft">{message}</p>
          {onRetry && (
            <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, className = '' }) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-[2px] border border-dashed border-line-strong bg-surface px-6 py-12 text-center ${className}`}
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[2px] bg-canvas text-ink-muted">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>
      <h2 className="text-[17px] font-semibold">{title}</h2>
      {description && <p className="mt-1 max-w-md text-[12.5px] leading-5 text-ink-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps keyboard focus inside an open dialog and puts it back where the user
 * left it on close. Without this, Tab walks into the page behind the overlay
 * and closing the dialog loses the reader's place entirely.
 */
export function useDialogFocus(open, containerRef) {
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    const container = containerRef.current;
    const focusables = () =>
      Array.from(container?.querySelectorAll(FOCUSABLE_SELECTOR) || []).filter(
        (element) => element.offsetParent !== null,
      );

    const first = focusables()[0];
    (first || container)?.focus?.();

    const onKey = (event) => {
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open, containerRef]);
}

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }) {
  const titleId = useId();
  const containerRef = useRef(null);
  useDialogFocus(open, containerRef);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;
  const sizes = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl' };
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-6">
      <div
        className="absolute inset-0 bg-[#071c17]/55"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose?.();
        }}
        aria-hidden="true"
      />
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative z-10 flex max-h-[92vh] w-full animate-fade-up flex-col rounded-[2px] border border-brand-900 bg-surface outline-none ${sizes[size]}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 id={titleId} className="text-[19px] font-semibold leading-6">
              {title}
            </h2>
            {description && <p className="mt-1 text-[12.5px] leading-5 text-ink-muted">{description}</p>}
          </div>
          <IconButton label="Close" icon={X} onClick={onClose} />
        </div>
        <div className="scroll-safe flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-canvas px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, subtitle, children, footer, width = 'max-w-xl' }) {
  const titleId = useId();
  const containerRef = useRef(null);
  useDialogFocus(open, containerRef);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[70]">
      <div
        className="absolute inset-0 bg-[#071c17]/50"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`absolute inset-y-0 right-0 flex w-full flex-col border-l-2 border-brand-900 bg-surface outline-none sm:w-[92vw] ${width} animate-slide-in`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-[19px] font-semibold">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-[12.5px] text-ink-muted">{subtitle}</p>}
          </div>
          <IconButton label="Close evidence panel" icon={X} onClick={onClose} />
        </div>
        <div className="scroll-safe flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && <div className="border-t border-line bg-canvas px-5 py-3 sm:px-6">{footer}</div>}
      </aside>
    </div>,
    document.body,
  );
}

export function ProgressBar({ value = 0, tone = 'brand', className = '', label }) {
  const tones = {
    brand: 'bg-brand-700',
    green: 'bg-confirmed',
    amber: 'bg-inferred',
    red: 'bg-critical',
  };
  return (
    <div
      className={`h-1.5 w-full overflow-hidden rounded-[2px] bg-line ${className}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      aria-label={label}
    >
      <div
        className={`h-full rounded-[2px] transition-all duration-500 ${tones[tone] || tones.brand}`}
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}

export function ReadinessRing({ score = 0, size = 128, label = 'readiness' }) {
  const hasScore = typeof score === 'number' && Number.isFinite(score);
  const tone = !hasScore
    ? 'border-line-strong text-ink-muted'
    : score >= 80
      ? 'border-confirmed text-confirmed'
      : score >= 60
        ? 'border-inferred text-inferred'
        : 'border-critical text-critical';
  return (
    <div
      role="img"
      aria-label={`${label}: ${hasScore ? `${score} out of 100` : 'not scored'}`}
      className={`inline-flex shrink-0 flex-col items-center justify-center border-2 bg-surface px-5 py-4 ${tone}`}
      style={{ minWidth: Math.min(size, 148) }}
    >
      <span className="font-mono text-[9px] uppercase tracking-[0.14em] opacity-80">{label}</span>
      <span className="mt-1 font-display text-[32px] font-semibold leading-none">
        {hasScore ? score : '—'}
        <span className="ml-0.5 font-mono text-[11px] font-normal opacity-70">/100</span>
      </span>
    </div>
  );
}

export function Stat({ label, value, hint, icon: Icon, tone = 'text-ink', className = '' }) {
  return (
    <div className={`border-t border-line px-1 py-2.5 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-[9.5px] font-medium uppercase tracking-[0.12em] text-ink-muted">
          {label}
        </p>
        {Icon && <Icon className="h-3.5 w-3.5 text-ink-faint" aria-hidden="true" />}
      </div>
      <p className={`mt-1.5 font-display text-[26px] font-semibold leading-none ${tone}`}>{value}</p>
      {hint && <p className="mt-1.5 text-[11.5px] leading-4 text-ink-muted">{hint}</p>}
    </div>
  );
}

export function Field({ label, hint, error, htmlFor, required, children, className = '' }) {
  const id = htmlFor || undefined;
  return (
    <div className={className}>
      {label && (
        <label
          htmlFor={id}
          className="mb-1.5 block font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-ink-muted"
        >
          {label}
          {required && <span className="ml-0.5 text-critical">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p className="mt-1.5 text-[11.5px] text-critical">{error}</p>
      ) : (
        hint && <p className="mt-1.5 text-[11.5px] leading-4 text-ink-muted">{hint}</p>
      )}
    </div>
  );
}

export const inputClass =
  'h-9 w-full rounded-[2px] border border-line-strong bg-surface px-3 text-[13px] text-ink placeholder:text-ink-faint transition focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-ink-muted';

export const textareaClass =
  'w-full rounded-[2px] border border-line-strong bg-surface px-3 py-2.5 text-[13px] leading-5 text-ink placeholder:text-ink-faint transition focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:cursor-not-allowed disabled:bg-canvas';

export function Input({ className = '', ...props }) {
  return <input className={`${inputClass} ${className}`} {...props} />;
}

export function Textarea({ className = '', ...props }) {
  return <textarea className={`${textareaClass} ${className}`} {...props} />;
}

export function Select({ className = '', children, ...props }) {
  const hasWidth = /(^|\s)!?w-/.test(className);
  const base = inputClass.replace('w-full ', '');
  return (
    <select
      className={`${base} ${hasWidth ? '' : 'w-full'} cursor-pointer pr-8 ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search', className = '' }) {
  return (
    <div className={`relative ${className}`}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint"
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        aria-label={placeholder}
        className={`${inputClass} pl-9`}
      />
    </div>
  );
}

export function SegmentedControl({ options, value, onChange, label = 'Filter' }) {
  return (
    <div
      className="flex flex-wrap overflow-hidden rounded-[2px] border border-line-strong bg-surface"
      role="group"
      aria-label={label}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`inline-flex h-8 items-center gap-1.5 border-r border-line px-3 text-[12px] font-medium transition last:border-r-0 ${
              active
                ? 'bg-brand-900 text-surface'
                : 'text-ink-muted hover:bg-brand-50 hover:text-ink'
            }`}
          >
            {option.label}
            {option.count !== undefined && (
              <span
                className={`px-1 font-mono text-[10px] ${
                  active ? 'bg-surface text-brand-900' : 'bg-canvas text-ink-muted'
                }`}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
