import { Select as AntSelect } from 'antd';
import type { FormEvent } from 'react';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, type UserRole } from '@/modules/auth/permissions';
import type { components } from '@/shared/api/schema';
import { Button } from '@/shared/ui/Button';
import { Input, Select } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';

type FeeRuleItem = components['schemas']['FeeRuleResponse'];
type UserItem = components['schemas']['UserResponse'];

export function FeeRuleModal({
  open,
  editingRule,
  stores,
  allowGlobal = true,
  ruleStoreId,
  ruleName,
  feeType,
  calcMode,
  rateValue,
  minUnit,
  maxUnit,
  ruleCurrency,
  ruleNote,
  saving,
  error,
  onStoreIdChange,
  onNameChange,
  onFeeTypeChange,
  onCalcModeChange,
  onRateValueChange,
  onMinUnitChange,
  onMaxUnitChange,
  onCurrencyChange,
  onNoteChange,
  onSubmit,
  onClose,
}: {
  open: boolean;
  editingRule: FeeRuleItem | null;
  stores: Array<{ id: string; name: string }>;
  allowGlobal?: boolean;
  ruleStoreId: string;
  ruleName: string;
  feeType: 'commission' | 'acquiring' | 'electronic_service' | 'contract_conclusion' | 'logistics' | 'other';
  calcMode: 'percent' | 'fixed_per_unit' | 'percent_with_clamp';
  rateValue: string;
  minUnit: string;
  maxUnit: string;
  ruleCurrency: string;
  ruleNote: string;
  saving: boolean;
  error?: string | null;
  onStoreIdChange: (v: string) => void;
  onNameChange: (v: string) => void;
  onFeeTypeChange: (
    v: 'commission' | 'acquiring' | 'electronic_service' | 'contract_conclusion' | 'logistics' | 'other',
  ) => void;
  onCalcModeChange: (v: 'percent' | 'fixed_per_unit' | 'percent_with_clamp') => void;
  onRateValueChange: (v: string) => void;
  onMinUnitChange: (v: string) => void;
  onMaxUnitChange: (v: string) => void;
  onCurrencyChange: (v: string) => void;
  onNoteChange: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      title={editingRule ? `编辑费率 · ${editingRule.name}` : '新增费率'}
      onClose={onClose}
      widthClass="max-w-md"
    >
      <form onSubmit={onSubmit} className="space-y-3.5">
        {error ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        ) : null}
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">规则名称</label>
          <Input
            value={ruleName}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="如：旗舰店跨境物流暂估"
            required
          />
        </div>

        {!editingRule ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">适用范围</label>
              <Select className="w-full" value={ruleStoreId} onChange={(e) => onStoreIdChange(e.target.value)}>
                {allowGlobal ? <option value="">全局默认</option> : null}
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">费用分类</label>
              <Select className="w-full" value={feeType} onChange={(e) => onFeeTypeChange(e.target.value as any)}>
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

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">计算模式</label>
            <Select className="w-full" value={calcMode} onChange={(e) => onCalcModeChange(e.target.value as any)}>
              <option value="fixed_per_unit">按件固定金额</option>
              <option value="percent">按销售额百分比 (%)</option>
              <option value="percent_with_clamp">百分比 + 单件上下限</option>
            </Select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">
              数值（{calcMode === 'fixed_per_unit' ? ruleCurrency : '%'}）
            </label>
            <Input
              type="number"
              step="any"
              min="0"
              value={rateValue}
              onChange={(e) => onRateValueChange(e.target.value)}
              required
            />
          </div>
        </div>

        {calcMode === 'percent_with_clamp' ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">单件下限</label>
              <Input type="number" step="any" min="0" value={minUnit} onChange={(e) => onMinUnitChange(e.target.value)} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">单件上限</label>
              <Input type="number" step="any" min="0" value={maxUnit} onChange={(e) => onMaxUnitChange(e.target.value)} />
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          {!editingRule ? (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">币种</label>
              <Select className="w-full" value={ruleCurrency} onChange={(e) => onCurrencyChange(e.target.value)}>
                <option value="RUB">RUB</option>
                <option value="CNY">CNY</option>
              </Select>
            </div>
          ) : null}
          <div className={editingRule ? 'col-span-2' : ''}>
            <label className="mb-1.5 block text-xs font-medium text-foreground">备注</label>
            <Input value={ruleNote} onChange={(e) => onNoteChange(e.target.value)} placeholder="依据说明" />
          </div>
        </div>

        <Button type="submit" className="w-full" disabled={saving}>
          {editingRule ? '保存规则修改' : '保存费率规则'}
        </Button>
      </form>
    </Modal>
  );
}

export function UserEditModal({
  open,
  editingUser,
  stores,
  username,
  displayName,
  role,
  scopeAllStores,
  storeIds,
  defaultStoreId,
  changePwd,
  password,
  saving,
  onUsernameChange,
  onDisplayNameChange,
  onRoleChange,
  onScopeAllChange,
  onStoreIdsChange,
  onDefaultStoreIdChange,
  onChangePwdChange,
  onPasswordChange,
  onSubmit,
  onClose,
}: {
  open: boolean;
  editingUser: UserItem | null;
  stores: Array<{ id: string; name: string }>;
  username: string;
  displayName: string;
  role: UserRole;
  scopeAllStores: boolean;
  storeIds: string[];
  defaultStoreId: string;
  changePwd: boolean;
  password: string;
  saving: boolean;
  onUsernameChange: (v: string) => void;
  onDisplayNameChange: (v: string) => void;
  onRoleChange: (v: UserRole) => void;
  onScopeAllChange: (v: boolean) => void;
  onStoreIdsChange: (v: string[]) => void;
  onDefaultStoreIdChange: (v: string) => void;
  onChangePwdChange: (v: boolean) => void;
  onPasswordChange: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}) {
  const isAdminRole = role === 'admin';
  const isOperatorRole = role === 'operator';
  const effectiveScopeAll = isAdminRole ? true : isOperatorRole ? false : scopeAllStores;
  const defaultStoreCandidates = effectiveScopeAll
    ? stores
    : stores.filter((s) => storeIds.includes(s.id));

  return (
    <Modal
      open={open}
      title={editingUser ? `编辑账号 · @${editingUser.username}` : '新增账号'}
      onClose={onClose}
      widthClass="max-w-md"
    >
      <form onSubmit={onSubmit} className="space-y-3.5">
        {!editingUser ? (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">用户名</label>
            <Input value={username} onChange={(e) => onUsernameChange(e.target.value)} required />
          </div>
        ) : null}
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">显示名称</label>
          <Input value={displayName} onChange={(e) => onDisplayNameChange(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">角色权限</label>
          <Select className="w-full" value={role} onChange={(e) => onRoleChange(e.target.value as UserRole)}>
            {(['operator', 'finance', 'viewer', 'admin'] as UserRole[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]} — {ROLE_DESCRIPTIONS[r]}
              </option>
            ))}
          </Select>
        </div>

        {!isAdminRole ? (
          <div className="space-y-2.5 rounded-lg border border-border bg-muted/35 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">授权可见店铺</span>
              {!isOperatorRole ? (
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={scopeAllStores}
                    onChange={(e) => onScopeAllChange(e.target.checked)}
                    className="rounded border-border accent-primary"
                  />
                  全部店铺
                </label>
              ) : (
                <span className="text-xs text-muted-foreground">运营仅可访问绑定店铺</span>
              )}
            </div>

            {!effectiveScopeAll ? (
              <AntSelect
                mode="multiple"
                showSearch
                placeholder="请选择该账号可管理的店铺"
                value={storeIds}
                onChange={(vals) => {
                  onStoreIdsChange(vals);
                  if (defaultStoreId && !vals.includes(defaultStoreId)) {
                    onDefaultStoreIdChange('');
                  }
                }}
                style={{ width: '100%' }}
                optionFilterProp="label"
                options={stores.map((s) => ({ value: s.id, label: s.name }))}
              />
            ) : (
              <div className="text-xs text-muted-foreground">当前配置为可查看全部店铺数据。</div>
            )}
          </div>
        ) : null}

        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">默认进入店铺（可选）</label>
          <AntSelect
            showSearch
            allowClear
            placeholder={
              !effectiveScopeAll && defaultStoreCandidates.length === 0
                ? '请先选择授权店铺'
                : '不指定（默认选首个授权店铺）'
            }
            value={defaultStoreId || undefined}
            onChange={(v) => onDefaultStoreIdChange(v || '')}
            style={{ width: '100%' }}
            optionFilterProp="label"
            disabled={!effectiveScopeAll && defaultStoreCandidates.length === 0}
            options={defaultStoreCandidates.map((s) => ({ value: s.id, label: s.name }))}
          />
        </div>

        {editingUser ? (
          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={changePwd}
              onChange={(e) => onChangePwdChange(e.target.checked)}
              className="rounded border-border accent-primary"
            />
            重置密码（勾选后留空即设为空密码）
          </label>
        ) : null}
        {!editingUser || changePwd ? (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">密码（可留空）</label>
            <Input
              type="password"
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              placeholder="可留空（无密码）"
            />
          </div>
        ) : null}
        <Button type="submit" className="w-full" disabled={saving}>
          {editingUser ? '保存修改' : '创建账号'}
        </Button>
      </form>
    </Modal>
  );
}
