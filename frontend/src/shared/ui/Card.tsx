import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/shared/utils/cn';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-lg border border-slate-200/90 bg-white shadow-2xs', className)}
      {...props}
    />
  );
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
  const toneClass = {
    neutral: 'text-slate-900',
    emerald: 'text-emerald-700',
    amber: 'text-amber-700',
    rose: 'text-rose-700',
  }[tone];

  return (
    <Card className="px-4 py-3">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={cn('mt-1 text-xl font-semibold tracking-tight tabular-nums', toneClass)}>{value}</div>
      {subtext ? <div className="mt-1 text-[11px] text-slate-500">{subtext}</div> : null}
    </Card>
  );
}
