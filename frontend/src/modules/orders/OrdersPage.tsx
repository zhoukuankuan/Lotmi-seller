import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { DatePicker, Dropdown, Segmented, Select as AntSelect, Tooltip } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { ArrowUpRight, ChevronDown, ChevronRight, Download, RefreshCw, RotateCcw, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useRememberedStore, useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { Drawer } from '@/shared/ui/Overlay';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';

type OrderRow = components['schemas']['OrderProfitRowResponse'];
type FinanceTreeNode = components['schemas']['FinanceTreeNode'];

const { RangePicker } = DatePicker;

const LIFECYCLE_META: Record<string, { label: string; tone: 'blue' | 'emerald' | 'neutral' | 'rose' }> = {
  in_transit: { label: '在途中', tone: 'blue' },
  fulfilled: { label: '已签收', tone: 'emerald' },
  pending_shipment: { label: '待发货', tone: 'neutral' },
  cancelled_or_returned: { label: '退货/取消', tone: 'rose' },
};

type DateAxis = 'ordered' | 'shipped' | 'delivered';
type ProfitPreset = 'all' | 'delivered' | 'shipped_est';

const STAGE_OPTIONS_BY_AXIS: Record<DateAxis, Array<{ value: string; label: string }>> = {
  ordered: [
    { value: '', label: '全部状态' },
    { value: 'pending_shipment', label: '待发货' },
    { value: 'in_transit', label: '在途中' },
    { value: 'fulfilled_clean', label: '已签收（无退货）' },
    { value: 'returned_after_delivery', label: '签收后退货' },
    { value: 'unshipped_cancelled', label: '未发货取消' },
    { value: 'in_transit_cancelled', label: '在途取消' },
    { value: 'cancelled_or_returned', label: '全部退货/取消' },
  ],
  shipped: [
    { value: '', label: '全部已发出' },
    { value: 'in_transit', label: '在途中' },
    { value: 'in_transit_cancelled', label: '在途取消' },
    { value: 'cancelled_or_returned', label: '全部退货/取消' },
  ],
  delivered: [
    { value: 'fulfilled', label: '全部已签收' },
    { value: 'fulfilled_clean', label: '签收无退货' },
    { value: 'returned_after_delivery', label: '签收后退货' },
  ],
};

const COMPLETENESS_META: Record<string, { label: string; tone: 'emerald' | 'blue' | 'amber' }> = {
  complete_actual: { label: '费用已齐', tone: 'emerald' },
  estimated: { label: '含估算', tone: 'blue' },
  incomplete: { label: '缺项待补', tone: 'amber' },
};

const MISSING_REASON_LABELS: Record<string, string> = {
  missing_cost: '缺 SKU 采购成本',
  missing_goods_rate: '缺 GOODS 汇率',
  missing_services_rate: '缺 SERVICES 汇率',
  not_computed: '尚未计算',
};

const DATE_PRESETS: { label: string; value: [Dayjs, Dayjs] }[] = [
  { label: '近 7 天', value: [dayjs().subtract(6, 'day'), dayjs()] },
  { label: '近 30 天', value: [dayjs().subtract(29, 'day'), dayjs()] },
  { label: '本月', value: [dayjs().startOf('month'), dayjs()] },
  { label: '上月', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] },
];

