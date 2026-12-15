import { Tooltip } from 'antd';
import { ArrowUpRight } from 'lucide-react';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';

type OrdersSummary = components['schemas']['OrderProfitSummary'];

export function OrderSummaryCard({
  summary,
  isSubsetFilter,
  onFilterIncomplete,
  onGoSettlement,
  onOpenOrderFees,
  onOpenStoreFees,
}: {
  summary?: OrdersSummary;
  isSubsetFilter: boolean;
  onFilterIncomplete: () => void;
  onGoSettlement: () => void;
  onOpenOrderFees: () => void;
  onOpenStoreFees: () => void;
}) {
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

  return (
    <Card className="overflow-hidden">
      {/* Primary Row: Core Margin + 4 Key Breakdowns */}
      <div className="flex flex-col gap-5 p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">订单毛利 (CNY)</span>
            <Badge tone={summary && summary.incomplete_count > 0 ? 'amber' : 'emerald'}>
              覆盖 {accountedCount}/{totalCount} 单 · {coveragePct}%
            </Badge>
            {summary && summary.incomplete_count > 0 ? (
              <button
                type="button"
                onClick={onFilterIncomplete}
                className="text-xs font-medium text-amber-700 underline underline-offset-4 hover:text-amber-900 cursor-pointer"
              >
                {summary.incomplete_count} 单待补录 →
              </button>
            ) : null}
          </div>

          <div className="mt-2.5 flex flex-wrap items-baseline gap-3">
            <span
              className={`font-mono-num text-[28px] font-semibold tracking-tight leading-none ${
                profitNum < 0 ? 'text-red-600' : 'text-foreground'
              }`}
            >
              {formatMoney(summary?.net_profit_cny)}
            </span>
            <span className="font-mono-num text-xs font-medium text-muted-foreground">毛利率 {marginText}</span>
          </div>
        </div>

        <div className="grid shrink-0 grid-cols-2 gap-x-7 gap-y-4 border-t border-border pt-4 sm:grid-cols-4 lg:border-t-0 lg:pt-0">
          <div className="lg:text-right">
            <div className="whitespace-nowrap text-xs text-muted-foreground">销售额</div>
            <div className="mt-1 whitespace-nowrap font-mono-num text-[16px] font-semibold text-foreground">
              {formatMoney(summary?.gross_sales_cny)}
            </div>
            {summary && Number(summary.gross_sales_rub) !== 0 ? (
              <div className="mt-0.5 whitespace-nowrap font-mono-num text-xs text-muted-foreground">
                ≈ {formatCurrency(summary.gross_sales_rub, 'RUB')}
              </div>
            ) : null}
          </div>

          <div className="lg:text-right">
            <Tooltip title="点击查看订单扣费明细">
              <button
                type="button"
                onClick={onOpenOrderFees}
                className="group -mx-2 -my-1.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted lg:text-right cursor-pointer"
              >
                <div className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground group-hover:text-foreground">
                  <span className="underline decoration-dotted underline-offset-4">订单扣费</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
                </div>
                <div className="mt-1 whitespace-nowrap font-mono-num text-[16px] font-semibold text-amber-700">
                  {formatMoney(summary?.platform_fees_cny)}
                </div>
                {summary && Number(summary.platform_fees_rub) !== 0 ? (
                  <div className="mt-0.5 whitespace-nowrap font-mono-num text-xs text-muted-foreground">
                    ≈ {formatCurrency(summary.platform_fees_rub, 'RUB')}
                  </div>
                ) : null}
              </button>
            </Tooltip>
          </div>

          <div className="lg:text-right">
            <div className="whitespace-nowrap text-xs text-muted-foreground">货品成本</div>
            <div className="mt-1 whitespace-nowrap font-mono-num text-[16px] font-semibold text-foreground">
              {formatMoney(summary?.purchase_cost_cny)}
            </div>
          </div>

          <div className="lg:text-right">
            <Tooltip title="点击查看广告/会员等店铺扣费明细">
              <button
                type="button"
                onClick={onOpenStoreFees}
                className="group -mx-2 -my-1.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted lg:text-right cursor-pointer"
              >
                <div className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground group-hover:text-foreground">
                  <span className="underline decoration-dotted underline-offset-4">店铺扣费</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
                </div>
                <div className="mt-1 whitespace-nowrap font-mono-num text-[16px] font-semibold text-red-600">
                  {formatMoney(summary?.store_level_fees_cny)}
                </div>
                {summary && Number(summary.store_level_fees_rub) !== 0 ? (
                  <div className="mt-0.5 whitespace-nowrap font-mono-num text-xs text-muted-foreground">
                    ≈ {formatCurrency(summary.store_level_fees_rub, 'RUB')}
                  </div>
                ) : null}
              </button>
            </Tooltip>
          </div>
        </div>
      </div>

      {/* Secondary Footer Strip: After-Store Profit + Composition Bar */}
      <div className="flex flex-col gap-3 border-t border-border bg-muted/30 px-5 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {!isSubsetFilter && storeFeesNum !== 0 ? (
            <>
              <span className="text-muted-foreground">扣店铺费经营净利</span>
              <span
                className={`font-mono-num text-[13px] font-semibold ${
                  afterStoreNum < 0 ? 'text-red-600' : 'text-emerald-700'
                }`}
              >
                {formatMoney(summary?.net_profit_after_store_fees_cny)}
              </span>
              <span className="font-mono-num text-muted-foreground">
                净利率 {afterStoreMarginText}（广告 {formatMoney(summary?.advertising_fees_cny)} + 服务{' '}
                {formatMoney(summary?.store_service_fees_cny)}）
              </span>
            </>
          ) : isSubsetFilter && storeFeesNum !== 0 ? (
            <span className="text-muted-foreground">当前为子集筛选，不扣减全店同期店铺级费用</span>
          ) : (
            <span className="text-muted-foreground">同期暂无店铺级费用扣减</span>
          )}
          <button
            type="button"
            onClick={onGoSettlement}
            className="inline-flex items-center gap-0.5 font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground cursor-pointer"
          >
            去平台结算
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-3 lg:w-72 shrink-0">
          <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-zinc-200">
            {salesNum > 0 ? (
              <>
                <div style={{ width: `${profitPct}%` }} className="bg-emerald-600 transition-all" title="订单毛利" />
                <div style={{ width: `${costPct}%` }} className="bg-zinc-700 transition-all" title="货品成本" />
                <div style={{ width: `${feePct}%` }} className="bg-amber-500 transition-all" title="平台扣费" />
              </>
            ) : null}
          </div>
          <div className="flex items-center gap-2.5 text-xs text-muted-foreground shrink-0">
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-600" />
              毛利
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-zinc-700" />
              成本
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              扣费
            </span>
          </div>
        </div>
      </div>
    </Card>
  );
}
