import { useQuery } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { DatePicker, Select as AntSelect } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { ArrowUpRight, Search } from 'lucide-react';
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useRememberedStore, useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { FilterBar, PageLayout } from '@/shared/ui/PageLayout';
import { formatMoney } from '@/shared/utils/cn';

type SkuRow = components['schemas']['SkuEconomicsRow'];
const { RangePicker } = DatePicker;

export function SkuEconomicsPage() {
  const navigate = useNavigate();
  const { get, set } = useUrlFilters();
  const dateFrom = get('date_from');
  const dateTo = get('date_to');
  const q = get('q');

  const storesQuery = useQuery({
    queryKey: ['stores-select'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 200 } } });
      if (error) throw error;
      return data.items;
    },
  });

  const { storeId, setStoreId } = useRememberedStore(storesQuery.data);

  const econQuery = useQuery({
    queryKey: ['sku-economics', storeId, dateFrom, dateTo, q],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/dashboard/sku-economics', {
        params: {
          query: {
            store_id: storeId || undefined,
            date_from: dateFrom || undefined,
            date_to: dateTo || undefined,
            q: q || undefined,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  const columns = useMemo<ColumnDef<SkuRow>[]>(
    () => [
      {
        header: 'SKU / 商品',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => navigate(`/orders?store_id=${encodeURIComponent(r.store_id)}&q=${encodeURIComponent(r.sku)}`)}
                  className="font-mono-num text-xs font-semibold text-[#18181B] underline decoration-[#D6D3CD] underline-offset-4 hover:decoration-[#18181B] cursor-pointer"
                >
                  {r.sku}
                </button>
                {r.is_loss ? <Badge tone="rose">亏损</Badge> : null}
                {r.is_high_return ? <Badge tone="amber">高退货</Badge> : null}
              </div>
              <div className="mt-0.5 text-[11px] text-[#8C877E]">
                {r.product_name} · {r.store_name}
              </div>
            </div>
          );
        },
      },
      {
        header: () => <div className="text-right">销量 / 单数</div>,
        id: 'units',
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-xs">
            <div className="font-medium text-[#18181B]">{row.original.units_sold} 件</div>
            <div className="text-[11px] text-[#8C877E]">{row.original.order_count} 单</div>
          </div>
        ),
      },
      {
        header: () => <div className="text-right">退货率</div>,
        id: 'ret',
        cell: ({ row }) => (
          <div className={`text-right font-mono-num text-xs ${row.original.is_high_return ? 'text-rose-700 font-semibold' : 'text-[#57534E]'}`}>
            {row.original.return_rate_pct}%
          </div>
        ),
      },
      {
        header: () => <div className="text-right">销售额 (CNY)</div>,
        id: 'sales',
        cell: ({ row }) => <div className="text-right font-mono-num">{formatMoney(row.original.sales_cny)}</div>,
      },
      {
        header: () => <div className="text-right">均单毛利</div>,
        id: 'avg',
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-[#57534E]">
            {formatMoney(row.original.avg_profit_per_unit_cny)}
          </div>
        ),
      },
      {
        header: () => <div className="text-right">净利贡献 (CNY)</div>,
        id: 'profit',
        cell: ({ row }) => {
          const val = row.original.net_profit_cny;
          const num = val !== null ? Number(val) : null;
          return (
            <div className="text-right font-mono-num">
              <div className={`font-semibold ${num === null ? 'text-[#A8A29E]' : num < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                {formatMoney(val)}
              </div>
              {row.original.margin_pct !== null ? (
                <div className="text-[11px] text-[#8C877E]">{row.original.margin_pct}%</div>
              ) : null}
            </div>
          );
        },
      },
      {
        header: '穿透',
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => navigate(`/costs?store_id=${encodeURIComponent(row.original.store_id)}&sku=${encodeURIComponent(row.original.sku)}`)}
              className="inline-flex items-center gap-0.5 text-xs text-[#57534E] hover:text-[#18181B] cursor-pointer"
            >
              成本
              <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        ),
      },
    ],
    [navigate],
  );

  const rangeVal: [Dayjs, Dayjs] | null = dateFrom && dateTo ? [dayjs(dateFrom), dayjs(dateTo)] : null;

  return (
    <PageLayout
      title="SKU 单位经济看板"
      subtitle="复用订单利润快照按 SKU 聚合销量、退货率、均单毛利与净利贡献 · 点击 SKU 下钻至订单明细（Phase 3 叠加广告占比）"
    >
      <div className="grid grid-cols-3 gap-3">
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">商品数</div>
          <div className="mt-1 font-mono-num text-xl font-semibold text-[#18181B]">{econQuery.data?.total_skus ?? 0}</div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">亏损商品</div>
          <div className="mt-1 font-mono-num text-xl font-semibold text-rose-700">{econQuery.data?.loss_sku_count ?? 0}</div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">高退货 (≥15%)</div>
          <div className="mt-1 font-mono-num text-xl font-semibold text-amber-700">{econQuery.data?.high_return_sku_count ?? 0}</div>
        </Card>
      </div>

      <FilterBar>
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#8C877E]" />
          <Input
            className="pl-8"
            placeholder="搜索 SKU / 商品名"
            value={q}
            onChange={(e) => set({ q: e.target.value })}
          />
        </div>
        <AntSelect
          showSearch
          placeholder="全部店铺"
          value={storeId}
          onChange={(v) => setStoreId(v || '')}
          style={{ minWidth: 168 }}
          optionFilterProp="label"
          options={[
            { value: '', label: '全部店铺' },
            ...(storesQuery.data ?? []).map((s) => ({ value: s.id, label: s.name })),
          ]}
        />
        <RangePicker
          value={rangeVal}
          onChange={(vals) => {
            if (!vals || !vals[0] || !vals[1]) set({ date_from: null, date_to: null });
            else set({ date_from: vals[0].format('YYYY-MM-DD'), date_to: vals[1].format('YYYY-MM-DD') });
          }}
        />
      </FilterBar>

      <DataTable
        columns={columns}
        data={econQuery.data?.items ?? []}
        loading={econQuery.isLoading}
        emptyText="暂无销售数据"
      />
    </PageLayout>
  );
}