export function OrdersPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { get, set: updateParam } = useUrlFilters();
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [storeFeeDrawerOpen, setStoreFeeDrawerOpen] = useState(false);
  const [storeFeeTab, setStoreFeeTab] = useState<'tree' | 'daily'>('tree');
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({
    platform_services: true,
    commission: true,
    delivery_services: true,
    promotion_and_ads: true,
    fines: true,
    partner_services: true,
    other_accruals: true,
  });

  const openFinanceTreeDrawer = (focus: 'store' | 'order' | 'all') => {
    if (focus === 'store') {
      setExpandedNodes({
        platform_services: true,
        commission: false,
        delivery_services: false,
        promotion_and_ads: true,
        fines: false,
        partner_services: true,
        other_accruals: false,
      });
    } else if (focus === 'order') {
      setExpandedNodes({
        platform_services: true,
        commission: true,
        delivery_services: true,
        promotion_and_ads: false,
        fines: true,
        partner_services: true,
        other_accruals: true,
      });
    } else {
      setExpandedNodes({
        platform_services: true,
        commission: true,
        delivery_services: true,
        promotion_and_ads: true,
        fines: true,
        partner_services: true,
        other_accruals: true,
      });
    }
    setStoreFeeTab('tree');
    setStoreFeeDrawerOpen(true);
  };

  const rawAxis = get('date_axis', 'delivered');
  const dateAxis: DateAxis = rawAxis === 'ordered' || rawAxis === 'shipped' ? rawAxis : 'delivered';
  const dateAll = get('date_all') === '1';
  const rawDateFrom = get('date_from');
  const rawDateTo = get('date_to');
  const defaultMonthFrom = useMemo(() => dayjs().startOf('month').format('YYYY-MM-DD'), []);
  const defaultMonthTo = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const dateFrom = !dateAll && !rawDateFrom && !rawDateTo ? defaultMonthFrom : rawDateFrom;
  const dateTo = !dateAll && !rawDateFrom && !rawDateTo ? defaultMonthTo : rawDateTo;
  const fulfillmentType = get('fulfillment_type');
  const lifecycle = get('lifecycle');
  const completeness = get('completeness');
  const q = get('q');
  const [searchInput, setSearchInput] = useState(q);
  useEffect(() => {
    setSearchInput(q);
  }, [q]);
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === q) return;
    const timer = window.setTimeout(() => {
      updateParam({ q: trimmed || null, page: null });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, q, updateParam]);
  const page = Number(get('page', '1')) || 1;

  const stageOptions = STAGE_OPTIONS_BY_AXIS[dateAxis];
  const effectiveLifecycle = useMemo(() => {
    if (stageOptions.some((o) => o.value === lifecycle)) return lifecycle;
    if (dateAxis === 'delivered') return 'fulfilled';
    return '';
  }, [dateAxis, lifecycle, stageOptions]);

  const activePreset: ProfitPreset =
    dateAxis === 'delivered' ? 'delivered' : dateAxis === 'shipped' ? 'shipped_est' : 'all';

  const hasSubLifecycle =
    dateAxis === 'delivered' ? effectiveLifecycle !== 'fulfilled' : Boolean(effectiveLifecycle);
  const isSubsetFilter = Boolean(q.trim() || fulfillmentType || completeness || hasSubLifecycle);
  const hasExtraFilters = isSubsetFilter;

  const storesQuery = useQuery({
    queryKey: ['stores-select'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 200 } } });
      if (error) throw error;
      return data.items;
    },
  });

  const { storeId, setStoreId } = useRememberedStore(storesQuery.data);

  const ordersQuery = useQuery({
    queryKey: ['orders', storeId, dateAxis, dateFrom, dateTo, fulfillmentType, effectiveLifecycle, completeness, q, page],
    queryFn: async ({ signal }) => {
      const isReturnedAfterDelivery = effectiveLifecycle === 'returned_after_delivery';
      const isFulfilledClean = effectiveLifecycle === 'fulfilled_clean';
      const isUnshippedCancelled = effectiveLifecycle === 'unshipped_cancelled';
      const isInTransitCancelled = effectiveLifecycle === 'in_transit_cancelled';
      const { data, error } = await apiClient.GET('/api/orders', {
        params: {
          query: {
            store_id: storeId || undefined,
            date_axis: dateAxis,
            date_from: dateFrom || undefined,
            date_to: dateTo || undefined,
            fulfillment_type: fulfillmentType
              ? (fulfillmentType as components['schemas']['FulfillmentType'])
              : undefined,
            lifecycle_stage: isFulfilledClean
              ? 'fulfilled'
              : isUnshippedCancelled || isInTransitCancelled
                ? 'cancelled_or_returned'
                : !isReturnedAfterDelivery && effectiveLifecycle
                  ? (effectiveLifecycle as components['schemas']['LifecycleStage'])
                  : undefined,
            returned_after_delivery: isReturnedAfterDelivery ? true : isFulfilledClean ? false : undefined,
            unshipped_only: isUnshippedCancelled ? true : isInTransitCancelled ? false : undefined,
            completeness_status: completeness
              ? (completeness as components['schemas']['CompletenessStatus'])
              : undefined,
            q: q || undefined,
            page,
            page_size: 25,
          },
        },
        signal,
      });
      if (error) throw error;
      return data;
    },
  });

  const detailQuery = useQuery({
    queryKey: ['order-detail', selectedOrderId],
    enabled: Boolean(selectedOrderId),
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/orders/{order_id}', {
        params: { path: { order_id: selectedOrderId! } },
      });
      if (error) throw error;
      return data;
    },
  });

  const financeTreeQuery = useQuery({
    queryKey: ['order-finance-tree', storeId, dateFrom, dateTo],
    enabled: storeFeeDrawerOpen,
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/orders/finance-tree', {
        params: {
          query: {
            store_id: storeId || undefined,
            date_from: dateFrom || undefined,
            date_to: dateTo || undefined,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  const activeStoreName = useMemo(() => {
    if (!storeId) return '全部店铺';
    return storesQuery.data?.find((s) => s.id === storeId)?.name ?? '当前店铺';
  }, [storeId, storesQuery.data]);

  const recomputeMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST('/api/orders/recompute', {
        params: { query: { store_id: storeId || undefined } },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['orders'] });
      if (selectedOrderId) void qc.invalidateQueries({ queryKey: ['order-detail', selectedOrderId] });
    },
  });

  const exportUrl = useMemo(() => {
    const sp = new URLSearchParams();
    if (storeId) sp.set('store_id', storeId);
    sp.set('date_axis', dateAxis);
    if (dateFrom) sp.set('date_from', dateFrom);
    if (dateTo) sp.set('date_to', dateTo);
    if (fulfillmentType) sp.set('fulfillment_type', fulfillmentType);
    if (effectiveLifecycle === 'returned_after_delivery') {
      sp.set('returned_after_delivery', 'true');
    } else if (effectiveLifecycle === 'fulfilled_clean') {
      sp.set('lifecycle_stage', 'fulfilled');
      sp.set('returned_after_delivery', 'false');
    } else if (effectiveLifecycle === 'unshipped_cancelled') {
      sp.set('lifecycle_stage', 'cancelled_or_returned');
      sp.set('unshipped_only', 'true');
    } else if (effectiveLifecycle === 'in_transit_cancelled') {
      sp.set('lifecycle_stage', 'cancelled_or_returned');
      sp.set('unshipped_only', 'false');
    } else if (effectiveLifecycle) {
      sp.set('lifecycle_stage', effectiveLifecycle);
    }
    if (completeness) sp.set('completeness_status', completeness);
    if (q) sp.set('q', q);
    return `/api/orders/export.xlsx?${sp.toString()}`;
  }, [storeId, dateAxis, dateFrom, dateTo, fulfillmentType, effectiveLifecycle, completeness, q]);

  const exportAllPeriodUrl = useMemo(() => {
    const sp = new URLSearchParams();
    if (storeId) sp.set('store_id', storeId);
    sp.set('date_axis', 'ordered');
    if (dateFrom) sp.set('date_from', dateFrom);
    if (dateTo) sp.set('date_to', dateTo);
    return `/api/orders/export.xlsx?${sp.toString()}`;
  }, [storeId, dateFrom, dateTo]);

  const columns = useMemo<ColumnDef<OrderRow>[]>(
    () => [
      {
        header: '订单号 / 店铺',
        cell: ({ row }) => {
          const o = row.original;
          return (
            <div>
              <button
                type="button"
                onClick={() => setSelectedOrderId(o.id)}
                className="font-mono-num text-xs font-semibold text-[#18181B] underline decoration-[#D6D3CD] underline-offset-4 hover:decoration-[#18181B] cursor-pointer"
              >
                {o.posting_number}
              </button>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#8C877E]">
                <span>{o.store_name}</span>
                <span>·</span>
                <span>{o.market_country}</span>
                <span>·</span>
                <span>{o.fulfillment_type}</span>
              </div>
            </div>
          );
        },
      },
      {
        header: '状态与核算依据',
        cell: ({ row }) => {
          const o = row.original;
          const lc = o.is_returned_after_delivery
            ? { label: '签收后退货', tone: 'rose' as const }
            : o.lifecycle_stage === 'cancelled_or_returned'
              ? { label: o.shipped_date ? '在途取消' : '未发货取消', tone: 'rose' as const }
              : (LIFECYCLE_META[o.lifecycle_stage] ?? { label: o.lifecycle_stage, tone: 'neutral' as const });
          const cp = COMPLETENESS_META[o.completeness_status] ?? {
            label: o.completeness_status,
            tone: 'amber' as const,
          };
          return (
            <div className="flex flex-col items-start gap-1">
              <div className="flex items-center gap-1">
                <Badge tone={lc.tone}>{lc.label}</Badge>
                <Badge tone={cp.tone}>{cp.label}</Badge>
              </div>
              {o.missing_reasons.length > 0 ? (
                <span className="text-[11px] text-amber-700">
                  {o.missing_reasons.map((r) => MISSING_REASON_LABELS[r] || r).join('、')}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        header: '业务日期 (下/发/签)',
        cell: ({ row }) => {
          const o = row.original;
          return (
            <div className="space-y-0.5 text-[11px] font-mono-num text-[#57534E]">
              <div>下 {o.ordered_date || '—'}</div>
              {o.lifecycle_stage === 'pending_shipment' ? (
                <div className="text-[#A8A29E]" title="平台计划发货截止日（尚未实际发出）">
                  计发 {o.shipped_date || '—'}
                </div>
              ) : (
                <div>发 {o.shipped_date || '—'}</div>
              )}
              <div>签 {o.delivered_date || '—'}</div>
            </div>
          );
        },
      },
      {
        header: () => <div className="text-right">销售额 (CNY)</div>,
        id: 'gross_sales_cny',
        cell: ({ row }) => {
          const origCurrency = row.original.original_currency?.toUpperCase() || 'CNY';
          const origNum = Number(row.original.gross_sales_original);
          const cnyNum = row.original.gross_sales_cny !== null ? Number(row.original.gross_sales_cny) : null;
          const showOrigSubline =
            origCurrency !== 'CNY' || (cnyNum !== null && !Number.isNaN(origNum) && Math.abs(origNum - cnyNum) >= 0.01);
          return (
            <div className="text-right font-mono-num">
              <div className="font-medium text-[#18181B]">{formatMoney(row.original.gross_sales_cny)}</div>
              {showOrigSubline ? (
                <div className="text-[11px] text-[#8C877E]">
                  {origCurrency === 'CNY' ? '原单价 ' : ''}
                  {formatCurrency(row.original.gross_sales_original, origCurrency)}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        header: () => <div className="text-right">平台费用</div>,
        id: 'platform_fees_cny',
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-[#57534E]">
            {formatMoney(row.original.platform_fees_cny)}
          </div>
        ),
      },
      {
        header: () => <div className="text-right">采购成本</div>,
        id: 'purchase_cost_cny',
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-[#57534E]">
            {row.original.purchase_cost_cny !== null ? (
              formatMoney(row.original.purchase_cost_cny)
            ) : (
              <span className="text-xs font-medium text-amber-700">缺成本</span>
            )}
          </div>
        ),
      },
      {
        header: () => <div className="text-right">订单毛利</div>,
        id: 'net_profit_cny',
        cell: ({ row }) => {
          const val = row.original.net_profit_cny;
          if (val === null || val === undefined) {
            return <div className="text-right text-xs text-[#A8A29E]">—</div>;
          }
          const num = Number(val);
          return (
            <div className="text-right font-mono-num">
              <div className={`font-semibold ${num >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {formatMoney(val)}
              </div>
              {row.original.profit_margin_pct !== null ? (
                <div className="text-[11px] text-[#8C877E]">{row.original.profit_margin_pct}%</div>
              ) : null}
            </div>
          );
        },
      },
    ],
    [],
  );

  // Executive P&L Ribbon calculations (display proportions only, zero accounting recalculation)
  const summary = ordersQuery.data?.summary;
  const salesNum = Number(summary?.gross_sales_cny ?? 0);
  const feesNum = Number(summary?.platform_fees_cny ?? 0);
  const costNum = Number(summary?.purchase_cost_cny ?? 0);
  const profitNum = Number(summary?.net_profit_cny ?? 0);
  const storeFeesNum = Number(summary?.store_level_fees_cny ?? 0);
  const afterStoreNum = Number(summary?.net_profit_after_store_fees_cny ?? profitNum);
  const marginText = salesNum > 0 ? `${((profitNum / salesNum) * 100).toFixed(1)}%` : '—';
  const afterStoreMarginText = salesNum > 0 ? `${((afterStoreNum / salesNum) * 100).toFixed(1)}%` : '—';
  const accountedCount = (summary?.complete_count ?? 0) + (summary?.estimated_count ?? 0);
  const totalCount = summary?.order_count ?? 0;
  const coveragePct = totalCount > 0 ? ((accountedCount / totalCount) * 100).toFixed(1) : '100.0';

  const barBase = Math.max(salesNum, feesNum + costNum + Math.max(0, profitNum), 1);
  const feePct = Math.min(100, Math.max(0, (feesNum / barBase) * 100));
  const costPct = Math.min(100 - feePct, Math.max(0, (costNum / barBase) * 100));
  const profitPct = Math.min(100 - feePct - costPct, Math.max(0, (Math.max(0, profitNum) / barBase) * 100));

  const rangeValue: [Dayjs, Dayjs] | null =
    dateFrom && dateTo ? [dayjs(dateFrom), dayjs(dateTo)] : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#18181B]">订单经营利润</h1>
          <p className="mt-0.5 text-xs text-[#8C877E]">
            统一「一单到底」生命周期口径 · 每笔订单必扣 SKU 采购成本 · 缺项严格标为空绝不伪造 0
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canWrite ? (
            <Button
              variant="secondary"
              onClick={() => recomputeMutation.mutate()}
              disabled={recomputeMutation.isPending}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${recomputeMutation.isPending ? 'animate-spin' : ''}`} />
              重算利润
            </Button>
          ) : null}
          <div className="inline-flex items-center">
            <a href={exportUrl} download>
              <Button variant="secondary" className="rounded-r-none border-r-0">
                <Download className="h-3.5 w-3.5" />
                导出 Excel
              </Button>
            </a>
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  {
                    key: 'filtered',
                    label: (
                      <a href={exportUrl} download className="block">
                        导出当前筛选明细
                      </a>
                    ),
                  },
                  {
                    key: 'all_period',
                    label: (
                      <a href={exportAllPeriodUrl} download className="block">
                        导出该时段全部订单（含取消/退货）
                      </a>
                    ),
                  },
                ],
              }}
            >
              <Button variant="secondary" className="rounded-l-none px-2" aria-label="更多导出选项">
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
            </Dropdown>
          </div>
        </div>
      </div>

      {/* Profit View Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          value={activePreset}
          onChange={(val) => {
            const preset = String(val) as ProfitPreset;
            if (preset === 'delivered') {
              updateParam({ date_axis: 'delivered', lifecycle: 'fulfilled', page: null });
            } else if (preset === 'all') {
              updateParam({ date_axis: 'ordered', lifecycle: null, page: null });
            } else if (preset === 'shipped_est') {
              updateParam({ date_axis: 'shipped', lifecycle: null, page: null });
            }
          }}
          options={[
            { label: '已签收', value: 'delivered' },
            { label: '已发出', value: 'shipped_est' },
            { label: '全部订单', value: 'all' },
          ]}
        />
      </div>

      {/* Executive P&L Ribbon (Mercury / Ramp Signature Card) */}
      <Card className="p-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-[#8C877E]">订单毛利 (CNY)</span>
              <Badge tone={summary && summary.incomplete_count > 0 ? 'amber' : 'emerald'}>
                覆盖 {accountedCount}/{totalCount} 单 · {coveragePct}%
              </Badge>
              {summary && summary.incomplete_count > 0 ? (
                <button
                  type="button"
                  onClick={() => updateParam({ completeness: 'incomplete' })}
                  className="text-[11px] font-medium text-amber-700 underline underline-offset-2 hover:text-amber-900 cursor-pointer"
                >
                  {summary.incomplete_count} 单待补录 →
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  const targetMonth = (dateFrom || dayjs().format('YYYY-MM')).slice(0, 7);
                  navigate(`/settlement?month=${targetMonth}${storeId ? `&store_id=${encodeURIComponent(storeId)}` : ''}`);
                }}
                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#57534E] underline decoration-[#D6D3CD] underline-offset-2 hover:text-[#18181B] cursor-pointer"
              >
                去平台结算
                <ArrowUpRight className="h-3 w-3" />
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-3">
              <span
                className={`tabular-nums text-[30px] font-semibold tracking-tight leading-none ${
                  profitNum < 0 ? 'text-rose-700' : 'text-[#18181B]'
                }`}
              >
                {formatMoney(summary?.net_profit_cny)}
              </span>
              <span className="tabular-nums text-xs text-[#8C877E]">毛利率 {marginText}</span>
            </div>
            {!isSubsetFilter && storeFeesNum !== 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#8C877E]">经营净利</span>
                <span
                  className={`tabular-nums font-semibold ${
                    afterStoreNum < 0 ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  {formatMoney(summary?.net_profit_after_store_fees_cny)}
                </span>
                <span className="tabular-nums text-[11px] text-[#8C877E]">
                  （净利率 {afterStoreMarginText} · 已扣当期广告 {formatMoney(summary?.advertising_fees_cny)} + 订阅/服务{' '}
                  {formatMoney(summary?.store_service_fees_cny)}）
                </span>
              </div>
            ) : isSubsetFilter && storeFeesNum !== 0 ? (
              <div className="mt-2 text-[11px] text-[#8C877E]">
                当前为子集筛选，暂不扣减全店同期店铺级费用
              </div>
            ) : null}
          </div>

          <div className="grid shrink-0 grid-cols-2 gap-x-6 gap-y-4 border-t border-[#EFECE6] pt-4 sm:flex sm:flex-wrap sm:items-start sm:gap-6 lg:flex-nowrap lg:border-t-0 lg:pt-0">
            <div className="text-left lg:text-right">
              <div className="whitespace-nowrap text-[11px] text-[#8C877E]">销售额</div>
              <div className="mt-1 whitespace-nowrap tabular-nums text-base font-semibold text-[#18181B]">
                {formatMoney(summary?.gross_sales_cny)}
              </div>
              {summary && Number(summary.gross_sales_rub) !== 0 ? (
                <div className="mt-0.5 whitespace-nowrap font-mono-num text-[11px] text-[#8C877E]">
                  ≈ {formatCurrency(summary.gross_sales_rub, 'RUB')}
                </div>
              ) : null}
            </div>
            <div className="text-left lg:text-right">
              <Tooltip title="点击查看订单扣费明细">
                <button
                  type="button"
                  onClick={() => openFinanceTreeDrawer('order')}
                  className="group -mx-2 -my-1.5 rounded-[8px] px-2 py-1.5 text-left transition-colors hover:bg-[#F6F6F3] lg:text-right cursor-pointer"
                >
                  <div className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-[#8C877E] group-hover:text-[#18181B]">
                    <span className="underline decoration-dotted underline-offset-2">订单扣费</span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60 transition-opacity group-hover:opacity-100" />
                  </div>
                  <div className="mt-1 whitespace-nowrap tabular-nums text-base font-semibold text-amber-800">
                    {formatMoney(summary?.platform_fees_cny)}
                  </div>
                  {summary && Number(summary.platform_fees_rub) !== 0 ? (
                    <div className="mt-0.5 whitespace-nowrap font-mono-num text-[11px] text-[#8C877E]">
                      ≈ {formatCurrency(summary.platform_fees_rub, 'RUB')}
                    </div>
                  ) : null}
                </button>
              </Tooltip>
            </div>
            <div className="text-left lg:text-right">
              <div className="whitespace-nowrap text-[11px] text-[#8C877E]">货品成本</div>
              <div className="mt-1 whitespace-nowrap tabular-nums text-base font-semibold text-[#57534E]">
                {formatMoney(summary?.purchase_cost_cny)}
              </div>
            </div>
            <div className="text-left lg:text-right">
              <Tooltip title="点击查看广告/会员等店铺扣费明细">
                <button
                  type="button"
                  onClick={() => openFinanceTreeDrawer('store')}
                  className="group -mx-2 -my-1.5 rounded-[8px] px-2 py-1.5 text-left transition-colors hover:bg-[#F6F6F3] lg:text-right cursor-pointer"
                >
                  <div className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-[#8C877E] group-hover:text-[#18181B]">
                    <span className="underline decoration-dotted underline-offset-2">店铺扣费</span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60 transition-opacity group-hover:opacity-100" />
                  </div>
                  <div className="mt-1 whitespace-nowrap tabular-nums text-base font-semibold text-rose-700">
                    {formatMoney(summary?.store_level_fees_cny)}
                  </div>
                  {summary && Number(summary.store_level_fees_rub) !== 0 ? (
                    <div className="mt-0.5 whitespace-nowrap font-mono-num text-[11px] text-[#8C877E]">
                      ≈ {formatCurrency(summary.store_level_fees_rub, 'RUB')}
                    </div>
                  ) : null}
                </button>
              </Tooltip>
            </div>
          </div>
        </div>

        {/* 4-Color Proportional Breakdown Bar */}
        <div className="mt-5">
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#EFECE6]">
            {salesNum > 0 ? (
              <>
                <div
                  style={{ width: `${profitPct}%` }}
                  className="bg-emerald-600 transition-all duration-300"
                  title="订单毛利"
                />
                <div
                  style={{ width: `${costPct}%` }}
                  className="bg-[#57534E] transition-all duration-300"
                  title="SKU 采购成本"
                />
                <div
                  style={{ width: `${feePct}%` }}
                  className="bg-amber-500 transition-all duration-300"
                  title="平台费用"
                />
              </>
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-[#8C877E]">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-600" />
              订单毛利
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#57534E]" />
              货品成本
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              平台扣费
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#E6E5E0]" />
              结余
            </span>
          </div>
        </div>
      </Card>

      {/* Filter Bar powered by AntD 6 Charcoal Tokens */}
      <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[#E6E5E0] bg-white p-2.5 shadow-[0_1px_2px_rgba(24,24,27,0.03)]">
        <div className="relative w-40">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#8C877E]" />
          <Input
            className="pl-8"
            placeholder="单号 / SKU / 商品"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>

        <AntSelect
          showSearch
          placeholder="全部店铺"
          value={storeId}
          onChange={(v) => setStoreId(v || '')}
          style={{ width: 128 }}
          optionFilterProp="label"
          options={[
            { value: '', label: '全部店铺' },
            ...(storesQuery.data ?? []).map((s) => ({ value: s.id, label: s.name })),
          ]}
        />

        <AntSelect
          placeholder="全部模式"
          value={fulfillmentType}
          onChange={(v) => updateParam({ fulfillment_type: v || null, page: null })}
          style={{ width: 100 }}
          options={[
            { value: '', label: '全部模式' },
            { value: 'rFBS', label: 'rFBS' },
            { value: 'FBP', label: 'FBP' },
            { value: 'FBO', label: 'FBO' },
            ...(fulfillmentType === 'FBS' ? [{ value: 'FBS', label: 'FBS' }] : []),
          ]}
        />

        <RangePicker
          presets={DATE_PRESETS}
          value={rangeValue}
          style={{ width: 216 }}
          onChange={(vals) => {
            if (!vals || !vals[0] || !vals[1]) {
              updateParam({ date_all: '1', date_from: null, date_to: null, page: null });
            } else {
              updateParam({
                date_all: null,
                date_from: vals[0].format('YYYY-MM-DD'),
                date_to: vals[1].format('YYYY-MM-DD'),
                page: null,
              });
            }
          }}
          placeholder={['开始日期', '结束日期']}
        />

        <AntSelect
          placeholder="状态"
          value={effectiveLifecycle}
          onChange={(v) => updateParam({ lifecycle: v || null, page: null })}
          style={{ width: 144 }}
          options={stageOptions}
        />

        <AntSelect
          placeholder="全部完整度"
          value={completeness}
          onChange={(v) => updateParam({ completeness: v || null, page: null })}
          style={{ width: 110 }}
          options={[
            { value: '', label: '全部完整度' },
            { value: 'complete_actual', label: '费用已齐' },
            { value: 'estimated', label: '含估算' },
            { value: 'incomplete', label: '缺项待补' },
          ]}
        />

        {hasExtraFilters ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchInput('');
              updateParam({
                q: null,
                fulfillment_type: null,
                completeness: null,
                lifecycle: dateAxis === 'delivered' ? 'fulfilled' : null,
                page: null,
              });
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置
          </Button>
        ) : null}
      </div>

      {ordersQuery.isError ? (
        <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {extractErrorMessage(ordersQuery.error)}
        </div>
      ) : null}

      <DataTable
        columns={columns}
        data={ordersQuery.data?.items ?? []}
        loading={ordersQuery.isLoading}
        emptyText="当前筛选条件下暂无匹配订单，可切换日期范围或状态查看。"
        page={ordersQuery.data?.page ?? page}
        pageSize={ordersQuery.data?.page_size ?? 25}
        total={ordersQuery.data?.total ?? 0}
        onPageChange={(p) => updateParam({ page: String(p) })}
      />

      {/* Electronic Receipt Slide-Over Drawer */}
      <Drawer
        open={Boolean(selectedOrderId)}
        title={`订单明细 · ${detailQuery.data?.posting_number ?? ''}`}
        subtitle={
          detailQuery.data
            ? `${detailQuery.data.store_name} · ${detailQuery.data.market_country} · ${detailQuery.data.fulfillment_type}`
            : undefined
        }
        onClose={() => setSelectedOrderId(null)}
        widthClass="max-w-xl"
      >
        {detailQuery.isLoading ? (
          <div className="py-12 text-center text-xs text-[#8C877E]">加载中…</div>
        ) : detailQuery.data ? (
          <div className="space-y-5">
            {detailQuery.data.missing_reasons.length > 0 ? (
              <div className="rounded-[8px] border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-900">
                <strong>待补录项：</strong>
                {detailQuery.data.missing_reasons.map((r) => MISSING_REASON_LABELS[r] || r).join('、')}
              </div>
            ) : null}

            {/* Timeline & FX Snapshot */}
            <div className="grid grid-cols-3 gap-2.5 rounded-[10px] border border-[#E6E5E0] bg-[#FAF9F6] p-3 text-xs">
              <div>
                <div className="text-[11px] text-[#8C877E]">下单 / 发货 / 签收</div>
                <div className="mt-1 font-mono-num text-[11px] text-[#18181B]">
                  {detailQuery.data.ordered_date || '—'} ·{' '}
                  {detailQuery.data.lifecycle_stage === 'pending_shipment'
                    ? `计发 ${detailQuery.data.shipped_date || '—'}`
                    : detailQuery.data.shipped_date || '—'}{' '}
                  · {detailQuery.data.delivered_date || '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8C877E]">GOODS 汇率</div>
                <div className="mt-1 font-mono-num font-semibold text-[#18181B]">
                  {detailQuery.data.goods_rate_to_rub ? `1 : ${detailQuery.data.goods_rate_to_rub}` : '缺失'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8C877E]">SERVICES 汇率</div>
                <div className="mt-1 font-mono-num font-semibold text-[#18181B]">
                  {detailQuery.data.services_rate_to_rub ? `1 : ${detailQuery.data.services_rate_to_rub}` : '缺失'}
                </div>
              </div>
            </div>

            {/* Vertical Receipt Ledger */}
            <div className="rounded-[10px] border border-[#E6E5E0] bg-white p-4">
              {/* + Revenue */}
              <div className="flex items-baseline justify-between pb-3">
                <div>
                  <div className="text-xs font-semibold text-[#18181B]">+ 销售收入</div>
                  <div className="text-[11px] font-mono-num text-[#8C877E]">
                    原单价 {formatCurrency(detailQuery.data.gross_sales_original, detailQuery.data.original_currency)} (
                    {detailQuery.data.original_currency})
                  </div>
                </div>
                <div className="font-mono-num text-sm font-semibold text-[#18181B]">
                  {formatMoney(detailQuery.data.gross_sales_cny)}
                </div>
              </div>

              <div className="border-t border-dashed border-[#D6D3CD] py-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[#57534E]">
                  <span>− 平台费用明细</span>
                  <span className="font-mono-num text-amber-800">
                    -{formatMoney(detailQuery.data.platform_fees_cny)}
                  </span>
                </div>
                {detailQuery.data.breakdown
                  .filter((b) => b.category !== 'purchase_cost')
                  .map((b, idx) => (
                    <div key={`${b.category}-${idx}`} className="flex items-start justify-between gap-2 pl-2 text-xs">
                      <div>
                        <div className="flex items-center gap-1.5 text-[#18181B]">
                          <span>{b.label}</span>
                          <Badge
                            tone={
                              b.source === 'actual' ? 'emerald' : b.source === 'rule_estimate' ? 'blue' : 'amber'
                            }
                          >
                            {b.source === 'actual' ? '实际' : b.source === 'rule_estimate' ? '估算' : '缺失'}
                          </Badge>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#8C877E]">{b.formula}</div>
                      </div>
                      <div className="shrink-0 text-right font-mono-num text-xs text-[#57534E]">
                        {b.amount_original !== null ? formatCurrency(b.amount_original, b.currency) : '—'}
                      </div>
                    </div>
                  ))}
              </div>

              <div className="border-t border-dashed border-[#D6D3CD] py-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[#57534E]">
                  <span>− SKU 采购成本</span>
                  <span className="font-mono-num text-[#18181B]">
                    {detailQuery.data.purchase_cost_cny !== null
                      ? `-${formatMoney(detailQuery.data.purchase_cost_cny)}`
                      : '缺成本'}
                  </span>
                </div>
                {detailQuery.data.items.map((item) => (
                  <div key={item.sku} className="flex items-center justify-between gap-2 pl-2 text-xs">
                    <div>
                      <div className="font-medium text-[#18181B]">
                        {item.product_name || item.sku} × {item.quantity}
                      </div>
                      <div className="font-mono-num text-[11px] text-[#8C877E]">SKU: {item.sku}</div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const sid = detailQuery.data!.store_id;
                        setSelectedOrderId(null);
                        navigate(`/costs?store_id=${encodeURIComponent(sid)}&sku=${encodeURIComponent(item.sku)}`);
                      }}
                    >
                      维护成本
                      <ArrowUpRight className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>

              {/* = Net Profit */}
              <div className="border-t-2 border-[#18181B] pt-3 flex items-baseline justify-between">
                <div>
                  <div className="text-xs font-semibold text-[#18181B]">= 订单毛利 (CNY)</div>
                  <div className="text-[11px] text-[#8C877E]">
                    毛利率 {detailQuery.data.profit_margin_pct !== null ? `${detailQuery.data.profit_margin_pct}%` : '—'}
                  </div>
                </div>
                <div
                  className={`font-mono-num text-xl font-semibold ${
                    detailQuery.data.net_profit_cny === null
                      ? 'text-[#A8A29E]'
                      : Number(detailQuery.data.net_profit_cny) >= 0
                        ? 'text-emerald-700'
                        : 'text-rose-700'
                  }`}
                >
                  {formatMoney(detailQuery.data.net_profit_cny)}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>

      {/* Ozon-Style Platform Accrual Breakdown Tree Drawer */}
      <Drawer
        open={storeFeeDrawerOpen}
        onClose={() => setStoreFeeDrawerOpen(false)}
        title="平台费用明细"
        subtitle={`${activeStoreName} · ${dateFrom || '起始'} ~ ${dateTo || '至今'}`}
        widthClass="max-w-2xl"
      >
        {financeTreeQuery.isLoading ? (
          <div className="py-12 text-center text-sm text-[#8C877E]">加载中…</div>
        ) : financeTreeQuery.isError ? (
          <div className="rounded-[10px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            加载失败：{extractErrorMessage(financeTreeQuery.error)}
          </div>
        ) : financeTreeQuery.data ? (
          <div className="space-y-4">
            {/* Top Summary Strip */}
            <div className="grid grid-cols-2 gap-3 rounded-[10px] border border-[#E6E5E0] bg-[#FAF9F6] p-4">
              <div>
                <div className="text-[11px] text-[#8C877E]">净销售额（销售 − 退货）</div>
                <div className="mt-1 font-mono-num text-lg font-semibold text-[#18181B]">
                  {formatCurrency(financeTreeQuery.data.net_sales_rub, 'RUB')}
                </div>
                <div className="mt-0.5 font-mono-num text-[11px] text-[#8C877E]">
                  ≈ {formatMoney(financeTreeQuery.data.net_sales_cny)}
                </div>
              </div>
              <div className="border-l border-[#E6E5E0] pl-4 text-right">
                <div className="text-[11px] text-[#8C877E]">
                  平台应计净额 · {financeTreeQuery.data.total_count.toLocaleString()} 笔流水
                </div>
                <div className="mt-1 font-mono-num text-lg font-semibold text-emerald-700">
                  {formatCurrency(financeTreeQuery.data.net_accrual_rub, 'RUB')}
                </div>
                <div className="mt-0.5 font-mono-num text-[11px] text-[#8C877E]">
                  ≈ {formatMoney(financeTreeQuery.data.net_accrual_cny)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented
                size="small"
                value={storeFeeTab}
                onChange={(val) => setStoreFeeTab(val as 'tree' | 'daily')}
                options={[
                  { label: '应计费用明细树', value: 'tree' },
                  { label: `店铺级按日明细 (${financeTreeQuery.data.daily.length} 天)`, value: 'daily' },
                ]}
              />
              <div className="flex items-center gap-2">
                {storeFeeTab === 'tree' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      const allOpen = Object.values(expandedNodes).every(Boolean);
                      const next = !allOpen;
                      setExpandedNodes({
                        platform_services: next,
                        commission: next,
                        delivery_services: next,
                        promotion_and_ads: next,
                        fines: next,
                        partner_services: next,
                        other_accruals: next,
                      });
                    }}
                  >
                    {Object.values(expandedNodes).every(Boolean) ? '全部收起' : '全部展开'}
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const targetMonth = (dateFrom || dayjs().format('YYYY-MM-DD')).slice(0, 7);
                    setStoreFeeDrawerOpen(false);
                    navigate(`/settlement?month=${targetMonth}${storeId ? `&store_id=${encodeURIComponent(storeId)}` : ''}`);
                  }}
                >
                  去平台结算
                  <ArrowUpRight className="h-3 w-3" />
                </Button>
              </div>
            </div>

            {financeTreeQuery.data.total_count === 0 ? (
              <div className="rounded-[10px] border border-[#E6E5E0] bg-white py-10 text-center text-xs text-[#8C877E]">
                暂无费用流水
              </div>
            ) : storeFeeTab === 'tree' ? (
              <div className="rounded-[10px] border border-[#E6E5E0] bg-white divide-y divide-[#F0EEE9]">
                {financeTreeQuery.data.nodes.map((node) => (
                  <FinanceTreeRow
                    key={node.key}
                    node={node}
                    depth={0}
                    expandedNodes={expandedNodes}
                    onToggle={(k) =>
                      setExpandedNodes((prev) => ({
                        ...prev,
                        [k]: !prev[k],
                      }))
                    }
                  />
                ))}
              </div>
            ) : (
              <div className="overflow-hidden rounded-[10px] border border-[#E6E5E0] bg-white">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#EFECE6] bg-[#FAF9F6] text-[11px] font-medium text-[#8C877E]">
                      <th className="px-3 py-2 text-left">发生日期</th>
                      <th className="px-3 py-2 text-right">笔数</th>
                      <th className="px-3 py-2 text-right">广告</th>
                      <th className="px-3 py-2 text-right">订阅/服务</th>
                      <th className="px-3 py-2 text-right">合计 (CNY)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F3F1EC]">
                    {financeTreeQuery.data.daily.map((d) => (
                      <tr key={d.accrual_date} className="hover:bg-[#FAF9F6]">
                        <td className="px-3 py-2 font-mono-num text-[#18181B]">{d.accrual_date}</td>
                        <td className="px-3 py-2 text-right font-mono-num text-[#8C877E]">{d.transaction_count}</td>
                        <td className="px-3 py-2 text-right font-mono-num text-[#57534E]">
                          {Number(d.advertising_cny) !== 0 ? formatMoney(d.advertising_cny) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-num text-[#57534E]">
                          {Number(d.store_service_cny) !== 0 ? formatMoney(d.store_service_cny) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="font-mono-num font-semibold text-[#18181B]">{formatMoney(d.total_cny)}</div>
                          <div className="font-mono-num text-[10px] text-[#8C877E]">
                            {formatCurrency(d.total_rub, 'RUB')}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}

function FinanceTreeRow({
  node,
  depth,
  expandedNodes,
  onToggle,
}: {
  node: FinanceTreeNode;
  depth: number;
  expandedNodes: Record<string, boolean>;
  onToggle: (key: string) => void;
}) {
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const isExpanded = hasChildren && Boolean(expandedNodes[node.key]);
  const rubNum = Number(node.amount_rub);
  const isPositive = rubNum > 0;
  const isTopLevel = depth === 0;

  return (
    <div>
      <div
        onClick={hasChildren ? () => onToggle(node.key) : undefined}
        className={`flex items-start justify-between gap-3 px-4 py-3 transition-colors ${
          hasChildren ? 'cursor-pointer hover:bg-[#FAF9F6]' : ''
        } ${depth === 1 ? 'pl-8 bg-[#FCFCFA]' : depth >= 2 ? 'pl-12 bg-white' : ''}`}
      >
        <div className="flex min-w-0 items-start gap-2">
          {hasChildren ? (
            <span className="mt-0.5 text-[#8C877E]">
              {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </span>
          ) : (
            <span className="mt-2 h-px w-3 shrink-0 bg-[#E6E5E0]" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={
                  isTopLevel
                    ? 'text-[13px] font-semibold text-[#18181B]'
                    : depth === 1
                      ? 'text-xs font-semibold text-[#3F3F46]'
                      : 'text-xs text-[#3F3F46]'
                }
              >
                {node.label}
              </span>
              {node.is_store_level && depth > 0 ? (
                <span className="rounded bg-[#F3F1EC] px-1.5 py-0.5 text-[10px] font-medium text-[#78716C]">
                  店铺级
                </span>
              ) : null}
            </div>
            {node.subtitle ? (
              <div className="mt-0.5 truncate text-[11px] text-[#A8A29E]" title={node.subtitle}>
                {node.subtitle} · {node.transaction_count.toLocaleString()} 笔
              </div>
            ) : (
              <div className="mt-0.5 text-[11px] text-[#A8A29E]">
                {node.transaction_count.toLocaleString()} 笔
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 text-right">
          <div
            className={`font-mono-num ${
              isTopLevel ? 'text-sm font-semibold' : 'text-xs font-semibold'
            } ${isPositive ? 'text-emerald-700' : 'text-[#18181B]'}`}
          >
            {formatCurrency(node.amount_rub, 'RUB')}
          </div>
          <div className="mt-0.5 flex items-center justify-end gap-1.5">
            <span className="font-mono-num text-[11px] text-[#8C877E]">
              ≈ {formatMoney(node.amount_cny)}
            </span>
            {node.share_pct ? (
              <span className="rounded bg-[#F3F1EC] px-1.5 py-0.5 font-mono-num text-[10px] text-[#57534E]">
                {node.share_pct}%
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {hasChildren && isExpanded ? (
        <div className="border-t border-[#F3F1EC] divide-y divide-[#F6F5F1]">
          {node.children!.map((child) => (
            <FinanceTreeRow
              key={child.key}
              node={child}
              depth={depth + 1}
              expandedNodes={expandedNodes}
              onToggle={onToggle}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
