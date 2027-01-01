import { ButtonHTMLAttributes, forwardRef } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export function cn(...classes: (string | boolean | undefined | null)[]): string {
  return classes.filter(Boolean).join(' ');
}

/**
 * Semay button primitive — obsidian/emerald tokens from globals.css, so it
 * follows the light/dark theme. (Previously hard-coded purple/slate with a
 * `gradient-bg` class and `--shadow-purple` variable that never existed.)
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading, disabled, children, type, ...props }, ref) => {
    const base =
      'inline-flex items-center justify-center font-semibold rounded-md transition-colors duration-150 disabled:opacity-50 disabled:pointer-events-none select-none';

    const variants: Record<ButtonVariant, string> = {
      primary: 'semay-btn-primary',
      secondary: 'semay-btn-secondary text-[var(--text-primary)] hover:border-[var(--border-strong)]',
      ghost:
        'text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]',
      danger:
        'text-white bg-[#be123c] border border-[#be123c] hover:bg-[#9f1239] active:bg-[#881337]',
      outline:
        'text-[var(--accent-text)] border border-[#10B981]/40 hover:bg-[#10B981]/10 hover:border-[#10B981]/60',
    };

    const sizes: Record<ButtonSize, string> = {
      xs: 'min-h-8 px-2.5 text-xs gap-1.5',
      sm: 'min-h-9 px-3 text-[13px] gap-1.5',
      md: 'min-h-10 px-4 text-sm gap-2',
      lg: 'min-h-11 px-6 text-base gap-2',
    };

    return (
      <button
        ref={ref}
        type={type ?? 'button'}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={cn(base, variants[variant], sizes[size], className)}
        {...props}
      >
        {loading ? (
          <svg className="animate-spin h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
        ) : null}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';
