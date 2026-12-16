import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Popconfirm, Select as AntSelect } from 'antd';
import { Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { apiClient } from '@/shared/api/client';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { FilterBar } from '@/shared/ui/PageLayout';
import { Tabs } from '@/shared/ui/Tabs';
import { formatMoney } from '@/shared/utils/cn';
import type { TariffItem } from '../types';
import { TariffFormModal } from './TariffFormModal';

interface Props {
  tariffs: TariffItem[];
  loading: boolean;
  canWrite: boolean;
  isAdmin: boolean;
  onNotify: (msg: string) => void;
}

const TIER_ORDER = ['ExtraSmall', 'Budget', 'Small', 'Big', 'PremiumSmall', 'PremiumBig', 'Custom'];

const TIER_FILTER_OPTIONS = [
  { value: 'ALL', label: '全部分层' },
  { value: 'ExtraSmall', label: 'ExtraSmall 超轻小件' },
  { value: 'Budget', label: 'Budget 低客单重件' },
  { value: 'Small', label: 'Small 轻小件' },
  { value: 'Big', label: 'Big 大件' },
  { value: 'PremiumSmall', label: 'PremiumSmall 高客单小件' },
  { value: 'PremiumBig', label: 'PremiumBig 高客单大件' },
  { value: 'Custom', label: 'Custom 自定义' },
];

export function TariffLibraryTab({ tariffs, loading, canWrite, isAdmin, onNotify }: Props) {
  const qc = useQueryClient();
  const [kw, setKw] = useState('');
  const [selectedProvider, setSelectedProvider] = useState<string>('');
  const [tierFilter, setTierFilter] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TariffItem | null>(null);

  const providerCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tariffs) {
      counts.set(t.provider_name, (counts.get(t.provider_name) ?? 0) + 1);
    }
    return counts;
  }, [tariffs]);

  const providers = useMemo(() => Array.from(providerCounts.keys()), [providerCounts]);
  const hasMultiProviders = providers.length > 1;
  const activeProvider =
    selectedProvider && providers.includes(selectedProvider) ? selectedProvider : providers[0] || '';
  const isSearching = kw.trim().length > 0;

  const filtered = useMemo(() => {
    const q = kw.trim().toLowerCase();
    const list = tariffs.filter((t) => {
      if (!isSearching && hasMultiProviders && activeProvider && t.provider_name !== activeProvider) {
        return false;
      }
      if (tierFilter !== 'ALL' && t.tier_key !== tierFilter) return false;
      if (!q) return true;
      return `${t.name} ${t.provider_name} ${t.tier_label} ${t.code}`.toLowerCase().includes(q);
    });
    return list.sort((a, b) => {
      if (a.provider_name !== b.provider_name) return a.provider_name.localeCompare(b.provider_name);
      const ia = TIER_ORDER.indexOf(a.tier_key);
      const ib = TIER_ORDER.indexOf(b.tier_key);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }, [tariffs, kw, isSearching, hasMultiProviders, activeProvider, tierFilter]);

  const toggleMutation = useMutation({
    mutationFn: async (item: TariffItem) => {
      const { error } = await apiClient.PUT('/api/pricing/tariffs/{tariff_id}', {
        params: { path: { tariff_id: item.id } },
        body: { is_active: !item.is_active },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pricing-tariffs'] });
      onNotify('已更新渠道启用状态');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await apiClient.DELETE('/api/pricing/tariffs/{tariff_id}', {
        params: { path: { tariff_id: id } },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pricing-tariffs'] });
      onNotify('已删除物流渠道');
    },
  });

  const resetMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST('/api/pricing/tariffs/reset-defaults');
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['pricing-tariffs'] });
      const count = (data as { restored_count?: number })?.restored_count ?? 0;
      onNotify(count > 0 ? `已恢复 ${count} 条 GLS 默认档位` : 'GLS 默认档位已完整存在');
    },
  });

  const columns = useMemo<ColumnDef<TariffItem>[]>(
    () => [
      {
        id: 'name',
        header: '档位 / 渠道',
        cell: ({ row }) => {
          const t = row.original;
          return (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">{t.name}</span>
              {isSearching && hasMultiProviders ? (
                <Badge tone="neutral">{t.provider_name}</Badge>
              ) : null}
              {t.max_volume_weight_kg ? (
                <Badge tone="amber">计抛 /{t.volume_divisor}</Badge>
              ) : null}
              <span className="text-xs text-muted-foreground">{t.delivery_days}</span>
            </div>
          );
        },
      },
      {
        id: 'base_fee',
        header: () => <div className="text-right">固定挂号费</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono-num">{formatMoney(row.original.base_fee_cny)}</div>
        ),
      },
      {
        id: 'gram_fee',
        header: () => <div className="text-right">每克单价</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono-num">¥{row.original.per_gram_fee_cny}/g</div>
        ),
      },
      {
        id: 'weight_range',
        header: () => <div className="text-right">重量区间 (kg)</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-xs">
            {row.original.min_weight_kg} ~ {row.original.max_weight_kg}
          </div>
        ),
      },
      {
        id: 'value_range',
        header: () => <div className="text-right">货值定档区间</div>,
        cell: ({ row }) => {
          const t = row.original;
          if (t.min_goods_value_cny || t.max_goods_value_cny) {
            return (
              <div className="text-right font-mono-num text-xs">
                ¥{t.min_goods_value_cny || '0'} ~ ¥{t.max_goods_value_cny || '不限'}
              </div>
            );
          }
          return (
            <div className="text-right font-mono-num text-xs text-muted-foreground">
              {Number(t.min_goods_value_rub).toFixed(0)} ~ {Number(t.max_goods_value_rub).toFixed(0)} ₽
            </div>
          );
        },
      },
      {
        id: 'status',
        header: '状态',
        cell: ({ row }) => {
          const t = row.original;
          return canWrite ? (
            <button
              type="button"
              onClick={() => toggleMutation.mutate(t)}
              className="cursor-pointer"
              title="点击切换启用状态"
            >
              <Badge tone={t.is_active ? 'emerald' : 'neutral'}>
                {t.is_active ? '启用中' : '已停用'}
              </Badge>
            </button>
          ) : (
            <Badge tone={t.is_active ? 'emerald' : 'neutral'}>
              {t.is_active ? '启用中' : '已停用'}
            </Badge>
          );
        },
      },
      {
        id: 'actions',
        header: () => <div className="text-right">操作</div>,
        cell: ({ row }) =>
          canWrite ? (
            <div className="flex items-center justify-end gap-1">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEditing(row.original);
                  setModalOpen(true);
                }}
                aria-label="编辑渠道"
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Popconfirm
                title={`删除渠道「${row.original.name}」？`}
                okText="删除"
                cancelText="取消"
                onConfirm={() => deleteMutation.mutate(row.original.id)}
              >
                <Button size="sm" variant="ghost" aria-label="删除渠道">
                  <Trash2 className="h-3.5 w-3.5 text-red-600" />
                </Button>
              </Popconfirm>
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">只读</span>
          ),
      },
    ],
    [canWrite, deleteMutation, hasMultiProviders, isSearching, toggleMutation],
  );

  return (
    <div className="space-y-4">
      <FilterBar>
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder="搜索档位或渠道名称"
            className="pl-8"
          />
        </div>
        <AntSelect
          value={tierFilter}
          onChange={setTierFilter}
          options={TIER_FILTER_OPTIONS}
          className="w-48"
        />
        <span className="text-xs text-muted-foreground">
          {isSearching ? '跨物流商搜索 · ' : `${activeProvider} · `}共 {filtered.length} 个档位
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {isAdmin ? (
            <Popconfirm
              title="补回被删除的系统默认 GLS (原 OGL) 6 档费率？"
              okText="恢复"
              cancelText="取消"
              onConfirm={() => resetMutation.mutate()}
            >
              <Button variant="secondary" disabled={resetMutation.isPending}>
                <RotateCcw className="h-3.5 w-3.5" />
                补齐默认档位
              </Button>
            </Popconfirm>
          ) : null}
          {canWrite ? (
            <Button
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              新增渠道
            </Button>
          ) : null}
        </div>
      </FilterBar>

      {hasMultiProviders && !isSearching ? (
        <Tabs
          value={activeProvider}
          onChange={setSelectedProvider}
          options={providers.map((p) => ({
            value: p,
            label: p,
            badge: (
              <span className="font-mono-num text-xs text-muted-foreground">
                {providerCounts.get(p) ?? 0}
              </span>
            ),
          }))}
        />
      ) : null}

      <DataTable
        columns={columns}
        data={filtered}
        loading={loading}
        emptyText="没有匹配的物流档位"
      />

      <TariffFormModal
        open={modalOpen}
        editing={editing}
        onClose={() => setModalOpen(false)}
        onSaved={onNotify}
      />
    </div>
  );
}
