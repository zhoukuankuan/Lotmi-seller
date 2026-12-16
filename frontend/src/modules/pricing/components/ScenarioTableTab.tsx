import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Popconfirm } from 'antd';
import { ArrowUpRight, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { apiClient } from '@/shared/api/client';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { FilterBar } from '@/shared/ui/PageLayout';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';
import type { PricingScenarioItem } from '../types';

interface Props {
  storeId: string;
  canWrite: boolean;
  onLoadScenario: (item: PricingScenarioItem) => void;
  onNotify: (msg: string) => void;
}

const RISK_MAP: Record<string, { label: string; tone: 'emerald' | 'amber' | 'rose' }> = {
  healthy: { label: '健康', tone: 'emerald' },
  thin: { label: '偏薄', tone: 'amber' },
  loss: { label: '亏损', tone: 'rose' },
};

export function ScenarioTableTab({ storeId, canWrite, onLoadScenario, onNotify }: Props) {
  const qc = useQueryClient();
  const [kwInput, setKwInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const scenariosQuery = useQuery({
    queryKey: ['pricing-scenarios', storeId, q, page],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/pricing/scenarios', {
        params: {
          query: {
            store_id: storeId || undefined,
            q: q || undefined,
            page,
            page_size: pageSize,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await apiClient.DELETE('/api/pricing/scenarios/{scenario_id}', {
        params: { path: { scenario_id: id } },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pricing-scenarios'] });
      onNotify('已删除测算方案');
    },
  });

  const columns = useMemo<ColumnDef<PricingScenarioItem>[]>(
    () => [
      {
        id: 'name',
        header: '方案名称 / SKU',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="min-w-[180px]">
              <div className="font-medium text-foreground">{r.product_name}</div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {r.sku ? <span className="font-mono-num">SKU {r.sku}</span> : null}
                {r.store_name ? <span>{r.store_name}</span> : <span>通用测算</span>}
                {r.note ? <span className="truncate max-w-[200px]">· {r.note}</span> : null}
              </div>
            </div>
          );
        },
      },
      {
        id: 'channel',
        header: '匹配渠道',
        cell: ({ row }) => (
          <div className="text-xs">
            <div className="text-foreground">{row.original.tariff_name || '自定义/已删除渠道'}</div>
            <div className="text-muted-foreground">
              {row.original.input_mode === 'reverse' ? '目标净利反推' : '正向测算'}
            </div>
          </div>
        ),
      },
      {
        id: 'price',
        header: () => <div className="text-right">测算售价</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono-num">
            <div className="font-medium text-foreground">
              {formatCurrency(row.original.selling_price_rub, 'RUB')}
            </div>
            <div className="text-xs text-muted-foreground">
              {formatMoney(row.original.selling_price_cny)}
            </div>
          </div>
        ),
      },
      {
        id: 'cost_shipping',
        header: () => <div className="text-right">采购 / 物流</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-xs">
            <div className="text-foreground">{formatMoney(row.original.purchase_cost_cny)}</div>
            <div className="text-muted-foreground">物流 {formatMoney(row.original.computed_logistics_cny)}</div>
          </div>
        ),
      },
      {
        id: 'profit',
        header: () => <div className="text-right">预计净利</div>,
        cell: ({ row }) => {
          const val = Number(row.original.computed_net_profit_cny);
          return (
            <div
              className={`text-right font-mono-num font-semibold ${
                val < 0 ? 'text-red-600' : 'text-emerald-700'
              }`}
            >
              {formatMoney(row.original.computed_net_profit_cny)}
            </div>
          );
        },
      },
      {
        id: 'margin',
        header: () => <div className="text-right">净利率 / 状态</div>,
        cell: ({ row }) => {
          const meta = RISK_MAP[row.original.risk_level] ?? RISK_MAP.healthy;
          return (
            <div className="flex items-center justify-end gap-2">
              <span className="font-mono-num text-xs font-medium text-foreground">
                {row.original.computed_net_margin_pct}%
              </span>
              <Badge tone={meta.tone}>{meta.label}</Badge>
            </div>
          );
        },
      },
      {
        id: 'floor',
        header: () => <div className="text-right">保本底价</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-xs text-muted-foreground">
            {row.original.break_even_price_rub
              ? formatCurrency(row.original.break_even_price_rub, 'RUB')
              : '—'}
          </div>
        ),
      },
      {
        id: 'actions',
        header: () => <div className="text-right">操作</div>,
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onLoadScenario(row.original)}
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
              载入测算台
            </Button>
            {canWrite ? (
              <Popconfirm
                title="删除该测算方案？"
                okText="删除"
                cancelText="取消"
                onConfirm={() => deleteMutation.mutate(row.original.id)}
              >
                <Button size="sm" variant="ghost" aria-label="删除方案">
                  <Trash2 className="h-3.5 w-3.5 text-red-600" />
                </Button>
              </Popconfirm>
            ) : null}
          </div>
        ),
      },
    ],
    [canWrite, deleteMutation, onLoadScenario],
  );

  return (
    <div className="space-y-4">
      <FilterBar>
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={kwInput}
            onChange={(e) => setKwInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setQ(kwInput.trim());
                setPage(1);
              }
            }}
            placeholder="搜索方案名称、SKU 或备注，回车查询"
            className="pl-8"
          />
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            setQ(kwInput.trim());
            setPage(1);
          }}
        >
          筛选
        </Button>
        {q ? (
          <Button
            variant="ghost"
            onClick={() => {
              setKwInput('');
              setQ('');
              setPage(1);
            }}
          >
            清空
          </Button>
        ) : null}
      </FilterBar>

      <DataTable
        columns={columns}
        data={scenariosQuery.data?.items ?? []}
        loading={scenariosQuery.isFetching}
        emptyText="暂无保存的定价方案，在「定价测算台」点击保存即可沉淀对照记录"
        page={page}
        pageSize={pageSize}
        total={scenariosQuery.data?.total ?? 0}
        onPageChange={setPage}
      />
    </div>
  );
}
