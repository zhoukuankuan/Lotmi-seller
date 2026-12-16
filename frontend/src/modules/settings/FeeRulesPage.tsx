import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Pencil, Plus } from 'lucide-react';
import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useStores } from '@/shared/hooks/useStores';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { FeeRuleModal } from './components/SettingsModals';

type FeeRuleItem = components['schemas']['FeeRuleResponse'];

export function FeeRulesPage() {
  const { user, permissions } = useAuth();
  const canWriteRules = permissions.canMutateFeeRules;
  const canManageGlobal = permissions.canManageGlobalFeeRules;
  const qc = useQueryClient();

  const [msg, setMsg] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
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

  const openCreateRule = () => {
    setEditingRule(null);
    setRuleStoreId(canManageGlobal ? '' : user?.default_store_id || stores[0]?.id || '');
    setRuleName('');
    setFeeType('logistics');
    setCalcMode('fixed_per_unit');
    setRateValue('');
    setMinUnit('');
    setMaxUnit('');
    setRuleCurrency('RUB');
    setRuleNote('');
    setModalError(null);
    setRuleModal(true);
  };

  const openEditRule = useCallback((r: FeeRuleItem) => {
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
    setModalError(null);
    setRuleModal(true);
  }, []);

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
      setModalError(null);
      setRuleModal(false);
      setMsg(editingRule ? '费率规则已更新，关联订单已自动重算。' : '费率规则已创建，关联订单已自动重算。');
      void qc.invalidateQueries({ queryKey: ['fee-rules'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) => {
      const errMsg = extractErrorMessage(err, '保存费率规则失败');
      setModalError(errMsg);
      setMsg(errMsg);
    },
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
        cell: ({ row }) => {
          const canEditRow = canWriteRules && (canManageGlobal || Boolean(row.original.store_id));
          return canEditRow ? (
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
          ) : null;
        },
      },
    ],
    [canManageGlobal, canWriteRules, openEditRule, storeMap, toggleRuleMutation],
  );

  return (
    <PageLayout
      title="费率规则"
      actions={
        canWriteRules ? (
          <Button onClick={openCreateRule}>
            <Plus className="h-3.5 w-3.5" />
            新增费率
          </Button>
        ) : null
      }
    >
      {msg ? <NoticeBanner tone="neutral">{msg}</NoticeBanner> : null}

      <DataTable
        columns={ruleColumns}
        data={rulesQuery.data ?? []}
        loading={rulesQuery.isLoading}
        emptyText="尚未配置估算费率规则"
      />

      <FeeRuleModal
        open={ruleModal}
        editingRule={editingRule}
        stores={stores}
        allowGlobal={canManageGlobal}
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
        error={modalError}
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
    </PageLayout>
  );
}
