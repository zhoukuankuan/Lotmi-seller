import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { DatePicker, Dropdown, Select as AntSelect } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { ChevronDown, Download, RefreshCw, RotateCcw, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useStoreSelection } from '@/shared/hooks/useStores';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { FilterBar, NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { Tabs } from '@/shared/ui/Tabs';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';
import { FeeBreakdownSheet } from './components/FeeBreakdownSheet';
import { MISSING_REASON_LABELS, OrderReceiptSheet } from './components/OrderReceiptSheet';
import { OrderSummaryCard } from './components/OrderSummaryCard';

type OrderRow = components['schemas']['OrderProfitRowResponse'];
type RecomputeStatus = components['schemas']['RecomputeStatusResponse'];
type DateAxis = 'ordered' | 'shipped' | 'delivered';
type ProfitPreset = 'all' | 'delivered' | 'shipped_est';

const { RangePicker } = DatePicker;

const LIFECYCLE_META: Record<string, { label: string; tone: 'blue' | 'emerald' | 'neutral' | 'rose' }> = {
  in_transit: { label: '在途中', tone: 'blue' },
  fulfilled: { label: '已签收', tone: 'emerald' },
  pending_shipment: { label: '待发货', tone: 'neutral' },
  cancelled_or_returned: { label: '退货/取消', tone: 'rose' },
};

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

const DATE_PRESETS: { label: string; value: [Dayjs, Dayjs] }[] = [
  { label: '近 7 天', value: [dayjs().subtract(6, 'day'), dayjs()] },
  { label: '近 30 天', value: [dayjs().subtract(29, 'day'), dayjs()] },
  { label: '本月', value: [dayjs().startOf('month'), dayjs()] },
  { label: '上月', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] },
];

