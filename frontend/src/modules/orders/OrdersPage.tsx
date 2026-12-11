import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Download, RefreshCw, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useRememberedStore, useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { KpiCard } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input, Select } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { formatMoney } from '@/shared/utils/cn';
import { useAuth } from '@/modules/auth/AuthContext';

type OrderRow = components['schemas']['OrderProfitRowResponse'];

const LIFECYCLE_META: Record<string, { label: string; tone: 'blue' | 'emerald' | 'neutral' | 'rose' }> = {
  in_transit: { label: '在途预估', tone: 'blue' },
  fulfilled: { label: '已履约', tone: 'emerald' },
  pending_shipment: { label: '待发货', tone: 'neutral' },
  cancelled_or_returned: { label: '取消/退货', tone: 'rose' },
};

const COMPLETENESS_META: Record<string, { label: string; tone: 'emerald' | 'blue' | 'amber' }> = {
  complete_actual: { label: '费用已齐', tone: 'emerald' },
  estimated: { label: '含规则估算', tone: 'blue' },
  incomplete: { label: '缺项待补', tone: 'amber' },
};

const MISSING_REASON_LABELS: Record<string, string> = {
  missing_cost: '缺 SKU 采购成本',
  missing_goods_rate: '缺 GOODS 汇率',
  missing_services_rate: '缺 SERVICES 汇率',
  not_computed: '尚未计算',
};

