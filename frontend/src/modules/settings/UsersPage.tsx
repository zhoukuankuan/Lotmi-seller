import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Pencil, Plus } from 'lucide-react';
import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { UserEditModal } from './components/SettingsModals';

type UserItem = components['schemas']['UserResponse'];

export function UsersPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const qc = useQueryClient();

  const [msg, setMsg] = useState<string | null>(null);
  const [userModal, setUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<UserItem | null>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [changePwd, setChangePwd] = useState(false);
  const [role, setRole] = useState<'admin' | 'finance' | 'viewer'>('finance');

  const usersQuery = useQuery({
    queryKey: ['users'],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/users');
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
    setRole('finance');
    setUserModal(true);
  };

  const openEditUser = useCallback((u: UserItem) => {
    setEditingUser(u);
    setUsername(u.username);
    setDisplayName(u.display_name);
    setPassword('');
    setChangePwd(false);
    setRole(u.role);
    setUserModal(true);
  }, []);

  const saveUserMutation = useMutation({
    mutationFn: async () => {
      if (editingUser) {
        const { error } = await apiClient.PATCH('/api/users/{user_id}', {
          params: { path: { user_id: editingUser.id } },
          body: {
            display_name: displayName.trim(),
            role,
            password: changePwd ? password : null,
          },
        });
        if (error) throw error;
        return;
      }
      const { error } = await apiClient.POST('/api/users', {
        body: { username: username.trim(), display_name: displayName.trim(), password, role },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setUserModal(false);
      setMsg(editingUser ? '账号信息已更新。' : '账号已创建。');
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setMsg(extractErrorMessage(err, '保存账号失败')),
  });

  const toggleUserMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const { error } = await apiClient.PATCH('/api/users/{user_id}', {
        params: { path: { user_id: id } },
        body: { is_active: !isActive },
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
        cell: ({ row }) => <Badge tone="blue">{row.original.role}</Badge>,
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
    [openEditUser, toggleUserMutation, user?.id],
  );

  if (!isAdmin) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <PageLayout
      title="账号与权限"
      actions={
        <Button onClick={openCreateUser}>
          <Plus className="h-3.5 w-3.5" />
          新增账号
        </Button>
      }
    >
      {msg ? <NoticeBanner tone="neutral">{msg}</NoticeBanner> : null}

      <DataTable
        columns={userColumns}
        data={usersQuery.data ?? []}
        loading={usersQuery.isLoading}
        emptyText="暂无团队账号"
      />

      <UserEditModal
        open={userModal}
        editingUser={editingUser}
        username={username}
        displayName={displayName}
        role={role}
        changePwd={changePwd}
        password={password}
        saving={saveUserMutation.isPending}
        onUsernameChange={setUsername}
        onDisplayNameChange={setDisplayName}
        onRoleChange={setRole}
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