export function OrdersPage() {
  const { permissions } = useAuth();
  const canWrite = permissions.canRecomputeOrders;
  const canExport = permissions.canExport;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { get, set: updateParam } = useUrlFilters();
  const { storeId, setStoreId, storeOptions, activeStore } = useStoreSelection();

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

  const openFinanceTreeDrawer = (focus: 'store' | 'order') => {
    setExpandedNodes(
      focus === 'store'
        ? {
            platform_services: true,
            commission: false,
            delivery_services: false,
            promotion_and_ads: true,
            fines: false,
            partner_services: true,
            other_accruals: false,
          }
        : {
            platform_services: true,
            commission: true,
            delivery_services: true,
            promotion_and_ads: false,
            fines: true,
            partner_services: true,
            other_accruals: true,
          },
    );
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
  const page = Number(get('page', '1')) || 1;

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

  const stageOptions = STAGE_OPTIONS_BY_AXIS[dateAxis];
  const effectiveLifecycle = useMemo(() => {
    if (stageOptions.some((o) => o.value === lifecycle)) return lifecycle;
    return dateAxis === 'delivered' ? 'fulfilled' : '';
  }, [dateAxis, lifecycle, stageOptions]);

  const activePreset: ProfitPreset =
    dateAxis === 'delivered' ? 'delivered' : dateAxis === 'shipped' ? 'shipped_est' : 'all';

  const hasSubLifecycle =
    dateAxis === 'delivered' ? effectiveLifecycle !== 'fulfilled' : Boolean(effectiveLifecycle);
  const isSubsetFilter = Boolean(q.trim() || fulfillmentType || completeness || hasSubLifecycle);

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
        params: { query: { store_id: storeId || undefined, date_from: dateFrom || undefined, date_to: dateTo || undefined } },
      });
      if (error) throw error;
      return data;
    },
  });

  const [recomputeJob, setRecomputeJob] = useState<RecomputeStatus | null>(null);

  const recomputeMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST('/api/orders/recompute', {
        params: { query: { store_id: storeId || undefined } },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      setRecomputeJob(data);
    },
  });

  useEffect(() => {
    if (!recomputeJob || recomputeJob.status !== 'running') return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      const { data, error } = await apiClient.GET('/api/orders/recompute/{job_id}', {
        params: { path: { job_id: recomputeJob.job_id } },
      });
      if (cancelled || error || !data) return;
      setRecomputeJob(data);
      if (data.status === 'done') {
        void qc.invalidateQueries({ queryKey: ['orders'] });
        if (selectedOrderId) void qc.invalidateQueries({ queryKey: ['order-detail', selectedOrderId] });
        window.setTimeout(() => {
          setRecomputeJob((curr) => (curr?.job_id === data.job_id && curr.status === 'done' ? null : curr));
        }, 1800);
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [recomputeJob, qc, selectedOrderId]);

  const isRecomputing = recomputeMutation.isPending || recomputeJob?.status === 'running';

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
                className="font-mono-num text-[13px] font-semibold text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground cursor-pointer"
              >
                {o.posting_number}
              </button>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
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
              <div className="flex items-center gap-1.5">
                <Badge tone={lc.tone}>{lc.label}</Badge>
                <Badge tone={cp.tone}>{cp.label}</Badge>
              </div>
              {o.missing_reasons.length > 0 ? (
                <span className="text-xs text-amber-700">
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
            <div className="space-y-0.5 text-xs font-mono-num text-muted-foreground">
              <div>下 {o.ordered_date || '—'}</div>
              <div>
                {o.lifecycle_stage === 'pending_shipment' ? '计发' : '发'} {o.shipped_date || '—'}
              </div>
              <div className="text-foreground">签 {o.delivered_date || '—'}</div>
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
              <div className="font-medium text-foreground">{formatMoney(row.original.gross_sales_cny)}</div>
              {showOrigSubline ? (
                <div className="text-xs text-muted-foreground">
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
          <div className="text-right font-mono-num text-muted-foreground">
            {formatMoney(row.original.platform_fees_cny)}
          </div>
        ),
      },
      {
        header: () => <div className="text-right">采购成本</div>,
        id: 'purchase_cost_cny',
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-muted-foreground">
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
            return <div className="text-right text-xs text-muted-foreground">—</div>;
          }
          const num = Number(val);
          return (
            <div className="text-right font-mono-num">
              <div className={`font-semibold ${num >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                {formatMoney(val)}
              </div>
              {row.original.profit_margin_pct !== null ? (
                <div className="text-xs text-muted-foreground">{row.original.profit_margin_pct}%</div>
              ) : null}
            </div>
          );
        },
      },
    ],
    [],
  );

  const rangeValue: [Dayjs, Dayjs] | null = dateFrom && dateTo ? [dayjs(dateFrom), dayjs(dateTo)] : null;
  const goSettlement = () => {
    const targetMonth = (dateFrom || dayjs().format('YYYY-MM')).slice(0, 7);
    navigate(`/settlement?month=${targetMonth}${storeId ? `&store_id=${encodeURIComponent(storeId)}` : ''}`);
  };

  return (
    <PageLayout
      title="订单经营利润"
      actions={
        <>
          {canWrite ? (
            <Button
              variant="secondary"
              onClick={() => recomputeMutation.mutate()}
              disabled={isRecomputing}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRecomputing ? 'animate-spin' : ''}`} />
              {isRecomputing ? (
                <span>
                  重算中 <span className="font-mono-num">{recomputeJob?.progress_pct ?? 0}%</span>
                </span>
              ) : recomputeJob?.status === 'done' ? (
                <span>
                  重算完成 <span className="font-mono-num">100%</span>
                </span>
              ) : (
                '重算利润'
              )}
            </Button>
          ) : null}
          {canExport ? (
            <div className="inline-flex items-center">
              <a href={exportUrl} download>
                <Button className="rounded-r-none border-r border-primary-foreground/20">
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
                <Button className="rounded-l-none px-2.5" aria-label="更多导出选项">
                  <ChevronDown className="h-3.5 w-3.5" />
                </Button>
              </Dropdown>
            </div>
          ) : null}
        </>
      }
    >
      {/* Layer 1: Clean 2-Tier Summary Card */}
      <OrderSummaryCard
        summary={ordersQuery.data?.summary}
        isSubsetFilter={isSubsetFilter}
        onFilterIncomplete={() => updateParam({ completeness: 'incomplete' })}
        onGoSettlement={goSettlement}
        onOpenOrderFees={() => openFinanceTreeDrawer('order')}
        onOpenStoreFees={() => openFinanceTreeDrawer('store')}
      />

      {/* Layer 2: Compact Presets + Single-Row FilterBar */}
      <FilterBar className="justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={activePreset}
            onChange={(preset) => {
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

          <div className="h-5 w-px bg-border hidden sm:block" />

          <div className="relative w-44">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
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
            style={{ width: 136 }}
            optionFilterProp="label"
            options={storeOptions}
          />

          <AntSelect
            placeholder="全部模式"
            value={fulfillmentType}
            onChange={(v) => updateParam({ fulfillment_type: v || null, page: null })}
            style={{ width: 104 }}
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
            style={{ width: 224 }}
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
            style={{ width: 146 }}
            options={stageOptions}
          />

          <AntSelect
            placeholder="全部完整度"
            value={completeness}
            onChange={(v) => updateParam({ completeness: v || null, page: null })}
            style={{ width: 114 }}
            options={[
              { value: '', label: '全部完整度' },
              { value: 'complete_actual', label: '费用已齐' },
              { value: 'estimated', label: '含估算' },
              { value: 'incomplete', label: '缺项待补' },
            ]}
          />
        </div>

        {isSubsetFilter ? (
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
      </FilterBar>

      {ordersQuery.isError ? (
        <NoticeBanner tone="rose">{extractErrorMessage(ordersQuery.error)}</NoticeBanner>
      ) : null}

      {/* Layer 3: Orders Table */}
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

      <OrderReceiptSheet
        open={Boolean(selectedOrderId)}
        loading={detailQuery.isLoading}
        detail={detailQuery.data}
        onClose={() => setSelectedOrderId(null)}
        onMaintainCost={(sid, sku) => {
          setSelectedOrderId(null);
          navigate(`/costs?store_id=${encodeURIComponent(sid)}&sku=${encodeURIComponent(sku)}`);
        }}
      />

      <FeeBreakdownSheet
        open={storeFeeDrawerOpen}
        storeName={activeStore?.name ?? '全部店铺'}
        dateFrom={dateFrom}
        dateTo={dateTo}
        loading={financeTreeQuery.isLoading}
        errorText={financeTreeQuery.isError ? extractErrorMessage(financeTreeQuery.error) : null}
        data={financeTreeQuery.data}
        activeTab={storeFeeTab}
        onTabChange={setStoreFeeTab}
        expandedNodes={expandedNodes}
        onToggleNode={(k) => setExpandedNodes((prev) => ({ ...prev, [k]: !prev[k] }))}
        onToggleAll={() => {
          const next = !Object.values(expandedNodes).every(Boolean);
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
        onGoSettlement={() => {
          setStoreFeeDrawerOpen(false);
          goSettlement();
        }}
        onClose={() => setStoreFeeDrawerOpen(false)}
      />
    </PageLayout>
  );
}