export function OrdersPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { get, set: updateParam } = useUrlFilters();
  const { storeId, setStoreId } = useRememberedStore();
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
                className="font-mono text-xs font-semibold text-indigo-600 hover:text-indigo-800 hover:underline cursor-pointer"
              >
                {o.posting_number}
              </button>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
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
        header: '生命周期 / 完整度',
        cell: ({ row }) => {
          const o = row.original;
          const lc = LIFECYCLE_META[o.lifecycle_stage] ?? { label: o.lifecycle_stage, tone: 'neutral' as const };
          const cp = COMPLETENESS_META[o.completeness_status] ?? { label: o.completeness_status, tone: 'amber' as const };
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
        header: '日期 (下单 / 发货 / 签收)',
        cell: ({ row }) => {
          const o = row.original;
          return (
            <div className="space-y-0.5 text-[11px] tabular-nums text-slate-600">
              <div>下：{o.ordered_date || '—'}</div>
              <div>发：{o.shipped_date || '—'}</div>
              <div>签：{o.delivered_date || '—'}</div>
            </div>
          );
        },
      },
      {
        header: '销售额 (CNY)',
        cell: ({ row }) => (
          <div className="text-right tabular-nums">
            <div className="font-medium text-slate-900">{formatMoney(row.original.gross_sales_cny)}</div>
            <div className="text-[11px] text-slate-400">
              {row.original.gross_sales_original} {row.original.original_currency}
            </div>
          </div>
        ),
      },
      {
        header: '平台费用 (CNY)',
        cell: ({ row }) => (
          <div className="text-right tabular-nums text-slate-700">
            {formatMoney(row.original.platform_fees_cny)}
          </div>
        ),
      },
      {
        header: '采购成本 (CNY)',
        cell: ({ row }) => (
          <div className="text-right tabular-nums text-slate-700">
            {row.original.purchase_cost_cny !== null ? (
              formatMoney(row.original.purchase_cost_cny)
            ) : (
              <span className="text-xs font-medium text-amber-600">缺成本</span>
            )}
          </div>
        ),
      },
      {
        header: '经营净利 (CNY)',
        cell: ({ row }) => {
          const val = row.original.net_profit_cny;
          if (val === null || val === undefined) {
            return <div className="text-right text-xs text-slate-400">—</div>;
          }
          const num = Number(val);
          return (
            <div className="text-right tabular-nums">
              <div className={`font-semibold ${num >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {formatMoney(val)}
              </div>
              {row.original.profit_margin_pct !== null ? (
                <div className="text-[11px] text-slate-400">{row.original.profit_margin_pct}%</div>
              ) : null}
            </div>
          );
        },
      },
    ],
    [],
  );

  const summary = ordersQuery.data?.summary;
  const coveragePct =
    summary && summary.order_count > 0
      ? (((summary.complete_count + summary.estimated_count) / summary.order_count) * 100).toFixed(1)
      : '100.0';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">订单经营利润</h1>
          <p className="text-xs text-slate-500">
            统一「一单到底」生命周期口径：每笔订单必扣 SKU 采购成本，缺成本或汇率严格标为空并提示补录。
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
              重算当前利润
            </Button>
          ) : null}
          <a href={exportUrl} download>
            <Button variant="secondary">
              <Download className="h-3.5 w-3.5" />
              导出 CSV
            </Button>
          </a>
        </div>
      </div>

      {/* Filter Toolbar (URL Query Synced) */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200/90 bg-white p-2.5 shadow-2xs">
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <Input
            className="pl-8"
            placeholder="搜索订单号 / SKU / 商品名"
            value={q}
            onChange={(e) => updateParam({ q: e.target.value })}
          />
        </div>
        <Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>
          <option value="">全部店铺</option>
          {(storesQuery.data ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select value={dateAxis} onChange={(e) => updateParam({ date_axis: e.target.value })}>
          <option value="ordered">按下单日期</option>
          <option value="shipped">按发货日期</option>
          <option value="delivered">按签收日期</option>
        </Select>
        <Input
          type="date"
          className="w-36"
          value={dateFrom}
          onChange={(e) => updateParam({ date_from: e.target.value })}
        />
        <span className="text-xs text-slate-400">至</span>
        <Input
          type="date"
          className="w-36"
          value={dateTo}
          onChange={(e) => updateParam({ date_to: e.target.value })}
        />
        <Select value={lifecycle} onChange={(e) => updateParam({ lifecycle: e.target.value })}>
          <option value="">全部阶段</option>
          <option value="in_transit">在途预估</option>
          <option value="fulfilled">已履约</option>
          <option value="pending_shipment">待发货</option>
          <option value="cancelled_or_returned">取消/退货</option>
        </Select>
        <Select value={completeness} onChange={(e) => updateParam({ completeness: e.target.value })}>
          <option value="">全部完整度</option>
          <option value="complete_actual">费用已齐</option>
          <option value="estimated">含规则估算</option>
          <option value="incomplete">缺项待补</option>
        </Select>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="已核算销售额 (CNY)"
          value={formatMoney(summary?.gross_sales_cny)}
          subtext={`共 ${summary?.order_count ?? 0} 单 · 核算覆盖率 ${coveragePct}%`}
        />
        <KpiCard
          label="平台费用 (CNY)"
          value={formatMoney(summary?.platform_fees_cny)}
          subtext={`费用已齐 ${summary?.complete_count ?? 0} 单 · 含估算 ${summary?.estimated_count ?? 0} 单`}
        />
        <KpiCard
          label="采购成本 (CNY)"
          value={formatMoney(summary?.purchase_cost_cny)}
          subtext={
            summary && summary.incomplete_count > 0 ? (
              <span className="text-amber-700">{summary.incomplete_count} 单缺成本或汇率</span>
            ) : (
              '全部订单成本齐备'
            )
          }
          tone={summary && summary.incomplete_count > 0 ? 'amber' : 'neutral'}
        />
        <KpiCard
          label="已核算经营净利 (CNY)"
          value={formatMoney(summary?.net_profit_cny)}
          subtext="不含广告、会员等店铺级费用"
          tone={summary && Number(summary.net_profit_cny) < 0 ? 'rose' : 'emerald'}
        />
      </div>

      {ordersQuery.isError ? (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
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

      {/* Order Profit Breakdown Modal */}
      <Modal
        open={Boolean(selectedOrderId)}
        title={`订单费用与利润追溯 · ${detailQuery.data?.posting_number ?? ''}`}
        subtitle={
          detailQuery.data
            ? `${detailQuery.data.store_name} · ${detailQuery.data.market_country} · ${detailQuery.data.fulfillment_type}`
            : undefined
        }
        onClose={() => setSelectedOrderId(null)}
        widthClass="max-w-2xl"
      >
        {detailQuery.isLoading ? (
          <div className="py-8 text-center text-xs text-slate-400">正在加载订单追溯明细…</div>
        ) : detailQuery.data ? (
          <div className="space-y-4">
            {detailQuery.data.missing_reasons.length > 0 ? (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                缺失项：
                {detailQuery.data.missing_reasons.map((r) => MISSING_REASON_LABELS[r] || r).join('、')}
              </div>
            ) : null}

            <div className="grid grid-cols-3 gap-2.5 text-xs">
              <div className="rounded-md bg-slate-50 p-2.5">
                <div className="text-slate-500">GOODS 汇率</div>
                <div className="mt-0.5 font-mono font-semibold">
                  {detailQuery.data.goods_rate_to_rub ? `1 CNY = ${detailQuery.data.goods_rate_to_rub} RUB` : '缺失'}
                </div>
              </div>
              <div className="rounded-md bg-slate-50 p-2.5">
                <div className="text-slate-500">SERVICES 汇率</div>
                <div className="mt-0.5 font-mono font-semibold">
                  {detailQuery.data.services_rate_to_rub ? `1 CNY = ${detailQuery.data.services_rate_to_rub} RUB` : '缺失'}
                </div>
              </div>
              <div className="rounded-md bg-slate-50 p-2.5">
                <div className="text-slate-500">经营净利 (CNY)</div>
                <div className="mt-0.5 font-mono font-semibold text-emerald-700">
                  {formatMoney(detailQuery.data.net_profit_cny)}
                </div>
              </div>
            </div>

            <div>
              <h3 className="mb-1.5 text-xs font-semibold text-slate-700">订单商品与快速维护成本</h3>
              <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                {detailQuery.data.items.map((item) => (
                  <div key={item.sku} className="flex items-center justify-between px-3 py-2 text-xs">
                    <div>
                      <div className="font-medium text-slate-900">
                        {item.product_name || item.sku} × {item.quantity}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">SKU: {item.sku}</div>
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
                      维护此 SKU 成本
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="mb-1.5 text-xs font-semibold text-slate-700">逐项费用与公式依据</h3>
              <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                {detailQuery.data.breakdown.map((b, idx) => (
                  <div key={`${b.category}-${idx}`} className="flex items-center justify-between px-3 py-2 text-xs">
                    <div>
                      <div className="flex items-center gap-1.5 font-medium text-slate-800">
                        <span>{b.label}</span>
                        <Badge
                          tone={
                            b.source === 'actual' ? 'emerald' : b.source === 'rule_estimate' ? 'blue' : 'amber'
                          }
                        >
                          {b.source === 'actual' ? '实际' : b.source === 'rule_estimate' ? '规则估算' : '缺失'}
                        </Badge>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">{b.formula}</div>
                    </div>
                    <div className="font-mono font-medium tabular-nums text-slate-900">
                      {b.amount_original !== null ? `${b.amount_original} ${b.currency}` : '—'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
