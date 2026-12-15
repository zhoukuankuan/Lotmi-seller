import type { ReactNode } from 'react';
import { cn } from '@/shared/utils/cn';

export interface TabOption<T extends string = string> {
  value: T;
  label: ReactNode;
  badge?: ReactNode;
  subtext?: ReactNode;
  disabled?: boolean;
}

export function Tabs<T extends string>({
  value,
  onChange,
  options,
  variant = 'pill',
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: TabOption<T>[];
  variant?: 'pill' | 'underline';
  className?: string;
}) {
  if (variant === 'underline') {
    return (
      <div className={cn('flex items-center gap-1 border-b border-border overflow-x-auto', className)}>
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              disabled={opt.disabled}
              onClick={() => onChange(opt.value)}
              className={cn(
                'relative inline-flex items-center gap-2 whitespace-nowrap px-3.5 py-2.5 text-[13px] font-medium transition-colors cursor-pointer disabled:opacity-50',
                active
                  ? 'text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span>{opt.label}</span>
              {opt.badge}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'inline-flex items-center gap-0.5 rounded-lg bg-muted p-1 border border-border/60',
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium transition-all whitespace-nowrap cursor-pointer disabled:opacity-50',
              active
                ? 'bg-background text-foreground shadow-2xs ring-1 ring-border/70'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span>{opt.label}</span>
            {opt.badge}
          </button>
        );
      })}
    </div>
  );
}
