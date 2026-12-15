import type { ReactNode } from 'react';
import { cn } from '@/shared/utils/cn';

/**
 * Standard Lotmi Page Shell (shadcn/ui Zinc).
 * Every business page MUST use <PageLayout> to guarantee consistent hierarchy and spacing.
 */
export function PageLayout({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
          {subtitle ? <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </div>
  );
}

export function FilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-2.5 shadow-2xs',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function NoticeBanner({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'emerald' | 'amber' | 'rose';
  children: ReactNode;
}) {
  const styles = {
    neutral: 'border-border bg-card text-foreground',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    amber: 'border-amber-200 bg-amber-50 text-amber-900',
    rose: 'border-red-200 bg-red-50 text-red-800',
  }[tone];

  return <div className={cn('rounded-lg border px-4 py-2.5 text-[13px]', styles)}>{children}</div>;
}

export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card px-6 py-12 text-center',
        className,
      )}
    >
      <div className="text-sm font-medium text-foreground">{title}</div>
      {description ? <p className="mt-1 max-w-sm text-xs text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
