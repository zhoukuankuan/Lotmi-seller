import { Dropdown, Tooltip } from 'antd';
import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { isPathActive, type NavGroup, type NavItem } from '@/app/navigation';
import { cn } from '@/shared/utils/cn';

const COLLAPSED_GROUPS_KEY = 'atlix:sidebar_collapsed_groups';

function readCollapsedGroups(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_GROUPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function writeCollapsedGroups(next: Record<string, boolean>) {
  try {
    window.localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function groupHasActiveRoute(group: NavGroup, pathname: string): boolean {
  return group.items.some(
    (item) =>
      isPathActive(pathname, item.path) ||
      Boolean(item.children?.some((child) => isPathActive(pathname, child.path))),
  );
}

export function SidebarLink({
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
          collapsed ? 'h-9 w-full justify-center' : 'gap-2.5 px-2.5 py-2',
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

function SidebarItemWithChildren({
  item,
  collapsed,
  isOpen,
  onToggle,
  onSelect,
}: {
  item: NavItem;
  collapsed: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onSelect?: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const Icon = item.icon;
  const children = item.children ?? [];
  const hasActiveChild = children.some((child) => isPathActive(location.pathname, child.path));

  if (collapsed) {
    return (
      <Dropdown
        trigger={['hover', 'click']}
        placement="rightTop"
        menu={{
          items: [
            {
              key: `${item.key}-header`,
              disabled: true,
              style: { cursor: 'default', opacity: 1 },
              label: <span className="text-xs font-medium text-muted-foreground">{item.label}</span>,
            },
            { type: 'divider' },
            ...children.map((child) => ({
              key: child.path,
              label: (
                <span
                  className={cn(
                    'text-[13px]',
                    isPathActive(location.pathname, child.path) ? 'font-semibold text-foreground' : 'text-foreground',
                  )}
                >
                  {child.label}
                </span>
              ),
            })),
          ],
          onClick: ({ key }) => {
            navigate(key);
            onSelect?.();
          },
        }}
      >
        <button
          type="button"
          aria-label={item.label}
          className={cn(
            'flex h-9 w-full items-center justify-center rounded-md transition-colors cursor-pointer',
            hasActiveChild
              ? 'bg-muted font-semibold text-foreground'
              : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
          )}
        >
          <Icon className="h-4 w-4 shrink-0" />
        </button>
      </Dropdown>
    );
  }

  const expanded = isOpen || hasActiveChild;

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-[13px] transition-colors cursor-pointer',
          hasActiveChild
            ? 'font-semibold text-foreground hover:bg-muted/60'
            : 'font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground',
        )}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Icon className="h-4 w-4 shrink-0" />
          <span className="truncate">{item.label}</span>
        </span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150',
            !expanded && '-rotate-90',
          )}
        />
      </button>

      {expanded ? (
        <div className="mt-0.5 ml-4 space-y-0.5 border-l border-border pl-2.5">
          {children.map((child) => (
            <NavLink
              key={child.key}
              to={child.path}
              onClick={onSelect}
              className={({ isActive }) =>
                cn(
                  'block truncate rounded-md px-2 py-1.5 text-[13px] transition-colors',
                  isActive
                    ? 'bg-muted font-semibold text-foreground'
                    : 'font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )
              }
            >
              {child.label}
            </NavLink>
          ))}
        </div>
      ) : null}
    </div>
  );
}

interface SidebarNavProps {
  groups: NavGroup[];
  collapsed?: boolean;
  onSelect?: () => void;
  className?: string;
}

export function SidebarNav({ groups, collapsed = false, onSelect, className }: SidebarNavProps) {
  const location = useLocation();
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => readCollapsedGroups());
  const [openParents, setOpenParents] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const activeGroup = groups.find((group) => groupHasActiveRoute(group, location.pathname));
    if (!activeGroup) return;
    setCollapsedGroups((prev) => {
      if (!prev[activeGroup.key]) return prev;
      const next = { ...prev };
      delete next[activeGroup.key];
      writeCollapsedGroups(next);
      return next;
    });
  }, [groups, location.pathname]);

  const toggleGroup = (groupKey: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupKey]: !prev[groupKey] };
      writeCollapsedGroups(next);
      return next;
    });
  };

  const toggleParent = (itemKey: string) => {
    setOpenParents((prev) => ({ ...prev, [itemKey]: !prev[itemKey] }));
  };

  return (
    <nav className={className}>
      {groups.map((group, idx) => {
        const hasActive = groupHasActiveRoute(group, location.pathname);
        const isOpen = collapsed || group.collapsible === false || !collapsedGroups[group.key] || hasActive;

        const showHeader = !(group.hideHeader && group.items.length === 1);

        return (
          <div key={group.key}>
            {!collapsed ? (
              showHeader ? (
                group.collapsible !== false ? (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    aria-expanded={isOpen}
                    className="mb-1 flex w-full items-center justify-between rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                  >
                    <span className="truncate">{group.title}</span>
                    <ChevronDown
                      className={cn(
                        'h-3.5 w-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150',
                        !isOpen && '-rotate-90',
                      )}
                    />
                  </button>
                ) : (
                  <div className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">{group.title}</div>
                )
              ) : null
            ) : idx > 0 ? (
              <div className="mx-auto mb-1.5 h-px w-6 bg-border" />
            ) : null}

            {isOpen ? (
              <div className="space-y-0.5">
                {group.items.map((item) =>
                  item.children && item.children.length > 0 ? (
                    <SidebarItemWithChildren
                      key={item.key}
                      item={item}
                      collapsed={collapsed}
                      isOpen={Boolean(openParents[item.key])}
                      onToggle={() => toggleParent(item.key)}
                      onSelect={onSelect}
                    />
                  ) : (
                    <SidebarLink key={item.key} item={item} collapsed={collapsed} onSelect={onSelect} />
                  ),
                )}
              </div>
            ) : null}
          </div>
        );
      })}
    </nav>
  );
}
