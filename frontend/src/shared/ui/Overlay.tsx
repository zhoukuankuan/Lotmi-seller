import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function Drawer({
  open,
  title,
  subtitle,
  onClose,
  children,
  widthClass = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  widthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-[#18181B]/30 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className={`flex h-full w-full ${widthClass} flex-col bg-white shadow-2xl border-l border-[#E6E5E0]`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[#E6E5E0] bg-[#FAF9F6] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[#18181B]">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs text-[#8C877E]">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[#8C877E] hover:bg-[#EFECE6] hover:text-[#18181B] cursor-pointer"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  widthClass = 'max-w-xl',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  widthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#18181B]/35 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className={`flex max-h-[88vh] w-full ${widthClass} flex-col rounded-[12px] border border-[#E6E5E0] bg-white shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[#E6E5E0] bg-[#FAF9F6] px-5 py-3.5 rounded-t-[12px]">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[#18181B]">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs text-[#8C877E]">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[#8C877E] hover:bg-[#EFECE6] hover:text-[#18181B] cursor-pointer"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
