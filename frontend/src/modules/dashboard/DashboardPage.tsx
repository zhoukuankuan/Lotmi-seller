import { useQuery } from '@tanstack/react-query';
import { DatePicker, Select as AntSelect } from 'antd';
import dayjs from 'dayjs';
import { AlertCircle, ArrowRight, ArrowUpRight, CheckCircle2, ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '@/shared/api/client';
import { useStoreSelection } from '@/shared/hooks/useStores';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Card, StatCard } from '@/shared/ui/Card';
import { MonthlyTrendChart, type MonthlyTrendDatum } from '@/shared/ui/Chart';
import { PageLayout } from '@/shared/ui/PageLayout';
import { formatMoney } from '@/shared/utils/cn';

export function DashboardPage() {
  const navigate = useNavigate();
  const { get, set } = useUrlFilters();
  const periodMonth = get('month', dayjs().format('YYYY-MM'));
  const { storeId, setStoreId, storeOptions } = useStoreSelection();
  const [showNormalItems, setShowNormalItems] = useState(false);

  const overviewQuery = useQuery({
    queryKey: ['dashboard-overview', periodMonth, storeId],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/dashboard/overview', {
        params: { query: { period_month: periodMonth, store_id: storeId || undefined } },
      });
      if (error) throw error;
      return data;
    },
  });

  const ov = overviewQuery.data;
  const compProfit = ov?.comprehensive_net_profit_cny ? Number(ov.comprehensive_net_profit_cny) : null;
  const orderSales = ov?.order_sales_cny ? Number(ov.order_sales_cny) : 0;
  const orderProfit = ov?.order_profit_cny ? Number(ov.order_profit_cny) : null;
  const settlementProfit = ov?.settlement_profit_cny ? Number(ov.settlement_profit_cny) : null;

  const netMarginText =
    compProfit !== null && orderSales > 0 ? `${((compProfit / orderSales) * 100).toFixed(1)}%` : null;

  const monthStart = dayjs(`${periodMonth}-01`).startOf('month').format('YYYY-MM-DD');
  const monthEnd = dayjs(`${periodMonth}-01`).endOf('month').format('YYYY-MM-DD');
  const storeQueryParam = storeId ? `&store_id=${encodeURIComponent(storeId)}` : '';

  const trendData = useMemo<MonthlyTrendDatum[]>(
    () =>
      (ov?.trend ?? []).map((t) => ({
        month: t.month,
        sales: Number(t.order_sales_cny) || 0,
        profit: Number(t.order_profit_cny) || 0,
        expense: Number(t.operating_expense_cny) || 0,
      })),
    [ov?.trend],
  );

  const exceptions = ov?.exceptions ?? [];
  const activeExceptions = exceptions.filter((e) => e.count > 0);
  const normalExceptions = exceptions.filter((e) => e.count === 0);

  return (
    <PageLayout
      title="经营总览"
      actions={
        <>
          <DatePicker
            picker="month"
            allowClear={false}
            value={dayjs(periodMonth, 'YYYY-MM')}
            onChange={(d) => {
              if (d) set({ month: d.format('YYYY-MM') });
            }}
          />
          <AntSelect
            showSearch
            placeholder="全部店铺"
            value={storeId}
            onChange={(v) => setStoreId(v || '')}
            style={{ minWidth: 172 }}
            optionFilterProp="label"
            options={storeOptions}
          />
        </>
      }
    >
      {/* Layer 1: 4-Column Executive KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          prominent
          label={`综合净利润 (${periodMonth})`}
          value={formatMoney(ov?.comprehensive_net_profit_cny)}
          tone={compProfit !== null && compProfit < 0 ? 'rose' : 'neutral'}
          badge={
            netMarginText ? (
              <Badge tone={compProfit !== null && compProfit < 0 ? 'rose' : 'emerald'}>
                净利率 {netMarginText}
              </Badge>
            ) : null
          }
          subtext="平台净利润 − 站外日常支出"
        />

        <StatCard
          label={
            <span className="inline-flex items-center gap-1">
              订单毛利
              <ArrowUpRight className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" />
            </span>
          }
          value={formatMoney(ov?.order_profit_cny)}
          tone={orderProfit !== null && orderProfit < 0 ? 'rose' : 'neutral'}
          badge={<Badge tone="neutral">覆盖 {ov?.order_coverage_pct ?? '100.0'}%</Badge>}
          subtext={
            <span className="font-mono-num">
              销售额 {formatMoney(ov?.order_sales_cny)} · {ov?.order_count ?? 0} 单
            </span>
          }
          onClick={() => navigate(`/orders?date_from=${monthStart}&date_to=${monthEnd}${storeQueryParam}`)}
        />

        <StatCard
          label={
            <span className="inline-flex items-center gap-1">
              平台净利润
              <ArrowUpRight className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" />
            </span>
          }
          value={formatMoney(ov?.settlement_profit_cny)}
          tone={settlementProfit !== null && settlementProfit < 0 ? 'rose' : 'emerald'}
          badge={<Badge tone="neutral">成本 {ov?.settlement_coverage_pct ?? '100.0'}%</Badge>}
          subtext="已扣广告与平台杂费"
          onClick={() => navigate(`/settlement?month=${periodMonth}${storeQueryParam}`)}
        />

        <StatCard
          label={
            <span className="inline-flex items-center gap-1">
              站外日常支出
              <ArrowUpRight className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" />
            </span>
          }
          value={formatMoney(ov?.operating_expense_cny)}
          tone="amber"
          subtext="不含采购货款与备用金调拨"
          onClick={() => navigate(`/ledger?date_from=${monthStart}&date_to=${monthEnd}`)}
        />
      </div>

      {/* Layer 2: Primary Trend Chart (8 cols) + Prioritized Exceptions Hub (4 cols) */}
      <div className="grid gap-5 lg:grid-cols-12">
        <Card className="min-w-0 lg:col-span-8 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-foreground">近 6 个月经营趋势</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">销售额与订单毛利月度对比（CNY）</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-zinc-300" />
                销售额
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-zinc-900" />
                订单毛利
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-red-600" />
                亏损
              </span>
            </div>
          </div>
          <div className="p-5">
            <MonthlyTrendChart data={trendData} height={290} />
          </div>
        </Card>

        <Card className="min-w-0 lg:col-span-4 flex flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-foreground">待办提醒</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {activeExceptions.length > 0 ? `${activeExceptions.length} 类异常待处理` : '核对无异常'}
              </p>
            </div>
            <Badge tone={activeExceptions.length > 0 ? 'amber' : 'emerald'}>
              {activeExceptions.length > 0 ? `${activeExceptions.length} 项异常` : '全部正常'}
            </Badge>
          </div>

          <div className="flex-1 divide-y divide-border/70">
            {activeExceptions.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div className="mt-3 text-sm font-medium text-foreground">本月核心账务项均已齐备</div>
                <p className="mt-1 text-xs text-muted-foreground">成本、回款、同步与密钥状态全部正常</p>
              </div>
            ) : (
              activeExceptions.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-muted/40 transition-colors"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <AlertCircle
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        item.severity === 'rose' ? 'text-red-600' : 'text-amber-600'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-foreground">{item.title}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">{item.count} 项待处理</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(item.target_path)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer"
                  >
                    {item.action_label}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>

          {normalExceptions.length > 0 ? (
            <div className="border-t border-border bg-muted/30">
              <button
                type="button"
                onClick={() => setShowNormalItems((v) => !v)}
                className="flex w-full items-center justify-between px-5 py-2.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {showNormalItems ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  {activeExceptions.length > 0
                    ? `其余 ${normalExceptions.length} 项正常`
                    : `查看全部 ${normalExceptions.length} 项核对状态`}
                </span>
              </button>
              {showNormalItems ? (
                <div className="divide-y divide-border/60 border-t border-border bg-background">
                  {normalExceptions.map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-2 px-5 py-2.5 text-xs"
                    >
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        <span>{item.title}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => navigate(item.target_path)}
                        className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        查看
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </Card>
      </div>
    </PageLayout>
  );
}
