import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Pencil, Plus } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useStores } from '@/shared/hooks/useStores';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { Tabs } from '@/shared/ui/Tabs';
import { FeeRuleModal, UserEditModal } from './components/SettingsModals';

type FeeRuleItem = components['schemas']['FeeRuleResponse'];
type UserItem = components['schemas']['UserResponse'];

export function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canWriteRules = user?.role === 'admin' || user?.role === 'finance';
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();

  const rawTab = get('tab', 'rules');
  const tab: 'rules' | 'users' = isAdmin && rawTab === 'users' ? 'users' : 'rules';
  const [msg, setMsg] = useState<string | null>(null);

  // Fee Rule Create/Edit Modal state
  const [ruleModal, setRuleModal] = useState(false);
  const [editingRule, setEditingRule] = useState<FeeRuleItem | null>(null);
  const [ruleStoreId, setRuleStoreId] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [feeType, setFeeType] = useState<
    'commission' | 'acquiring' | 'electronic_service' | 'contract_conclusion' | 'logistics' | 'other'
  >('logistics');
  const [calcMode, setCalcMode] = useState<'percent' | 'fixed_per_unit' | 'percent_with_clamp'>('fixed_per_unit');
  const [rateValue, setRateValue] = useState('');
  const [minUnit, setMinUnit] = useState('');
  const [maxUnit, setMaxUnit] = useState('');
  const [ruleCurrency, setRuleCurrency] = useState('RUB');
  const [ruleNote, setRuleNote] = useState('');

  // User Create/Edit Modal state
  const [userModal, setUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<UserItem | null>(null);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [changePwd, setChangePwd] = useState(false);
  const [role, setRole] = useState<'admin' | 'finance' | 'viewer'>('finance');

  const storesQuery = useStores();
  const stores = useMemo(() => storesQuery.data ?? [], [storesQuery.data]);
  const storeMap = useMemo(() => new Map(stores.map((s) => [s.id, s.name])), [stores]);

  const rulesQuery = useQuery({
    queryKey: ['fee-rules'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/fee-rules');
      if (error) throw error;
      return data;
    },
  });

  const usersQuery = useQuery({
    queryKey: ['users'],
    enabled: isAdmin && tab === 'users',
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/users');
      if (error) throw error;
      return data.items;
    },
  });

  const openCreateRule = () => {
    setEditingRule(null);
    setRuleStoreId('');
    setRuleName('');
    setFeeType('logistics');
    setCalcMode('fixed_per_unit');
    setRateValue('');
    setMinUnit('');
    setMaxUnit('');
    setRuleCurrency('RUB');
    setRuleNote('');
    setRuleModal(true);
  };

  const openEditRule = (r: FeeRuleItem) => {
    setEditingRule(r);
    setRuleStoreId(r.store_id || '');
    setRuleName(r.name);
    setFeeType(r.fee_type);
    setCalcMode(r.calc_mode);
    setRateValue(r.rate_value);
    setMinUnit(r.min_per_unit || '');
    setMaxUnit(r.max_per_unit || '');
    setRuleCurrency(r.currency);
    setRuleNote(r.note || '');
    setRuleModal(true);
  };

  const saveRuleMutation = useMutation({
    mutationFn: async () => {
      if (editingRule) {
        const { error } = await apiClient.PATCH('/api/fee-rules/{rule_id}', {
          params: { path: { rule_id: editingRule.id } },
          body: {
            name: ruleName.trim(),
            calc_mode: calcMode,
            rate_value: rateValue.trim(),
            min_per_unit: minUnit.trim() || null,
            max_per_unit: maxUnit.trim() || null,
            note: ruleNote.trim() || null,
          },
        });
        if (error) throw error;
        return;
      }
      const { error } = await apiClient.POST('/api/fee-rules', {
        body: {
          store_id: ruleStoreId || null,
          name: ruleName.trim(),
          fee_type: feeType,
          calc_mode: calcMode,
          rate_value: rateValue.trim(),
          min_per_unit: minUnit.trim() || null,
          max_per_unit: maxUnit.trim() || null,
          currency: ruleCurrency.toUpperCase(),
          effective_from: '2024-01-01',
          note: ruleNote.trim() || null,
        },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setRuleModal(false);
      setMsg(editingRule ? '费率规则已更新，关联订单已自动重算。' : '费率规则已创建，关联订单已自动重算。');
      void qc.invalidateQueries({ queryKey: ['fee-rules'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) => setMsg(extractErrorMessage(err, '保存费率规则失败')),
  });

  const toggleRuleMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const { error } = await apiClient.PATCH('/api/fee-rules/{rule_id}', {
        params: { path: { rule_id: id } },
        body: { is_active: !isActive },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['fee-rules'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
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

  const openEditUser = (u: UserItem) => {
    setEditingUser(u);
    setUsername(u.username);
    setDisplayName(u.display_name);
    setPassword('');
    setChangePwd(false);
    setRole(u.role);
    setUserModal(true);
  };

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

  const ruleColumns = useMemo<ColumnDef<FeeRuleItem>[]>(
    () => [
      {
        header: '规则名称',
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.name}</div>
            {row.original.note ? <div className="mt-0.5 text-xs text-muted-foreground">{row.original.note}</div> : null}
          </div>
        ),
      },
      {
        header: '费用分类',
        cell: ({ row }) => <Badge tone="blue">{row.original.fee_type}</Badge>,
      },
      {
        header: '适用范围',
        cell: ({ row }) => (
          <Badge tone="neutral">
            {row.original.store_id ? storeMap.get(row.original.store_id) ?? row.original.store_id : '全局默认'}
          </Badge>
        ),
      },
      {
        header: '计费规则',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="font-mono-num text-[13px] text-foreground">
              <span>{r.calc_mode} · </span>
              <span className="font-semibold">
                {r.rate_value} {r.calc_mode === 'fixed_per_unit' ? r.currency : '%'}
              </span>
              {r.min_per_unit || r.max_per_unit ? (
                <div className="text-xs text-muted-foreground">
                  限额 {r.min_per_unit ?? '-'} ~ {r.max_per_unit ?? '-'} {r.currency}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        header: '状态',
        cell: ({ row }) => (
          <Badge tone={row.original.is_active ? 'emerald' : 'neutral'}>
            {row.original.is_active ? '启用' : '停用'}
          </Badge>
        ),
      },
      {
        header: () => <div className="text-right">操作</div>,
        id: 'actions',
        cell: ({ row }) =>
          canWriteRules ? (
            <div className="flex items-center justify-end gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => openEditRule(row.original)}>
                <Pencil className="h-3.5 w-3.5" />
                编辑
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => toggleRuleMutation.mutate({ id: row.original.id, isActive: row.original.is_active })}
              >
                {row.original.is_active ? '停用' : '启用'}
              </Button>
            </div>
          ) : null,
      },
    ],
    [canWriteRules, storeMap, toggleRuleMutation],
  );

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
    [toggleUserMutation, user?.id],
  );

  return (
    <PageLayout
      title="费率与权限"
      actions={
        tab === 'rules' && canWriteRules ? (
          <Button onClick={openCreateRule}>
            <Plus className="h-3.5 w-3.5" />
            新增费率
          </Button>
        ) : tab === 'users' && isAdmin ? (
          <Button onClick={openCreateUser}>
            <Plus className="h-3.5 w-3.5" />
            新增账号
          </Button>
        ) : null
      }
    >
      <div className="flex items-center justify-between">
        <Tabs
          value={tab}
          onChange={(v) => set({ tab: v === 'rules' ? null : v })}
          options={[
            { label: '费率规则', value: 'rules' },
            ...(isAdmin ? [{ label: '团队账号', value: 'users' as const }] : []),
          ]}
        />
      </div>

      {msg ? <NoticeBanner tone="neutral">{msg}</NoticeBanner> : null}

      {tab === 'rules' ? (
        <DataTable
          columns={ruleColumns}
          data={rulesQuery.data ?? []}
          loading={rulesQuery.isLoading}
          emptyText="尚未配置估算费率规则"
        />
      ) : (
        <DataTable
          columns={userColumns}
          data={usersQuery.data ?? []}
          loading={usersQuery.isLoading}
          emptyText="暂无团队账号"
        />
      )}

      <FeeRuleModal
        open={ruleModal}
        editingRule={editingRule}
        stores={stores}
        ruleStoreId={ruleStoreId}
        ruleName={ruleName}
        feeType={feeType}
        calcMode={calcMode}
        rateValue={rateValue}
        minUnit={minUnit}
        maxUnit={maxUnit}
        ruleCurrency={ruleCurrency}
        ruleNote={ruleNote}
        saving={saveRuleMutation.isPending}
        onStoreIdChange={setRuleStoreId}
        onNameChange={setRuleName}
        onFeeTypeChange={setFeeType}
        onCalcModeChange={setCalcMode}
        onRateValueChange={setRateValue}
        onMinUnitChange={setMinUnit}
        onMaxUnitChange={setMaxUnit}
        onCurrencyChange={setRuleCurrency}
        onNoteChange={setRuleNote}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          saveRuleMutation.mutate();
        }}
        onClose={() => setRuleModal(false)}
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
