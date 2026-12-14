import { useQuery } from '@tanstack/react-query';
import { DatePicker, Select as AntSelect } from 'antd';
import dayjs from 'dayjs';
import { AlertCircle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '@/shared/api/client';
import { useRememberedStore, useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { PageLayout } from '@/shared/ui/PageLayout';
import { formatMoney } from '@/shared/utils/cn';

export function DashboardPage() {
  const navigate = useNavigate();
  const { get, set } = useUrlFilters();
  const periodMonth = get('month', dayjs().format('YYYY-MM'));

  const storesQuery = useQuery({
    queryKey: ['stores-select'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 200 } } });
      if (error) throw error;
      return data.items;
    },
  });

  const { storeId, setStoreId } = useRememberedStore(storesQuery.data);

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
  const maxTrendSales = Math.max(
    1,
    ...(ov?.trend ?? []).map((t) => Math.max(Number(t.order_sales_cny), Math.abs(Number(t.order_profit_cny)))),
  );

  return (
    <PageLayout
      title="经营总览与异常待办"
      subtitle={
        storeId
          ? '当前为单店视图（不含未指定店铺的公司公账费用）· 清除店铺筛选可查看公司全局净利'
          : '三层利润闭环汇总 · 综合经营净利仅扣减站外运营费用（绝不重复扣减采购货款与备用金调拨）'
      }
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
            allowClear
            placeholder="全部店铺汇总"
            value={storeId || undefined}
            onChange={(v) => setStoreId(v || '')}
            style={{ minWidth: 170 }}
            optionFilterProp="label"
            options={(storesQuery.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
          />
        </>
      }
    >
      {/* Executive 3-Layer KPI Strip */}
      <Card className="p-5">
        <div className="grid gap-6 lg:grid-cols-4">
          <div className="lg:border-r lg:border-[#EFECE6] lg:pr-6">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#8C877E]">
              综合经营净利 ({periodMonth})
            </div>
            <div
              className={`mt-2 tabular-nums text-[30px] font-semibold tracking-tight leading-none ${
                compProfit !== null && compProfit < 0 ? 'text-rose-700' : 'text-[#18181B]'
              }`}
            >
              {formatMoney(ov?.comprehensive_net_profit_cny)}
            </div>
            <div className="mt-2 text-[11px] text-[#8C877E]">平台结算净利 − 站外运营费用</div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8C877E]">第一层 · 订单经营利润</span>
              <Badge tone="neutral">覆盖 {ov?.order_coverage_pct ?? '100.0'}%</Badge>
            </div>
            <div className="mt-2 tabular-nums text-2xl font-semibold tracking-tight text-[#18181B]">
              {formatMoney(ov?.order_profit_cny)}
            </div>
            <div className="mt-1 text-[11px] tabular-nums text-[#8C877E]">
              销售额 {formatMoney(ov?.order_sales_cny)} · {ov?.order_count ?? 0} 单
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8C877E]">第二层 · 平台结算净利</span>
              <Badge tone="neutral">COGS {ov?.settlement_coverage_pct ?? '100.0'}%</Badge>
            </div>
            <div className="mt-2 tabular-nums text-2xl font-semibold tracking-tight text-emerald-700">
              {formatMoney(ov?.settlement_profit_cny)}
            </div>
            <div className="mt-1 text-[11px] text-[#8C877E]">含广告与店铺级费用、按加权实付汇率</div>
          </div>

          <div>
            <div className="text-[11px] text-[#8C877E]">站外运营费用 (资金账本)</div>
            <div className="mt-2 tabular-nums text-2xl font-semibold tracking-tight text-amber-800">
              {formatMoney(ov?.operating_expense_cny)}
            </div>
            <div className="mt-1 text-[11px] text-[#8C877E]">仅统计 operating_expense，不含货款</div>
          </div>
        </div>
      </Card>

      {/* Bento Dual-Column Workspace */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Unified Actionable Exceptions Hub */}
        <Card className="lg:col-span-5 overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#EFECE6] bg-[#FAF9F6] px-4 py-3">
            <span className="text-xs font-semibold text-[#18181B]">统一异常待办中心</span>
            <span className="text-[11px] text-[#8C877E]">点击直达处理</span>
          </div>
          <div className="divide-y divide-[#EFECE6]">
            {(ov?.exceptions ?? []).map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#FAF9F6] transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  {item.count > 0 ? (
                    <AlertCircle
                      className={`h-4 w-4 shrink-0 ${
                        item.severity === 'rose' ? 'text-rose-600' : 'text-amber-600'
                      }`}
                    />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  )}
                  <div>
                    <div className="text-xs font-medium text-[#18181B]">{item.title}</div>
                    <div className="mt-0.5 text-[11px] text-[#8C877E]">
                      {item.count > 0 ? `当前 ${item.count} 项待处理` : '状态健康，无需处理'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <Badge tone={item.count === 0 ? 'emerald' : item.severity === 'rose' ? 'rose' : 'amber'}>
                    {item.count}
                  </Badge>
                  {item.count > 0 ? (
                    <button
                      type="button"
                      onClick={() => navigate(item.target_path)}
                      className="inline-flex items-center gap-1 rounded-[6px] bg-[#18181B] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#27272A] cursor-pointer"
                    >
                      {item.action_label}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => navigate(item.target_path)}
                      className="inline-flex items-center gap-0.5 text-[11px] text-[#8C877E] hover:text-[#18181B] cursor-pointer"
                    >
                      查看
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Right: 6-Month Editorial Trend */}
        <Card className="lg:col-span-7 overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#EFECE6] bg-[#FAF9F6] px-4 py-3">
            <span className="text-xs font-semibold text-[#18181B]">近 6 个月经营趋势 (CNY)</span>
            <div className="flex items-center gap-3 text-[11px] text-[#8C877E]">
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#18181B]" />
                订单销售额
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                订单净利
              </span>
            </div>
          </div>
          <div className="p-4 space-y-3">
            {(ov?.trend ?? []).map((t) => {
              const sVal = Number(t.order_sales_cny);
              const pVal = Number(t.order_profit_cny);
              const sWidth = Math.min(100, (sVal / maxTrendSales) * 100);
              const pWidth = Math.min(100, (Math.max(0, pVal) / maxTrendSales) * 100);
              return (
                <div key={t.month} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono-num font-medium text-[#18181B]">{t.month}</span>
                    <div className="flex items-center gap-4 font-mono-num text-[11px]">
                      <span className="text-[#57534E]">销 {formatMoney(t.order_sales_cny)}</span>
                      <span className={pVal < 0 ? 'text-rose-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                        利 {formatMoney(t.order_profit_cny)}
                      </span>
                      <span className="text-[#8C877E]">费 {formatMoney(t.operating_expense_cny)}</span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-[#EFECE6] overflow-hidden">
                      <div style={{ width: `${sWidth}%` }} className="h-full bg-[#18181B] rounded-full" />
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#EFECE6] overflow-hidden">
                      <div style={{ width: `${pWidth}%` }} className="h-full bg-emerald-600 rounded-full" />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </PageLayout>
  );
}
