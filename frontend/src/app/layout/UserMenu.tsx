import { Dropdown } from 'antd';
import { ChevronsUpDown, LogOut, RefreshCw, ShieldCheck, UserCog } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { ROLE_LABELS } from '@/modules/auth/permissions';
import { cn } from '@/shared/utils/cn';
import { AccountSettingsModal } from './AccountModals';

export function UserMenu({ collapsed }: { collapsed: boolean }) {
  const { user, authEnabled, permissions, logout } = useAuth();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();
  const roleLabel = user ? ROLE_LABELS[user.role] : ROLE_LABELS.viewer;

  const initial = (user?.display_name || user?.username || 'U').slice(0, 1).toUpperCase();
  const avatar = (
    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-background text-xs font-semibold text-foreground">
      {initial}
    </div>
  );

  if (!authEnabled) {
    return collapsed ? (
      <div className="flex justify-center pt-1">{avatar}</div>
    ) : (
      <div className="flex items-center gap-2.5 rounded-lg bg-muted/55 px-2.5 py-2">
        {avatar}
        <div className="min-w-0 truncate text-[13px] font-medium text-foreground">{user?.display_name}</div>
      </div>
    );
  }

  const systemMenuItems = [
    ...(permissions.canManageStores
      ? [{ key: 'stores', icon: <RefreshCw className="h-3.5 w-3.5" />, label: '店铺与同步' }]
      : []),
    ...(permissions.canManageUsers
      ? [{ key: 'users', icon: <ShieldCheck className="h-3.5 w-3.5" />, label: '账号与权限' }]
      : []),
  ];

  return (
    <>
      <Dropdown
        trigger={['click']}
        placement="topLeft"
        open={menuOpen}
        onOpenChange={setMenuOpen}
        menu={{
          items: [
            {
              key: 'head',
              disabled: true,
              style: { cursor: 'default', opacity: 1 },
              label: (
                <div className="py-0.5">
                  <div className="text-[13px] font-semibold text-foreground">{user?.display_name}</div>
                  <div className="text-xs text-muted-foreground">
                    @{user?.username} · {roleLabel}
                  </div>
                </div>
              ),
            },
            { type: 'divider' },
            ...systemMenuItems,
            { key: 'account', icon: <UserCog className="h-3.5 w-3.5" />, label: '个人设置' },
            { type: 'divider' },
            { key: 'logout', icon: <LogOut className="h-3.5 w-3.5" />, label: '退出登录', danger: true },
          ],
          onClick: ({ key }) => {
            setMenuOpen(false);
            if (key === 'stores') navigate('/stores');
            if (key === 'users') navigate('/users');
            if (key === 'account') setSettingsOpen(true);
            if (key === 'logout') void logout();
          },
        }}
      >
        <button
          type="button"
          aria-label="账号菜单"
          className={cn(
            'flex w-full items-center rounded-lg text-left transition-colors cursor-pointer',
            collapsed
              ? 'justify-center py-1.5 hover:bg-muted'
              : 'justify-between gap-2 bg-muted/55 px-2.5 py-2 hover:bg-muted',
          )}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {avatar}
            {!collapsed ? (
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium leading-tight text-foreground">
                  {user?.display_name}
                </span>
                <span className="mt-0.5 block truncate text-xs leading-none text-muted-foreground">
                  {roleLabel}
                </span>
              </span>
            ) : null}
          </span>
          {!collapsed ? <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : null}
        </button>
      </Dropdown>

      {settingsOpen ? <AccountSettingsModal open onClose={() => setSettingsOpen(false)} /> : null}
    </>
  );
}
