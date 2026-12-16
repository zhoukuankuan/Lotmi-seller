import { ArrowRight, Search, Store as StoreIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  flattenNavItems,
  getVisibleNavGroups,
  getVisibleSystemItems,
  SYSTEM_NAV_GROUP,
} from '@/app/navigation';
import { useAuth } from '@/modules/auth/AuthContext';
import { useStores } from '@/shared/hooks/useStores';
import { getSavedStoreKey } from '@/shared/hooks/useUrlFilters';

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, permissions } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const storesQuery = useStores(open);
  const canSearchCosts = permissions.canAccessPath('/costs');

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
    const visibleGroups = getVisibleNavGroups(user?.role);
    const visibleSystem = getVisibleSystemItems(user?.role);
    const all = [
      ...flattenNavItems(visibleGroups),
      ...flattenNavItems(visibleSystem.length > 0 ? [{ ...SYSTEM_NAV_GROUP, items: visibleSystem }] : []),
    ];
    if (!kw) return all;
    return all.filter(
      (i) =>
        i.label.toLowerCase().includes(kw) ||
        i.groupTitle.toLowerCase().includes(kw) ||
        (i.parentLabel ? i.parentLabel.toLowerCase().includes(kw) : false) ||
        i.path.includes(kw),
    );
  }, [query, user?.role]);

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
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[14vh] px-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-border bg-background shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="跳转页面、切换店铺，或输入订单号 / SKU 检索…"
            className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-3">
          {trimmed ? (
            <div>
              <div className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">快速检索</div>
              <button
                type="button"
                onClick={() => {
                  navigate(`/orders?q=${encodeURIComponent(trimmed)}`);
                  onClose();
                }}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-muted cursor-pointer"
              >
                <span>
                  在「订单经营利润」中搜索 <strong className="font-mono-num">{trimmed}</strong>
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
              </button>
              {canSearchCosts ? (
                <button
                  type="button"
                  onClick={() => {
                    navigate(`/costs?q=${encodeURIComponent(trimmed)}`);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-muted cursor-pointer"
                >
                  <span>
                    在「SKU 成本」中搜索 <strong className="font-mono-num">{trimmed}</strong>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              ) : null}
            </div>
          ) : null}

          {stores.length > 0 ? (
            <div>
              <div className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">快速切换店铺</div>
              {stores.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    try {
                      window.localStorage.setItem(getSavedStoreKey(user?.id), s.id);
                    } catch {
                      // ignore
                    }
                    navigate(`/orders?store_id=${encodeURIComponent(s.id)}`);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-muted cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <StoreIcon className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="font-medium">{s.name}</span>
                    <span className="font-mono-num text-xs text-muted-foreground">#{s.client_id}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">进入订单 →</span>
                </button>
              ))}
            </div>
          ) : null}

          {navItems.length > 0 ? (
            <div>
              <div className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">页面导航</div>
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
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-[13px] text-foreground hover:bg-muted cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="font-medium">{item.label}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {item.parentLabel ? `${item.groupTitle} · ${item.parentLabel}` : item.groupTitle}
                    </span>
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
