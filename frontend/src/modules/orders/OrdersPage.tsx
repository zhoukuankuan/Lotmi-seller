import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { DatePicker, Segmented, Select as AntSelect, Tooltip } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { ArrowUpRight, Download, RefreshCw, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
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
import { formatMoney } from '@/shared/utils/cn';

type OrderRow = components['schemas']['OrderProfitRowResponse'];

const { RangePicker } = DatePicker;

const LIFECYCLE_META: Record<string, { label: string; tone: 'blue' | 'emerald' | 'neutral' | 'rose' }> = {
  in_transit: { label: '在途预估', tone: 'blue' },
  fulfilled: { label: '已履约', tone: 'emerald' },
  pending_shipment: { label: '待发货', tone: 'neutral' },
  cancelled_or_returned: { label: '取消/退货', tone: 'rose' },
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

  const dateAxis = get('date_axis', 'ordered') as 'ordered' | 'shipped' | 'delivered';
  const dateFrom = get('date_from');
  const dateTo = get('date_to');
  const lifecycle = get('lifecycle');
  const completeness = get('completeness');
  const q = get('q');
  const page = Number(get('page', '1')) || 1;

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
    queryKey: ['orders', storeId, dateAxis, dateFrom, dateTo, lifecycle, completeness, q, page],
    queryFn: async ({ signal }) => {
      const { data, error } = await apiClient.GET('/api/orders', {
        params: {
          query: {
            store_id: storeId || undefined,
            date_axis: dateAxis,
            date_from: dateFrom || undefined,
            date_to: dateTo || undefined,
            lifecycle_stage: (lifecycle || undefined) as any,
            completeness_status: (completeness || undefined) as any,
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
    if (lifecycle) sp.set('lifecycle_stage', lifecycle);
    if (completeness) sp.set('completeness_status', completeness);
    if (q) sp.set('q', q);
    return `/api/orders/export.csv?${sp.toString()}`;
  }, [storeId, dateAxis, dateFrom, dateTo, lifecycle, completeness, q]);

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
          const lc = LIFECYCLE_META[o.lifecycle_stage] ?? { label: o.lifecycle_stage, tone: 'neutral' as const };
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
              <div>发 {o.shipped_date || '—'}</div>
              <div>签 {o.delivered_date || '—'}</div>
            </div>
          );
        },
      },
      {
        header: () => <div className="text-right">销售额 (CNY)</div>,
        id: 'gross_sales_cny',
        cell: ({ row }) => (
          <div className="text-right font-mono-num">
            <div className="font-medium text-[#18181B]">{formatMoney(row.original.gross_sales_cny)}</div>
            <div className="text-[11px] text-[#8C877E]">
              {row.original.gross_sales_original} {row.original.original_currency}
            </div>
          </div>
        ),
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
        header: () => <div className="text-right">经营净利</div>,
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
  const marginText = salesNum > 0 ? `${((profitNum / salesNum) * 100).toFixed(1)}%` : '—';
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
            <Tooltip title="按当前成本版本、汇率与费率规则重新计算订单利润快照">
              <Button
                variant="secondary"
                onClick={() => recomputeMutation.mutate()}
                disabled={recomputeMutation.isPending}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${recomputeMutation.isPending ? 'animate-spin' : ''}`} />
                重算利润
              </Button>
            </Tooltip>
          ) : null}
          <a href={exportUrl} download>
            <Button variant="secondary">
              <Download className="h-3.5 w-3.5" />
              导出 CSV
            </Button>
          </a>
        </div>
      </div>

      {/* Executive P&L Ribbon (Mercury / Ramp Signature Card) */}
      <Card className="p-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[#8C877E]">
                已核算经营净利 (CNY)
              </span>
              <Badge tone={summary && summary.incomplete_count > 0 ? 'amber' : 'emerald'}>
                核算覆盖 {accountedCount}/{totalCount} 单 · {coveragePct}%
              </Badge>
              {summary && summary.incomplete_count > 0 ? (
                <button
                  type="button"
                  onClick={() => updateParam({ completeness: 'incomplete' })}
                  className="text-[11px] font-medium text-amber-700 underline underline-offset-2 hover:text-amber-900 cursor-pointer"
                >
                  筛出 {summary.incomplete_count} 单待补录 →
                </button>
              ) : null}
            </div>
            <div className="mt-2 flex items-baseline gap-3">
              <span
                className={`tabular-nums text-[30px] font-semibold tracking-tight leading-none ${
                  profitNum < 0 ? 'text-rose-700' : 'text-[#18181B]'
                }`}
              >
                {formatMoney(summary?.net_profit_cny)}
              </span>
              <span className="tabular-nums text-xs text-[#8C877E]">综合净利率 {marginText}</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-6 border-t border-[#EFECE6] pt-4 lg:border-t-0 lg:pt-0">
            <div className="text-left lg:text-right">
              <div className="text-[11px] text-[#8C877E]">已核算销售额</div>
              <div className="mt-1 tabular-nums text-base font-semibold text-[#18181B]">
                {formatMoney(summary?.gross_sales_cny)}
              </div>
            </div>
            <div className="text-left lg:text-right">
              <div className="text-[11px] text-[#8C877E]">平台费用合计</div>
              <div className="mt-1 tabular-nums text-base font-semibold text-amber-800">
                {formatMoney(summary?.platform_fees_cny)}
              </div>
            </div>
            <div className="text-left lg:text-right">
              <div className="text-[11px] text-[#8C877E]">SKU 采购成本</div>
              <div className="mt-1 tabular-nums text-base font-semibold text-[#57534E]">
                {formatMoney(summary?.purchase_cost_cny)}
              </div>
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
                  title="经营净利"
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
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8C877E]">
            <div className="flex flex-wrap items-center gap-4">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                经营净利
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#57534E]" />
                采购成本
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                平台费用
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#E6E5E0]" />
                未归集/结余
              </span>
            </div>
            <span>不含广告、会员等店铺级费用（归入财务结算中心）</span>
          </div>
        </div>
      </Card>

      {/* Filter Bar powered by AntD 6 Charcoal Tokens */}
      <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[#E6E5E0] bg-white p-2.5 shadow-[0_1px_2px_rgba(24,24,27,0.03)]">
        <div className="relative w-44">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#8C877E]" />
          <Input
            className="pl-8"
            placeholder="单号 / SKU / 商品"
            value={q}
            onChange={(e) => updateParam({ q: e.target.value })}
          />
        </div>

        <AntSelect
          showSearch
          allowClear
          placeholder="全部店铺"
          value={storeId || undefined}
          onChange={(v) => setStoreId(v || '')}
          style={{ width: 136 }}
          optionFilterProp="label"
          options={(storesQuery.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
        />

        <Segmented
          value={dateAxis}
          onChange={(v) => updateParam({ date_axis: String(v) })}
          options={[
            { label: '下单', value: 'ordered' },
            { label: '发货', value: 'shipped' },
            { label: '签收', value: 'delivered' },
          ]}
        />

        <RangePicker
          presets={DATE_PRESETS}
          value={rangeValue}
          style={{ width: 220 }}
          onChange={(vals) => {
            if (!vals || !vals[0] || !vals[1]) {
              updateParam({ date_from: null, date_to: null });
            } else {
              updateParam({
                date_from: vals[0].format('YYYY-MM-DD'),
                date_to: vals[1].format('YYYY-MM-DD'),
              });
            }
          }}
          placeholder={['开始日期', '结束日期']}
        />

        <AntSelect
          allowClear
          placeholder="全部阶段"
          value={lifecycle || undefined}
          onChange={(v) => updateParam({ lifecycle: v || null })}
          style={{ width: 108 }}
          options={[
            { value: 'in_transit', label: '在途预估' },
            { value: 'fulfilled', label: '已履约' },
            { value: 'pending_shipment', label: '待发货' },
            { value: 'cancelled_or_returned', label: '取消/退货' },
          ]}
        />

        <AntSelect
          allowClear
          placeholder="全部完整度"
          value={completeness || undefined}
          onChange={(v) => updateParam({ completeness: v || null })}
          style={{ width: 112 }}
          options={[
            { value: 'complete_actual', label: '费用已齐' },
            { value: 'estimated', label: '含估算' },
            { value: 'incomplete', label: '缺项待补' },
          ]}
        />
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
        emptyText="当前筛选条件下暂无订单记录，请先在「店铺与同步」拉取订单。"
        page={ordersQuery.data?.page ?? page}
        pageSize={ordersQuery.data?.page_size ?? 25}
        total={ordersQuery.data?.total ?? 0}
        onPageChange={(p) => updateParam({ page: String(p) })}
      />

      {/* Electronic Receipt Slide-Over Drawer */}
      <Drawer
        open={Boolean(selectedOrderId)}
        title={`电子损益账单 · ${detailQuery.data?.posting_number ?? ''}`}
        subtitle={
          detailQuery.data
            ? `${detailQuery.data.store_name} · ${detailQuery.data.market_country} · ${detailQuery.data.fulfillment_type}`
            : undefined
        }
        onClose={() => setSelectedOrderId(null)}
        widthClass="max-w-xl"
      >
        {detailQuery.isLoading ? (
          <div className="py-12 text-center text-xs text-[#8C877E]">正在生成订单损益小票…</div>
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
                  {detailQuery.data.ordered_date || '—'} · {detailQuery.data.shipped_date || '—'} ·{' '}
                  {detailQuery.data.delivered_date || '—'}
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
                  <div className="text-[11px] text-[#8C877E]">
                    原币 {detailQuery.data.gross_sales_original} {detailQuery.data.original_currency}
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
                      <div className="font-mono-num text-xs text-[#57534E]">
                        {b.amount_original !== null ? `${b.amount_original} ${b.currency}` : '—'}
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
                  <div className="text-xs font-semibold text-[#18181B]">= 订单经营净利 (CNY)</div>
                  <div className="text-[11px] text-[#8C877E]">
                    净利率 {detailQuery.data.profit_margin_pct !== null ? `${detailQuery.data.profit_margin_pct}%` : '—'}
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
    </div>
  );
}
