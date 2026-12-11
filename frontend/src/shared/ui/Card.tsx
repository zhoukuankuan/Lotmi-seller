import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/shared/utils/cn';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-[10px] border border-[#E6E5E0] bg-white shadow-[0_1px_2px_rgba(24,24,27,0.03)]',
        className,
      )}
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
    neutral: 'text-[#18181B]',
    emerald: 'text-emerald-700',
    amber: 'text-amber-700',
    rose: 'text-rose-700',
  }[tone];

  return (
    <Card className="px-4 py-3.5">
      <div className="text-[11px] font-medium tracking-wide text-[#8C877E]">{label}</div>
      <div className={cn('mt-1.5 text-xl font-semibold tracking-tight tabular-nums', toneClass)}>{value}</div>
      {subtext ? <div className="mt-1 text-[11px] text-[#57534E]">{subtext}</div> : null}
    </Card>
  );
}
