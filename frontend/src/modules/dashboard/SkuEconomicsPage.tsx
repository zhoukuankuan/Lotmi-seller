import { useQuery } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { DatePicker, Select as AntSelect } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { ArrowDownUp, ArrowUpRight, RotateCcw, Search } from 'lucide-react';
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useStoreSelection } from '@/shared/hooks/useStores';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { StatCard } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { FilterBar, PageLayout } from '@/shared/ui/PageLayout';
import { Tabs } from '@/shared/ui/Tabs';
import { formatMoney } from '@/shared/utils/cn';

type SkuRow = components['schemas']['SkuEconomicsRow'];
type RiskFilter = 'all' | 'loss' | 'high_return';
type SortKey = 'profit_desc' | 'profit_asc' | 'sales_desc' | 'units_desc' | 'return_desc';

const { RangePicker } = DatePicker;

const DATE_PRESETS: { label: string; value: [Dayjs, Dayjs] }[] = [
  { label: '近 7 天', value: [dayjs().subtract(6, 'day'), dayjs()] },
  { label: '近 30 天', value: [dayjs().subtract(29, 'day'), dayjs()] },
  { label: '本月', value: [dayjs().startOf('month'), dayjs()] },
  {
    label: '上月',
    value: [
      dayjs().subtract(1, 'month').startOf('month'),
      dayjs().subtract(1, 'month').endOf('month'),
    ],
  },
];

