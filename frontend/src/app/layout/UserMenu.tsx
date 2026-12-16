import { Dropdown } from 'antd';
import { ChevronsUpDown, KeyRound, LogOut, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { cn } from '@/shared/utils/cn';
import { PasswordModal, ProfileModal } from './AccountModals';

const ROLE_LABEL: Record<string, string> = { admin: '管理员', finance: '财务', viewer: '只读' };

export function UserMenu({ collapsed }: { collapsed: boolean }) {
  const { user, authEnabled, logout } = useAuth();
  const [profileOpen, setProfileOpen] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();
  const isAdmin = user?.role === 'admin';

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
                    @{user?.username} · {ROLE_LABEL[user?.role ?? 'viewer']}
                  </div>
                </div>
              ),
            },
            { type: 'divider' },
            { key: 'profile', icon: <UserRound className="h-3.5 w-3.5" />, label: '个人资料' },
            { key: 'password', icon: <KeyRound className="h-3.5 w-3.5" />, label: '修改密码' },
            { type: 'divider' },
            { key: 'stores', icon: <RefreshCw className="h-3.5 w-3.5" />, label: '店铺与同步' },
            ...(isAdmin
              ? [{ key: 'users', icon: <ShieldCheck className="h-3.5 w-3.5" />, label: '账号与权限' }]
              : []),
            { type: 'divider' },
            { key: 'logout', icon: <LogOut className="h-3.5 w-3.5" />, label: '退出登录', danger: true },
          ],
          onClick: ({ key }) => {
            setMenuOpen(false);
            if (key === 'profile') setProfileOpen(true);
            if (key === 'password') setPwdOpen(true);
            if (key === 'stores') navigate('/stores');
            if (key === 'users') navigate('/users');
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
                  {user?.role ?? 'viewer'}
                </span>
              </span>
            ) : null}
          </span>
          {!collapsed ? <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : null}
        </button>
      </Dropdown>

      {profileOpen ? <ProfileModal open onClose={() => setProfileOpen(false)} /> : null}
      <PasswordModal open={pwdOpen} onClose={() => setPwdOpen(false)} />
    </>
  );
}
