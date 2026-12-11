import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Input, Select } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';

type FeeRuleItem = components['schemas']['FeeRuleResponse'];
type UserItem = components['schemas']['UserResponse'];

export function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canWriteRules = user?.role === 'admin' || user?.role === 'finance';
  const qc = useQueryClient();

  const [tab, setTab] = useState<'rules' | 'users'>('rules');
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

  const storesQuery = useQuery({
    queryKey: ['stores-select'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 200 } } });
      if (error) throw error;
      return data.items;
    },
  });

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

  const storeMap = new Map((storesQuery.data ?? []).map((s) => [s.id, s.name]));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-slate-900">费率规则与权限设置</h1>
        <p className="text-xs text-slate-500">
          管理可配置在途费率估算规则（修改后自动重算关联订单），以及管理员 / 财务 / 只读团队账号。
        </p>
      </div>

      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
        <div className="flex items-center gap-2">
          <Button variant={tab === 'rules' ? 'primary' : 'ghost'} size="sm" onClick={() => setTab('rules')}>
            可配置费率规则引擎
          </Button>
          {isAdmin ? (
            <Button variant={tab === 'users' ? 'primary' : 'ghost'} size="sm" onClick={() => setTab('users')}>
              用户与角色权限
            </Button>
          ) : null}
        </div>
        {tab === 'rules' && canWriteRules ? (
          <Button size="sm" onClick={openCreateRule}>
            <Plus className="h-3.5 w-3.5" />
            新增费率规则
          </Button>
        ) : null}
        {tab === 'users' && isAdmin ? (
          <Button size="sm" onClick={openCreateUser}>
            <Plus className="h-3.5 w-3.5" />
            新建成员账号
          </Button>
        ) : null}
      </div>

      {msg ? (
        <div className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-800">{msg}</div>
      ) : null}

      {tab === 'rules' ? (
        <Card className="divide-y divide-slate-100">
          {(rulesQuery.data ?? []).map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
              <div>
                <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                  <span>{r.name}</span>
                  <Badge tone="blue">{r.fee_type}</Badge>
                  <Badge tone="neutral">
                    {r.store_id ? `店铺：${storeMap.get(r.store_id) ?? r.store_id}` : '全局默认'}
                  </Badge>
                  <Badge tone={r.is_active ? 'emerald' : 'neutral'}>{r.is_active ? '启用' : '停用'}</Badge>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  模式：{r.calc_mode} · 数值：{r.rate_value} {r.calc_mode === 'fixed_per_unit' ? r.currency : '%'}
                  {r.min_per_unit || r.max_per_unit
                    ? `（单件限额 ${r.min_per_unit ?? '-'} ~ ${r.max_per_unit ?? '-'} ${r.currency}）`
                    : ''}
                  {r.note ? ` · ${r.note}` : ''}
                </div>
              </div>
              {canWriteRules ? (
                <div className="flex items-center gap-1.5">
                  <Button variant="ghost" size="sm" onClick={() => openEditRule(r)}>
                    <Pencil className="h-3.5 w-3.5" />
                    编辑
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => toggleRuleMutation.mutate({ id: r.id, isActive: r.is_active })}
                  >
                    {r.is_active ? '停用' : '启用'}
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </Card>
      ) : (
        <Card className="divide-y divide-slate-100">
          {(usersQuery.data ?? []).map((u) => (
            <div key={u.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
              <div>
                <div className="font-medium text-slate-900">{u.display_name}</div>
                <div className="font-mono text-[11px] text-slate-500">@{u.username}</div>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone="blue">{u.role}</Badge>
                <Badge tone={u.is_active ? 'emerald' : 'neutral'}>{u.is_active ? '正常' : '停用'}</Badge>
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
            </div>
          ))}
        </Card>
      )}

      {/* Create / Edit Fee Rule Modal */}
      <Modal
        open={ruleModal}
        title={editingRule ? `编辑费率规则 · ${editingRule.name}` : '新增费率估算规则'}
        onClose={() => setRuleModal(false)}
        widthClass="max-w-md"
      >
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveRuleMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">规则名称</label>
            <Input
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder="如：旗舰店跨境物流暂估"
              required
            />
          </div>
          {!editingRule ? (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">适用范围</label>
                <Select className="w-full" value={ruleStoreId} onChange={(e) => setRuleStoreId(e.target.value)}>
                  <option value="">全局默认</option>
                  {(storesQuery.data ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">费用分类</label>
                <Select className="w-full" value={feeType} onChange={(e) => setFeeType(e.target.value as any)}>
                  <option value="logistics">物流费 (logistics)</option>
                  <option value="commission">佣金 (commission)</option>
                  <option value="acquiring">收单费 (acquiring)</option>
                  <option value="electronic_service">电子服务费</option>
                  <option value="contract_conclusion">合同订立费</option>
                  <option value="other">其他费用</option>
                </Select>
              </div>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">计算模式</label>
              <Select className="w-full" value={calcMode} onChange={(e) => setCalcMode(e.target.value as any)}>
                <option value="fixed_per_unit">按件固定金额</option>
                <option value="percent">按销售额百分比 (%)</option>
                <option value="percent_with_clamp">百分比 + 单件上下限</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                数值（{calcMode === 'fixed_per_unit' ? ruleCurrency : '%'}）
              </label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={rateValue}
                onChange={(e) => setRateValue(e.target.value)}
                required
              />
            </div>
          </div>
          {calcMode === 'percent_with_clamp' ? (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">单件下限</label>
                <Input type="number" step="0.01" min="0" value={minUnit} onChange={(e) => setMinUnit(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">单件上限</label>
                <Input type="number" step="0.01" min="0" value={maxUnit} onChange={(e) => setMaxUnit(e.target.value)} />
              </div>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-2.5">
            {!editingRule ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">币种</label>
                <Select className="w-full" value={ruleCurrency} onChange={(e) => setRuleCurrency(e.target.value)}>
                  <option value="RUB">RUB</option>
                  <option value="CNY">CNY</option>
                </Select>
              </div>
            ) : null}
            <div className={editingRule ? 'col-span-2' : ''}>
              <label className="mb-1 block text-xs font-medium text-slate-700">备注</label>
              <Input value={ruleNote} onChange={(e) => setRuleNote(e.target.value)} placeholder="依据说明" />
            </div>
          </div>
          <Button type="submit" className="w-full" disabled={saveRuleMutation.isPending}>
            {editingRule ? '保存规则修改' : '保存费率规则'}
          </Button>
        </form>
      </Modal>

      {/* Create / Edit User Modal */}
      <Modal
        open={userModal}
        title={editingUser ? `编辑成员账号 · @${editingUser.username}` : '新建成员账号'}
        onClose={() => setUserModal(false)}
        widthClass="max-w-md"
      >
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveUserMutation.mutate();
          }}
          className="space-y-3"
        >
          {!editingUser ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">用户名</label>
              <Input value={username} onChange={(e) => setUsername(e.target.value)} required />
            </div>
          ) : null}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">显示名称</label>
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">角色</label>
            <Select className="w-full" value={role} onChange={(e) => setRole(e.target.value as any)}>
              <option value="finance">财务（维护成本、汇率、结算、记账）</option>
              <option value="viewer">只读（查看报表与导出）</option>
              <option value="admin">管理员（全部权限含店铺与账号）</option>
            </Select>
          </div>
          {editingUser ? (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={changePwd}
                onChange={(e) => setChangePwd(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              重置密码（勾选后留空即设为空密码）
            </label>
          ) : null}
          {!editingUser || changePwd ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">密码（可留空）</label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="可留空（无密码）"
              />
            </div>
          ) : null}
          <Button type="submit" className="w-full" disabled={saveUserMutation.isPending}>
            {editingUser ? '保存修改' : '创建账号'}
          </Button>
        </form>
      </Modal>
    </div>
  );
}
