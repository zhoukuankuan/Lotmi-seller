import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Search, Store as StoreIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NAV_GROUPS } from '@/app/navigation';
import { apiClient } from '@/shared/api/client';

const SAVED_STORE_KEY = 'lotmi:selected_store_id';

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  const storesQuery = useQuery({
    queryKey: ['stores-select'],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 100 } } });
      if (error) throw error;
      return data.items;
    },
  });

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const navItems = useMemo(() => {
    const kw = query.trim().toLowerCase();
    const all = NAV_GROUPS.flatMap((g) => g.items.map((item) => ({ ...item, group: g.title })));
    if (!kw) return all;
    return all.filter(
      (i) => i.label.toLowerCase().includes(kw) || i.group.toLowerCase().includes(kw) || i.path.includes(kw),
    );
  }, [query]);

  const stores = useMemo(() => {
    const kw = query.trim().toLowerCase();
    const list = storesQuery.data ?? [];
    if (!kw) return list.slice(0, 5);
    return list.filter((s) => s.name.toLowerCase().includes(kw) || s.client_id.includes(kw));
  }, [query, storesQuery.data]);

  if (!open) return null;

  const trimmed = query.trim();

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#18181B]/35 pt-[14vh] px-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-[#E6E5E0] bg-white shadow-[0_24px_60px_-16px_rgba(24,24,27,0.28)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[#EFECE6] px-4 py-3">
          <Search className="h-4 w-4 text-[#8C877E]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="跳转页面、切换店铺，或输入订单号 / SKU 快速检索…"
            className="w-full bg-transparent text-[13px] text-[#18181B] placeholder:text-[#A8A29E] focus:outline-none"
          />
          <kbd className="rounded border border-[#E6E5E0] bg-[#F6F6F3] px-1.5 py-0.5 font-mono text-[10px] text-[#8C877E]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-3">
          {trimmed ? (
            <div>
              <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8C877E]">
                快速检索
              </div>
              <button
                type="button"
                onClick={() => {
                  navigate(`/orders?q=${encodeURIComponent(trimmed)}`);
                  onClose();
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-[#18181B] hover:bg-[#F6F6F3] cursor-pointer"
              >
                <span>
                  在「订单经营利润」中搜索 <strong className="font-mono">{trimmed}</strong>
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#8C877E]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  navigate(`/costs?q=${encodeURIComponent(trimmed)}`);
                  onClose();
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-[#18181B] hover:bg-[#F6F6F3] cursor-pointer"
              >
                <span>
                  在「SKU 采购成本」中搜索 <strong className="font-mono">{trimmed}</strong>
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#8C877E]" />
              </button>
            </div>
          ) : null}

          {stores.length > 0 ? (
            <div>
              <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8C877E]">
                快速切换店铺
              </div>
              {stores.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    try {
                      window.localStorage.setItem(SAVED_STORE_KEY, s.id);
                    } catch {
                      // ignore
                    }
                    navigate(`/orders?store_id=${encodeURIComponent(s.id)}`);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-[#18181B] hover:bg-[#F6F6F3] cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <StoreIcon className="h-3.5 w-3.5 text-[#8C877E]" />
                    <span className="font-medium">{s.name}</span>
                    <span className="font-mono text-[11px] text-[#8C877E]">#{s.client_id}</span>
                  </span>
                  <span className="text-[11px] text-[#8C877E]">进入订单 →</span>
                </button>
              ))}
            </div>
          ) : null}

          {navItems.length > 0 ? (
            <div>
              <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8C877E]">
                页面导航
              </div>
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      navigate(item.path);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-[#18181B] hover:bg-[#F6F6F3] cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5 text-[#57534E]" />
                      <span className="font-medium">{item.label}</span>
                    </span>
                    <span className="text-[11px] text-[#8C877E]">{item.group}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
