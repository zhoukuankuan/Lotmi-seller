import { Layers, LogOut, Menu, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { NAV_GROUPS } from '@/app/navigation';
import { useAuth } from '@/modules/auth/AuthContext';
import { Badge } from '@/shared/ui/Badge';
import { cn } from '@/shared/utils/cn';

const ROLE_LABEL: Record<string, string> = {
  admin: '管理员',
  finance: '财务',
  viewer: '只读',
};

export function AppShell({ children }: { children: ReactNode }) {
  const { user, authEnabled, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const allItems = NAV_GROUPS.flatMap((g) => g.items);
  const currentItem = allItems.find((i) => location.pathname.startsWith(i.path));

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-56 lg:flex-col lg:border-r lg:border-slate-200/90 lg:bg-white">
        <div className="flex h-13 items-center gap-2 border-b border-slate-200/80 px-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-white">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-slate-900">Lotmi</div>
            <div className="text-[10px] text-slate-400 leading-none">多店铺利润工作台</div>
          </div>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.key}>
              <div className="flex items-center justify-between px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-slate-400">
                <span>{group.title}</span>
                {group.extensible ? <span className="text-[10px] font-normal text-slate-300">可扩展</span> : null}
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
                          'flex items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors',
                          isActive
                            ? 'bg-indigo-50/90 text-indigo-700'
                            : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900',
                        )
                      }
                    >
                      <span className="flex items-center gap-2">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </span>
                      {item.phase && item.phase > 1 ? (
                        <span className="text-[10px] text-slate-400">P{item.phase}</span>
                      ) : null}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-200/80 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-slate-800">{user?.display_name}</div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <Badge tone="blue">{ROLE_LABEL[user?.role ?? 'viewer']}</Badge>
              </div>
            </div>
            {authEnabled ? (
              <button
                type="button"
                onClick={() => void logout()}
                title="退出登录"
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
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
        <header className="flex h-12 items-center justify-between border-b border-slate-200 bg-white px-4 lg:hidden">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              className="rounded-md p-1 text-slate-600 hover:bg-slate-100 cursor-pointer"
              aria-label="打开导航菜单"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm font-semibold text-slate-900">Lotmi</span>
            {currentItem ? <span className="text-xs text-slate-400">/ {currentItem.label}</span> : null}
          </div>
          <select
            value={currentItem?.path ?? '/orders'}
            onChange={(e) => navigate(e.target.value)}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
          >
            {allItems.map((i) => (
              <option key={i.key} value={i.path}>
                {i.label}
              </option>
            ))}
          </select>
        </header>

        {/* Mobile Drawer Overlay */}
        {mobileOpen ? (
          <div
            className="fixed inset-0 z-50 flex bg-slate-900/40 lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <div
              className="flex h-full w-64 flex-col bg-white shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex h-12 items-center justify-between border-b border-slate-200 px-4">
                <span className="text-sm font-semibold text-slate-900">Lotmi 导航</span>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
                  aria-label="关闭菜单"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-3">
                {NAV_GROUPS.map((group) => (
                  <div key={group.key}>
                    <div className="px-2 pb-1 text-[11px] font-semibold text-slate-400">{group.title}</div>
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
                                'flex items-center justify-between rounded-md px-2.5 py-2 text-[13px] font-medium',
                                isActive
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'text-slate-600 hover:bg-slate-100',
                              )
                            }
                          >
                            <span className="flex items-center gap-2">
                              <Icon className="h-4 w-4 shrink-0" />
                              <span>{item.label}</span>
                            </span>
                            {item.phase && item.phase > 1 ? (
                              <span className="text-[10px] text-slate-400">P{item.phase}</span>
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

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
