import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/shared/utils/cn';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-card text-foreground shadow-2xs',
        className,
      )}
      {...props}
    />
  );
}

export function StatCard({
  label,
  value,
  subtext,
  badge,
  tone = 'neutral',
  prominent = false,
  onClick,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  subtext?: ReactNode;
  badge?: ReactNode;
  tone?: 'neutral' | 'emerald' | 'amber' | 'rose';
  prominent?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const toneClass = {
    neutral: 'text-foreground',
    emerald: 'text-emerald-700',
    amber: 'text-amber-700',
    rose: 'text-red-600',
  }[tone];

  const inner = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {badge}
      </div>
      <div
        className={cn(
          'mt-2 font-mono-num font-semibold tracking-tight leading-none',
          prominent ? 'text-[28px]' : 'text-[22px]',
          toneClass,
        )}
      >
        {value}
      </div>
      {subtext ? <div className="mt-2 text-xs text-muted-foreground">{subtext}</div> : null}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          'group rounded-lg border border-border bg-card p-5 text-left shadow-2xs transition-colors hover:border-zinc-300 hover:bg-muted/30 cursor-pointer w-full',
          className,
        )}
      >
        {inner}
      </button>
    );
  }

  return <Card className={cn('p-5', className)}>{inner}</Card>;
}

export function KpiCard({
  label,
  value,
  subtext,
  tone = 'neutral',
}: {
  label: string;
  value: ReactNode;
  subtext?: ReactNode;
  tone?: 'neutral' | 'emerald' | 'amber' | 'rose';
}) {
  return <StatCard label={label} value={value} subtext={subtext} tone={tone} className="p-4" />;
}
