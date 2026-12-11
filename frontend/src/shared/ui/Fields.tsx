import type { InputHTMLAttributes, SelectHTMLAttributes } from 'react';
import { cn } from '@/shared/utils/cn';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-[34px] w-full rounded-[7px] border border-[#E6E5E0] bg-white px-2.5 text-[13px] text-[#18181B] placeholder:text-[#A8A29E] transition-colors focus:border-[#18181B] focus:outline-none focus:ring-2 focus:ring-zinc-900/8 disabled:bg-[#F6F6F3] disabled:text-[#8C877E]',
        className,
      )}
      {...props}
    />
  );
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-[34px] rounded-[7px] border border-[#E6E5E0] bg-white px-2.5 text-[13px] text-[#18181B] transition-colors focus:border-[#18181B] focus:outline-none focus:ring-2 focus:ring-zinc-900/8 disabled:bg-[#F6F6F3]',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}
