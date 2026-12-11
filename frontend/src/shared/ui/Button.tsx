import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/shared/utils/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 rounded-[7px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none whitespace-nowrap',
  {
    variants: {
      variant: {
        primary: 'bg-[#18181B] text-white hover:bg-[#27272A] shadow-[0_1px_2px_rgba(24,24,27,0.12)]',
        secondary:
          'bg-white text-[#18181B] border border-[#E6E5E0] hover:bg-[#FAF9F6] hover:border-[#D6D3CD] shadow-[0_1px_1px_rgba(24,24,27,0.03)]',
        ghost: 'text-[#57534E] hover:bg-[#EFECE6]/70 hover:text-[#18181B]',
        danger: 'bg-[#BE123C] text-white hover:bg-[#9F1239] shadow-[0_1px_2px_rgba(190,18,60,0.16)]',
      },
      size: {
        sm: 'h-7 px-2.5 text-xs',
        md: 'h-[34px] px-3 text-[13px]',
        lg: 'h-9 px-4 text-sm',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return <button className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
