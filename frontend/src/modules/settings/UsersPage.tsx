import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Select as AntSelect } from 'antd';
import dayjs from 'dayjs';
import { Pencil, Plus, Search } from 'lucide-react';
import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { ROLE_BADGE_TONES, ROLE_LABELS, type UserRole } from '@/modules/auth/permissions';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useStores } from '@/shared/hooks/useStores';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { FilterBar, NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { Tabs } from '@/shared/ui/Tabs';
import { LoginLogsPanel } from './components/LoginLogsPanel';
import { UserEditModal } from './components/SettingsModals';

type UserItem = components['schemas']['UserResponse'];

export function UsersPage() {
  const { user, permissions, refetch: refetchAuth } = useAuth();
  const isAdmin = permissions.canManageUsers;
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();

  const tab = get('tab') === 'logs' ? 'logs' : 'accounts';
  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState<'' | UserRole>('');

  const [msg, setMsg] = useState<string | null>(null);
  const [userModal, setUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<UserItem | null>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [changePwd, setChangePwd] = useState(false);
  const [role, setRole] = useState<UserRole>('operator');
  const [scopeAllStores, setScopeAllStores] = useState(false);
  const [storeIds, setStoreIds] = useState<string[]>([]);
  const [defaultStoreId, setDefaultStoreId] = useState('');

  const storesQuery = useStores(isAdmin);
  const stores = useMemo(() => storesQuery.data ?? [], [storesQuery.data]);
  const storeMap = useMemo(() => new Map(stores.map((s) => [s.id, s.name])), [stores]);

  const usersQuery = useQuery({
    queryKey: ['users', q, roleFilter],
    enabled: isAdmin && tab === 'accounts',
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/users', {
        params: {
          query: {
            q: q.trim() || undefined,
            role: roleFilter || undefined,
            page_size: 100,
          },
        },
      });
      if (error) throw error;
      return data.items;
    },
  });

  const openCreateUser = () => {
    setEditingUser(null);
    setUsername('');
    setDisplayName('');
    setPassword('');
    setChangePwd(true);
    setRole('operator');
    setScopeAllStores(false);
    setStoreIds([]);
    setDefaultStoreId('');
    setUserModal(true);
  };

  const openEditUser = useCallback((u: UserItem) => {
    setEditingUser(u);
    setUsername(u.username);
    setDisplayName(u.display_name);
    setPassword('');
    setChangePwd(false);
    setRole(u.role);
    setScopeAllStores(u.scope_all_stores);
    setStoreIds(u.store_ids ?? []);
    setDefaultStoreId(u.default_store_id ?? '');
    setUserModal(true);
  }, []);

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    if (nextRole === 'admin') {
      setScopeAllStores(true);
      setStoreIds([]);
    } else if (nextRole === 'operator') {
      setScopeAllStores(false);
    } else {
      setScopeAllStores(true);
    }
  };

  const saveUserMutation = useMutation({
    mutationFn: async () => {
      const effScopeAll = role === 'admin' ? true : role === 'operator' ? false : scopeAllStores;
      const effStoreIds = effScopeAll ? [] : storeIds;
      const effDefault = defaultStoreId || null;

      if (editingUser) {
        const { error } = await apiClient.PATCH('/api/users/{user_id}', {
          params: { path: { user_id: editingUser.id } },
          body: {
            display_name: displayName.trim(),
            role,
            scope_all_stores: effScopeAll,
            store_ids: effStoreIds,
            default_store_id: effDefault,
            clear_default_store: !effDefault,
            password: changePwd ? password : null,
          },
        });
        if (error) throw error;
        return;
      }
      const { error } = await apiClient.POST('/api/users', {
        body: {
          username: username.trim(),
          display_name: displayName.trim(),
          password,
          role,
          scope_all_stores: effScopeAll,
          store_ids: effStoreIds,
          default_store_id: effDefault,
        },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setUserModal(false);
      setMsg(editingUser ? '账号信息已更新。' : '账号已创建。');
      void qc.invalidateQueries({ queryKey: ['users'] });
      if (editingUser?.id === user?.id) {
        void refetchAuth();
      }
    },
    onError: (err) => setMsg(extractErrorMessage(err, '保存账号失败')),
  });

  const toggleUserMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const { error } = await apiClient.PATCH('/api/users/{user_id}', {
        params: { path: { user_id: id } },
        body: { is_active: !isActive, clear_default_store: false },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setMsg('账号状态已更新。');
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setMsg(extractErrorMessage(err, '更新账号状态失败')),
  });

  const userColumns = useMemo<ColumnDef<UserItem>[]>(
    () => [
      {
        header: '成员',
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.display_name}</div>
            <div className="font-mono-num text-xs text-muted-foreground">@{row.original.username}</div>
          </div>
        ),
      },
      {
        header: '角色',
        cell: ({ row }) => (
          <Badge tone={ROLE_BADGE_TONES[row.original.role]}>{ROLE_LABELS[row.original.role]}</Badge>
        ),
      },
      {
        header: '授权店铺',
        cell: ({ row }) => {
          const u = row.original;
          if (u.scope_all_stores) {
            return <Badge tone="neutral">全部店铺</Badge>;
          }
          const ids = u.store_ids ?? [];
          if (ids.length === 0) {
            return <Badge tone="amber">未绑定店铺</Badge>;
          }
          return (
            <div className="flex flex-wrap gap-1">
              {ids.map((sid) => (
                <Badge key={sid} tone="neutral">
                  {storeMap.get(sid) ?? sid}
                </Badge>
              ))}
            </div>
          );
        },
      },
      {
        header: '默认店铺',
        cell: ({ row }) => {
          const dsid = row.original.default_store_id;
          return dsid ? (
            <span className="text-[13px] font-medium text-foreground">{storeMap.get(dsid) ?? dsid}</span>
          ) : (
            <span className="text-xs text-muted-foreground">自动选首店</span>
          );
        },
      },
      {
        header: '最后登录',
        cell: ({ row }) => (
          <span className="font-mono-num text-xs text-muted-foreground">
            {row.original.last_login_at ? dayjs(row.original.last_login_at).format('MM-DD HH:mm') : '未登录'}
          </span>
        ),
      },
      {
        header: '状态',
        cell: ({ row }) => (
          <Badge tone={row.original.is_active ? 'emerald' : 'neutral'}>
            {row.original.is_active ? '正常' : '停用'}
          </Badge>
        ),
      },
      {
        header: () => <div className="text-right">操作</div>,
        id: 'actions',
        cell: ({ row }) => {
          const u = row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => openEditUser(u)}>
                <Pencil className="h-3.5 w-3.5" />
                编辑
              </Button>
              {u.id !== user?.id ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={toggleUserMutation.isPending}
                  onClick={() => toggleUserMutation.mutate({ id: u.id, isActive: u.is_active })}
                >
                  {u.is_active ? '停用' : '启用'}
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [openEditUser, storeMap, toggleUserMutation, user?.id],
  );

  if (!isAdmin) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <PageLayout
      title="账号与权限"
      actions={
        tab === 'accounts' ? (
          <Button onClick={openCreateUser}>
            <Plus className="h-3.5 w-3.5" />
            新增账号
          </Button>
        ) : null
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onChange={(v) => set({ tab: v === 'accounts' ? null : v })}
          options={[
            { label: '账号管理', value: 'accounts' },
            { label: '登录日志', value: 'logs' },
          ]}
        />
      </div>

      {msg ? <NoticeBanner tone="neutral">{msg}</NoticeBanner> : null}

      {tab === 'logs' ? (
        <LoginLogsPanel />
      ) : (
        <>
          <FilterBar>
            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="搜索用户名 / 名称"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <AntSelect
              value={roleFilter}
              onChange={(v) => setRoleFilter(v as '' | UserRole)}
              style={{ width: 148 }}
              options={[
                { value: '', label: '全部角色' },
                { value: 'admin', label: ROLE_LABELS.admin },
                { value: 'operator', label: ROLE_LABELS.operator },
                { value: 'finance', label: ROLE_LABELS.finance },
                { value: 'viewer', label: ROLE_LABELS.viewer },
              ]}
            />
          </FilterBar>

          <DataTable
            columns={userColumns}
            data={usersQuery.data ?? []}
            loading={usersQuery.isLoading}
            emptyText="暂无团队账号"
          />
        </>
      )}

      <UserEditModal
        open={userModal}
        editingUser={editingUser}
        stores={stores}
        username={username}
        displayName={displayName}
        role={role}
        scopeAllStores={scopeAllStores}
        storeIds={storeIds}
        defaultStoreId={defaultStoreId}
        changePwd={changePwd}
        password={password}
        saving={saveUserMutation.isPending}
        onUsernameChange={setUsername}
        onDisplayNameChange={setDisplayName}
        onRoleChange={handleRoleChange}
        onScopeAllChange={setScopeAllStores}
        onStoreIdsChange={setStoreIds}
        onDefaultStoreIdChange={setDefaultStoreId}
        onChangePwdChange={setChangePwd}
        onPasswordChange={setPassword}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          saveUserMutation.mutate();
        }}
        onClose={() => setUserModal(false)}
      />
    </PageLayout>
  );
}
