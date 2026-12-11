import { LogOut, Menu, Search, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { NAV_GROUPS } from '@/app/navigation';
import { useAuth } from '@/modules/auth/AuthContext';
import { Badge } from '@/shared/ui/Badge';
import { cn } from '@/shared/utils/cn';
import { CommandPalette } from './CommandPalette';

const ROLE_LABEL: Record<string, string> = {
  admin: '管理员',
  finance: '财务',
  viewer: '只读',
};

export function AppShell({ children }: { children: ReactNode }) {
  const { user, authEnabled, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const allItems = NAV_GROUPS.flatMap((g) => g.items);
  const currentItem = allItems.find((i) => location.pathname.startsWith(i.path));

  return (
    <div className="flex min-h-screen bg-[#F6F6F3] text-[#18181B]">
      {/* Desktop Warm-Paper Unified Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:border-r lg:border-[#E6E5E0]/90 lg:bg-[#F6F6F3]">
        <div className="flex h-14 items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#18181B] text-xs font-bold tracking-tight text-white">
              L
            </div>
            <div>
              <div className="text-[14px] font-semibold tracking-tight text-[#18181B] leading-tight">Lotmi</div>
              <div className="text-[10px] text-[#8C877E] leading-none mt-0.5">财税与经营工作室</div>
            </div>
          </div>
        </div>

        {/* Ctrl+K Quick Launcher */}
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="flex h-8 w-full items-center justify-between rounded-[7px] border border-[#E6E5E0] bg-white/80 px-2.5 text-xs text-[#8C877E] transition-colors hover:border-[#D6D3CD] hover:bg-white hover:text-[#18181B] cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <Search className="h-3.5 w-3.5" />
              <span>速查订单 / 店铺…</span>
            </span>
            <kbd className="rounded bg-[#F6F6F3] px-1.5 py-0.5 font-mono text-[10px] text-[#8C877E]">Ctrl K</kbd>
          </button>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-3">
          {NAV_GROUPS.map((group) => (
            <div key={group.key}>
              <div className="flex items-center justify-between px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8C877E]">
                <span>{group.title}</span>
                {group.extensible ? <span className="font-normal normal-case text-[#A8A29E]">可扩展</span> : null}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.key}
                      to={item.path}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center justify-between rounded-[8px] px-2.5 py-1.5 text-[13px] transition-all',
                          isActive
                            ? 'bg-white font-semibold text-[#18181B] shadow-[0_1px_2px_rgba(24,24,27,0.06)] ring-1 ring-[#E6E5E0]'
                            : 'font-medium text-[#57534E] hover:bg-[#EFECE6]/70 hover:text-[#18181B]',
                        )
                      }
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0 opacity-80" />
                        <span>{item.label}</span>
                      </span>
                      {item.phase && item.phase > 1 ? (
                        <span className="font-mono text-[10px] text-[#A8A29E]">P{item.phase}</span>
                      ) : null}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-[#E6E5E0] p-3">
          <div className="flex items-center justify-between gap-2 rounded-[8px] px-2 py-1.5">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#18181B]">{user?.display_name}</div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <Badge tone="neutral">{ROLE_LABEL[user?.role ?? 'viewer']}</Badge>
              </div>
            </div>
            {authEnabled ? (
              <button
                type="button"
                onClick={() => void logout()}
                title="退出登录"
                className="rounded-md p-1.5 text-[#8C877E] hover:bg-[#EFECE6] hover:text-[#18181B] cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : null}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Narrow / Mobile Header */}
        <header className="flex h-12 items-center justify-between border-b border-[#E6E5E0] bg-[#F6F6F3]/95 px-4 backdrop-blur-xs lg:hidden">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              className="rounded-md p-1 text-[#57534E] hover:bg-[#EFECE6] cursor-pointer"
              aria-label="打开导航菜单"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm font-semibold text-[#18181B]">Lotmi</span>
            {currentItem ? <span className="text-xs text-[#8C877E]">/ {currentItem.label}</span> : null}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="rounded-md border border-[#E6E5E0] bg-white p-1.5 text-[#57534E]"
              aria-label="全局速查"
            >
              <Search className="h-3.5 w-3.5" />
            </button>
            <select
              value={currentItem?.path ?? '/orders'}
              onChange={(e) => navigate(e.target.value)}
              className="h-8 rounded-md border border-[#E6E5E0] bg-white px-2 text-xs text-[#18181B]"
            >
              {allItems.map((i) => (
                <option key={i.key} value={i.path}>
                  {i.label}
                </option>
              ))}
            </select>
          </div>
        </header>

        {/* Mobile Drawer Overlay */}
        {mobileOpen ? (
          <div
            className="fixed inset-0 z-50 flex bg-[#18181B]/40 lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <div
              className="flex h-full w-64 flex-col bg-[#F6F6F3] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex h-12 items-center justify-between border-b border-[#E6E5E0] px-4">
                <span className="text-sm font-semibold text-[#18181B]">Lotmi 导航</span>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="rounded-md p-1 text-[#57534E] hover:bg-[#EFECE6]"
                  aria-label="关闭菜单"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-3">
                {NAV_GROUPS.map((group) => (
                  <div key={group.key}>
                    <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8C877E]">
                      {group.title}
                    </div>
                    <div className="space-y-0.5">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <NavLink
                            key={item.key}
                            to={item.path}
                            onClick={() => setMobileOpen(false)}
                            className={({ isActive }) =>
                              cn(
                                'flex items-center justify-between rounded-[8px] px-2.5 py-2 text-[13px]',
                                isActive
                                  ? 'bg-white font-semibold text-[#18181B] shadow-2xs ring-1 ring-[#E6E5E0]'
                                  : 'font-medium text-[#57534E] hover:bg-[#EFECE6]',
                              )
                            }
                          >
                            <span className="flex items-center gap-2">
                              <Icon className="h-4 w-4 shrink-0" />
                              <span>{item.label}</span>
                            </span>
                            {item.phase && item.phase > 1 ? (
                              <span className="font-mono text-[10px] text-[#A8A29E]">P{item.phase}</span>
                            ) : null}
                          </NavLink>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
            </div>
          </div>
        ) : null}

        <main className="lotmi-enter mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-7">{children}</main>
      </div>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </div>
  );
}
