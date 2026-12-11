import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/shared/utils/cn';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap',
  {
    variants: {
      tone: {
        neutral: 'bg-[#F6F6F3] text-[#57534E] ring-[#E6E5E0]',
        blue: 'bg-[#F4F4F5] text-[#18181B] ring-[#D4D4D8]',
        emerald: 'bg-emerald-50/90 text-emerald-800 ring-emerald-200/80',
        amber: 'bg-amber-50/90 text-amber-800 ring-amber-200/80',
        rose: 'bg-rose-50/90 text-rose-800 ring-rose-200/80',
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
