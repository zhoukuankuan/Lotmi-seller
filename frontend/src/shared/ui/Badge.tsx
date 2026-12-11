import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/shared/utils/cn';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap',
  {
    variants: {
      tone: {
        neutral: 'bg-slate-50 text-slate-600 ring-slate-200/80',
        blue: 'bg-indigo-50 text-indigo-700 ring-indigo-200/80',
        emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200/80',
        amber: 'bg-amber-50 text-amber-700 ring-amber-200/80',
        rose: 'bg-rose-50 text-rose-700 ring-rose-200/80',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
);

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
