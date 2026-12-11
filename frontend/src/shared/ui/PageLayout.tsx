import type { ReactNode } from 'react';
import { cn } from '@/shared/utils/cn';

/**
 * Standard Lotmi Page Shell. Every business page MUST use <PageLayout>
 * to enforce consistent editorial hierarchy, spacing, and visual rhythm.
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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#18181B]">{title}</h1>
          {subtitle ? <p className="mt-0.5 text-xs text-[#8C877E]">{subtitle}</p> : null}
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
        'flex flex-wrap items-center gap-2.5 rounded-[10px] border border-[#E6E5E0] bg-white p-2.5 shadow-[0_1px_2px_rgba(24,24,27,0.03)]',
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
    neutral: 'border-[#E6E5E0] bg-white text-[#18181B]',
    emerald: 'border-emerald-200 bg-emerald-50/90 text-emerald-900',
    amber: 'border-amber-200 bg-amber-50/90 text-amber-900',
    rose: 'border-rose-200 bg-rose-50/90 text-rose-800',
  }[tone];

  return <div className={cn('rounded-[8px] border px-3.5 py-2.5 text-xs', styles)}>{children}</div>;
}
