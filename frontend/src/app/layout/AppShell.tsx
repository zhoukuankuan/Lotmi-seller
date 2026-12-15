import { Tooltip } from 'antd';
import { ChevronRight, LogOut, Menu, PanelLeft, Search, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { NAV_GROUPS } from '@/app/navigation';
import { useAuth } from '@/modules/auth/AuthContext';
import { Badge } from '@/shared/ui/Badge';
import { cn } from '@/shared/utils/cn';
import { CommandPalette } from './CommandPalette';

const SIDEBAR_COLLAPSED_KEY = 'lotmi:sidebar_collapsed';

export function AppShell({ children }: { children: ReactNode }) {
  const { user, authEnabled, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const location = useLocation();

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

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

  const currentGroup = NAV_GROUPS.find((g) => g.items.some((i) => location.pathname.startsWith(i.path)));
  const currentItem = currentGroup?.items.find((i) => location.pathname.startsWith(i.path));

  return (
    <div className="flex min-h-screen bg-canvas text-foreground">
      {/* Desktop Collapsible shadcn Sidebar */}
      <aside
        className={cn(
          'hidden lg:flex lg:shrink-0 lg:flex-col border-r border-border bg-background transition-[width] duration-200',
          collapsed ? 'lg:w-[60px]' : 'lg:w-[224px]',
        )}
      >
        <div
          className={cn(
            'flex h-13 items-center border-b border-border',
            collapsed ? 'justify-center px-2' : 'gap-2.5 px-4',
          )}
        >
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
            L
          </div>
          {!collapsed ? (
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight text-foreground leading-none">
                Lotmi
              </div>
              <div className="mt-1 truncate text-xs text-muted-foreground leading-none">多店铺利润控制台</div>
            </div>
          ) : null}
        </div>

        <nav className={cn('flex-1 overflow-y-auto py-3', collapsed ? 'px-2 space-y-3' : 'px-3 space-y-5')}>
          {NAV_GROUPS.map((group) => (
            <div key={group.key}>
              {!collapsed ? (
                <div className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">{group.title}</div>
              ) : (
                <div className="mx-auto mb-1.5 h-px w-6 bg-border" />
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const link = (
                    <NavLink
                      key={item.key}
                      to={item.path}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center rounded-md text-[13px] transition-colors',
                          collapsed ? 'justify-center h-9 w-full' : 'gap-2.5 px-2.5 py-2',
                          isActive
                            ? 'bg-muted font-semibold text-foreground'
                            : 'font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                        )
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {!collapsed ? <span className="truncate">{item.label}</span> : null}
                    </NavLink>
                  );

                  return collapsed ? (
                    <Tooltip key={item.key} title={item.label} placement="right">
                      {link}
                    </Tooltip>
                  ) : (
                    link
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-border p-2.5">
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              {authEnabled ? (
                <Tooltip title={`退出登录 (${user?.display_name ?? ''})`} placement="right">
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                    aria-label="退出登录"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                </Tooltip>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-foreground">{user?.display_name}</div>
                <div className="mt-0.5">
                  <Badge tone="neutral">{user?.role ?? 'viewer'}</Badge>
                </div>
              </div>
              {authEnabled ? (
                <Tooltip title="退出登录">
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                    aria-label="退出登录"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                </Tooltip>
              ) : null}
            </div>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Lightweight Top Bar */}
        <header className="sticky top-0 z-30 flex h-13 items-center justify-between gap-3 border-b border-border bg-background/95 px-4 backdrop-blur-xs sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            {/* Mobile menu trigger */}
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden cursor-pointer"
              aria-label="打开导航菜单"
            >
              <Menu className="h-4 w-4" />
            </button>
            {/* Desktop sidebar collapse trigger */}
            <button
              type="button"
              onClick={toggleCollapsed}
              className="hidden lg:inline-flex rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
              title={collapsed ? '展开侧栏' : '收起侧栏'}
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            <div className="h-4 w-px bg-border hidden sm:block" />
            <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
              {currentGroup ? (
                <>
                  <span className="hidden sm:inline text-muted-foreground">{currentGroup.title}</span>
                  <ChevronRight className="hidden sm:inline h-3.5 w-3.5 text-muted-foreground/70" />
                </>
              ) : null}
              <span className="truncate font-medium text-foreground">{currentItem?.label ?? 'Lotmi'}</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="flex h-8 items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">速查订单 / 店铺…</span>
              <kbd className="hidden sm:inline rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                Ctrl K
              </kbd>
            </button>
          </div>
        </header>

        {/* Mobile Drawer Overlay */}
        {mobileOpen ? (
          <div
            className="fixed inset-0 z-50 flex bg-black/40 lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <div
              className="flex h-full w-64 flex-col border-r border-border bg-background shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex h-13 items-center justify-between border-b border-border px-4">
                <div className="flex items-center gap-2">
                  <div className="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">
                    L
                  </div>
                  <span className="text-sm font-semibold text-foreground">Lotmi</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="关闭菜单"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
                {NAV_GROUPS.map((group) => (
                  <div key={group.key}>
                    <div className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">{group.title}</div>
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
                                'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px]',
                                isActive
                                  ? 'bg-muted font-semibold text-foreground'
                                  : 'font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                              )
                            }
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span>{item.label}</span>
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

        <main className="lotmi-enter mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-7">{children}</main>
      </div>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </div>
  );
}
