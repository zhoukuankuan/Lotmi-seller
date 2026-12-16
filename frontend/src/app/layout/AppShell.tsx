import { Tooltip } from 'antd';
import { ChevronRight, Menu, PanelLeft, Search, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { NAV_GROUPS, SYSTEM_NAV_GROUP, type NavItem } from '@/app/navigation';
import { useAuth } from '@/modules/auth/AuthContext';
import { isRoleAllowed } from '@/modules/auth/permissions';
import { cn } from '@/shared/utils/cn';
import { CommandPalette } from './CommandPalette';
import { UserMenu } from './UserMenu';

const SIDEBAR_COLLAPSED_KEY = 'lotmi:sidebar_collapsed';

function SidebarLink({
  item,
  collapsed = false,
  onSelect,
}: {
  item: NavItem;
  collapsed?: boolean;
  onSelect?: () => void;
}) {
  const Icon = item.icon;
  const link = (
    <NavLink
      to={item.path}
      onClick={onSelect}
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
    <Tooltip title={item.label} placement="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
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

  const visibleNavGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((i) => isRoleAllowed(user?.role, i.allowedRoles)),
  })).filter((group) => group.items.length > 0);
  const visibleSystemItems = SYSTEM_NAV_GROUP.items.filter((i) => isRoleAllowed(user?.role, i.allowedRoles));
  const allGroups = [...visibleNavGroups, { ...SYSTEM_NAV_GROUP, items: visibleSystemItems }];
  const currentGroup = allGroups.find((g) => g.items.some((i) => location.pathname.startsWith(i.path)));
  const currentItem = currentGroup?.items.find((i) => location.pathname.startsWith(i.path));

  return (
    <div className="flex min-h-screen bg-canvas text-foreground">
      {/* Desktop Collapsible shadcn Sidebar */}
      <aside
        className={cn(
          'hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:shrink-0 lg:flex-col border-r border-border bg-background transition-[width] duration-200',
          collapsed ? 'lg:w-[60px]' : 'lg:w-[224px]',
        )}
      >
        <div
          className={cn(
            'flex h-13 items-center border-b border-border',
            collapsed ? 'justify-center px-2' : 'px-4',
          )}
        >
          {collapsed ? (
            <img src="/atlix-mark.svg?v=2" alt="Atlix" className="h-7 w-7 shrink-0 rounded-md select-none" />
          ) : (
            <img src="/atlix-logo.svg?v=2" alt="Atlix Seller Operating System" className="h-8 w-auto select-none" />
          )}
        </div>

        <nav className={cn('flex-1 overflow-y-auto py-3', collapsed ? 'px-2 space-y-3' : 'px-3 space-y-5')}>
          {visibleNavGroups.map((group) => (
            <div key={group.key}>
              {!collapsed ? (
                <div className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">{group.title}</div>
              ) : (
                <div className="mx-auto mb-1.5 h-px w-6 bg-border" />
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <SidebarLink key={item.key} item={item} collapsed={collapsed} />
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className={cn('pb-3 pt-1', collapsed ? 'px-2' : 'px-3')}>
          <UserMenu collapsed={collapsed} />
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
              <span className="truncate font-medium text-foreground">{currentItem?.label ?? 'Atlix'}</span>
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
                <img src="/atlix-logo.svg?v=2" alt="Atlix Seller Operating System" className="h-8 w-auto select-none" />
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
                {visibleNavGroups.map((group) => (
                  <div key={group.key}>
                    <div className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">{group.title}</div>
                    <div className="space-y-0.5">
                      {group.items.map((item) => (
                        <SidebarLink key={item.key} item={item} onSelect={() => setMobileOpen(false)} />
                      ))}
                    </div>
                  </div>
                ))}
              </nav>
              {visibleSystemItems.length > 0 ? (
                <div className="px-3 pb-3 pt-1">
                  <div className="mx-2 mb-2.5 h-px bg-border/70" />
                  <div className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">
                    {SYSTEM_NAV_GROUP.title}
                  </div>
                  <div className="space-y-0.5">
                    {visibleSystemItems.map((item) => (
                      <SidebarLink key={item.key} item={item} onSelect={() => setMobileOpen(false)} />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        <main className="lotmi-enter mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-7">{children}</main>
      </div>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </div>
  );
}