export function SkuEconomicsPage() {
  const navigate = useNavigate();
  const { get, set } = useUrlFilters();
  const { storeId, setStoreId, storeOptions } = useStoreSelection();

  const dateFrom = get('date_from');
  const dateTo = get('date_to');
  const q = get('q');
  const rawRisk = get('risk', 'all');
  const risk: RiskFilter = rawRisk === 'loss' || rawRisk === 'high_return' ? rawRisk : 'all';
  const rawSort = get('sort', 'profit_desc');
  const sortBy: SortKey =
    rawSort === 'profit_asc' || rawSort === 'sales_desc' || rawSort === 'units_desc' || rawSort === 'return_desc'
      ? rawSort
      : 'profit_desc';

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

  const allItems = useMemo(() => econQuery.data?.items ?? [], [econQuery.data?.items]);

  // Display-only sum of loaded rows (zero accounting formula recalculation)
  const totals = useMemo(() => {
    let sales = 0;
    let profit = 0;
    let hasProfit = false;
    for (const item of allItems) {
      sales += Number(item.sales_cny) || 0;
      if (item.net_profit_cny !== null && item.net_profit_cny !== undefined) {
        profit += Number(item.net_profit_cny) || 0;
        hasProfit = true;
      }
    }
    return { sales, profit: hasProfit ? profit : null };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const base =
      risk === 'loss'
        ? allItems.filter((i) => i.is_loss)
        : risk === 'high_return'
          ? allItems.filter((i) => i.is_high_return)
          : allItems;

    return [...base].sort((a, b) => {
      if (sortBy === 'sales_desc') return (Number(b.sales_cny) || 0) - (Number(a.sales_cny) || 0);
      if (sortBy === 'units_desc') return b.units_sold - a.units_sold;
      if (sortBy === 'return_desc') return (Number(b.return_rate_pct) || 0) - (Number(a.return_rate_pct) || 0);
      const pa = a.net_profit_cny !== null ? Number(a.net_profit_cny) : -Infinity;
      const pb = b.net_profit_cny !== null ? Number(b.net_profit_cny) : -Infinity;
      return sortBy === 'profit_asc' ? pa - pb : pb - pa;
    });
  }, [allItems, risk, sortBy]);

  const columns = useMemo<ColumnDef<SkuRow>[]>(
    () => [
      {
        header: 'SKU / 商品',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/orders?store_id=${encodeURIComponent(r.store_id)}&q=${encodeURIComponent(r.sku)}`)
                  }
                  className="font-mono-num text-[13px] font-semibold text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground cursor-pointer"
                >
                  {r.sku}
                </button>
                {r.is_loss ? <Badge tone="rose">亏损</Badge> : null}
                {r.is_high_return ? <Badge tone="amber">高退货</Badge> : null}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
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
          <div className="text-right font-mono-num text-[13px]">
            <div className="font-medium text-foreground">{row.original.units_sold} 件</div>
            <div className="text-xs text-muted-foreground">{row.original.order_count} 单</div>
          </div>
        ),
      },
      {
        header: () => <div className="text-right">退货率</div>,
        id: 'ret',
        cell: ({ row }) => (
          <div
            className={`text-right font-mono-num text-[13px] ${
              row.original.is_high_return ? 'font-semibold text-red-600' : 'text-muted-foreground'
            }`}
          >
            {row.original.return_rate_pct}%
          </div>
        ),
      },
      {
        header: () => <div className="text-right">销售额 (CNY)</div>,
        id: 'sales',
        cell: ({ row }) => (
          <div className="text-right font-mono-num font-medium text-foreground">
            {formatMoney(row.original.sales_cny)}
          </div>
        ),
      },
      {
        header: () => <div className="text-right">均单毛利</div>,
        id: 'avg',
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-muted-foreground">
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
              <div
                className={`font-semibold ${
                  num === null ? 'text-muted-foreground' : num < 0 ? 'text-red-600' : 'text-emerald-700'
                }`}
              >
                {formatMoney(val)}
              </div>
              {row.original.margin_pct !== null ? (
                <div className="text-xs text-muted-foreground">{row.original.margin_pct}%</div>
              ) : null}
            </div>
          );
        },
      },
      {
        header: () => <div className="text-right">穿透</div>,
        id: 'drill',
        cell: ({ row }) => (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() =>
                navigate(
                  `/costs?store_id=${encodeURIComponent(row.original.store_id)}&sku=${encodeURIComponent(row.original.sku)}`,
                )
              }
              className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
            >
              成本
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ),
      },
    ],
    [navigate],
  );

  const rangeVal: [Dayjs, Dayjs] | null = dateFrom && dateTo ? [dayjs(dateFrom), dayjs(dateTo)] : null;
  const hasFilters = Boolean(q || dateFrom || dateTo || risk !== 'all' || sortBy !== 'profit_desc');

  return (
    <PageLayout title="SKU 盈利">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="净利贡献合计 (CNY)"
          value={formatMoney(totals.profit)}
          tone={totals.profit !== null && totals.profit < 0 ? 'rose' : 'emerald'}
          subtext={`统计商品 ${econQuery.data?.total_skus ?? 0} 个`}
        />
        <StatCard
          label="销售额合计 (CNY)"
          value={formatMoney(totals.sales)}
          subtext={dateFrom && dateTo ? `${dateFrom} ~ ${dateTo}` : '全部已核算时段'}
        />
        <StatCard
          label="亏损商品"
          value={econQuery.data?.loss_sku_count ?? 0}
          tone="rose"
          badge={risk === 'loss' ? <Badge tone="rose">筛选中</Badge> : undefined}
          subtext="点击仅看亏损 SKU"
          onClick={() => set({ risk: risk === 'loss' ? null : 'loss' })}
        />
        <StatCard
          label="高退货 (≥15%)"
          value={econQuery.data?.high_return_sku_count ?? 0}
          tone="amber"
          badge={risk === 'high_return' ? <Badge tone="amber">筛选中</Badge> : undefined}
          subtext="点击仅看高退货 SKU"
          onClick={() => set({ risk: risk === 'high_return' ? null : 'high_return' })}
        />
      </div>

      <FilterBar className="justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={risk}
            onChange={(v) => set({ risk: v === 'all' ? null : v })}
            options={[
              { label: `全部 (${econQuery.data?.total_skus ?? 0})`, value: 'all' },
              { label: `亏损预警 (${econQuery.data?.loss_sku_count ?? 0})`, value: 'loss' },
              { label: `高退货 (${econQuery.data?.high_return_sku_count ?? 0})`, value: 'high_return' },
            ]}
          />

          <div className="h-5 w-px bg-border hidden sm:block" />

          <div className="relative w-52">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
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
            style={{ minWidth: 156 }}
            optionFilterProp="label"
            options={storeOptions}
          />

          <RangePicker
            presets={DATE_PRESETS}
            value={rangeVal}
            placeholder={['开始日期', '结束日期']}
            onChange={(vals) => {
              if (!vals || !vals[0] || !vals[1]) set({ date_from: null, date_to: null });
              else set({ date_from: vals[0].format('YYYY-MM-DD'), date_to: vals[1].format('YYYY-MM-DD') });
            }}
          />

          <AntSelect
            value={sortBy}
            onChange={(v) => set({ sort: v === 'profit_desc' ? null : v })}
            style={{ width: 152 }}
            suffixIcon={<ArrowDownUp className="h-3.5 w-3.5 text-muted-foreground" />}
            options={[
              { value: 'profit_desc', label: '按净利降序' },
              { value: 'profit_asc', label: '按亏损优先' },
              { value: 'sales_desc', label: '按销售额降序' },
              { value: 'units_desc', label: '按销量降序' },
              { value: 'return_desc', label: '按退货率降序' },
            ]}
          />
        </div>

        {hasFilters ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => set({ q: null, date_from: null, date_to: null, risk: null, sort: null })}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置
          </Button>
        ) : null}
      </FilterBar>

      <DataTable
        columns={columns}
        data={filteredItems}
        loading={econQuery.isLoading}
        emptyText="当前筛选条件下暂无 SKU 数据"
      />
    </PageLayout>
  );
}
