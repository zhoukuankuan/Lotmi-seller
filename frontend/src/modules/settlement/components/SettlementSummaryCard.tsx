import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';

type MonthlySettlement = components['schemas']['MonthlySettlementResponse'];

export function SettlementSummaryCard({
  data,
  payoutCount,
  confirmedPayoutCount,
  onGoMissingCosts,
}: {
  data?: MonthlySettlement;
  payoutCount: number;
  confirmedPayoutCount: number;
  onGoMissingCosts: () => void;
}) {
  const pa = data?.platform_accrual;
  const netProfitNum = data?.settlement_net_profit_cny ? Number(data.settlement_net_profit_cny) : null;
  const fxRateNum = data?.fx_rate_used ? Number(data.fx_rate_used) : 0;
  const salesOrigNum = pa?.sales_and_returns ? Number(pa.sales_and_returns) : 0;
  const salesCnyApprox = fxRateNum > 0 && salesOrigNum > 0 ? salesOrigNum / fxRateNum : 0;
  const netMarginText =
    netProfitNum !== null && salesCnyApprox > 0 ? `${((netProfitNum / salesCnyApprox) * 100).toFixed(1)}%` : null;
  const payoutsAllConfirmed = payoutCount > 0 && confirmedPayoutCount === payoutCount;

  return (
    <Card className="overflow-hidden">
      <div className="grid lg:grid-cols-12">
        {/* Left 9 Cols: Connected Profit Equation */}
        <div className="lg:col-span-9 p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between md:gap-2">
            {/* Term 1: Net Accrual (CNY) */}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">平台应结 (CNY)</span>
                <Badge tone={data?.is_estimated_rate ? 'amber' : 'emerald'}>
                  {data?.fx_rate_source === 'weighted_payout'
                    ? '实付汇率'
                    : data?.fx_rate_used
                      ? '暂估汇率'
                      : '缺汇率'}
                </Badge>
              </div>
              <div className="mt-2 font-mono-num text-[22px] font-semibold tracking-tight text-foreground leading-none">
                {formatMoney(data?.net_accrual_cny)}
              </div>
              <div className="mt-2 truncate font-mono-num text-xs text-muted-foreground">
                {pa ? `${formatCurrency(pa.net_total, pa.currency)} ÷ ${data?.fx_rate_used || '—'}` : '—'}
              </div>
            </div>

            {/* Operator: Minus */}
            <div className="hidden md:flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground">
              −
            </div>

            {/* Term 2: Accounted COGS */}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">货品成本 (COGS)</span>
                {data && data.pending_cost_entries > 0 ? (
                  <button
                    type="button"
                    onClick={onGoMissingCosts}
                    className="text-xs font-medium text-amber-700 underline underline-offset-4 hover:text-amber-900 cursor-pointer"
                  >
                    缺 {data.pending_cost_entries} 条，去补录 →
                  </button>
                ) : null}
              </div>
              <div className="mt-2 font-mono-num text-[22px] font-semibold tracking-tight text-foreground leading-none">
                {formatMoney(data?.accounted_cogs_cny)}
              </div>
              <div className="mt-2 truncate font-mono-num text-xs text-muted-foreground">
                {data?.total_cogs_entries ?? 0} 条 · 覆盖 {data?.sales_coverage_pct ?? '100.0'}%
              </div>
            </div>

            {/* Operator: Equals */}
            <div className="hidden md:flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground">
              =
            </div>

            {/* Term 3: Net Profit (CNY) */}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">本月净利润 (CNY)</span>
                <Badge tone={data?.is_locked ? 'emerald' : 'neutral'}>
                  {data?.is_locked ? '已关账' : '未关账'}
                </Badge>
              </div>
              <div
                className={`mt-2 font-mono-num text-[28px] font-semibold tracking-tight leading-none ${
                  netProfitNum !== null && netProfitNum < 0 ? 'text-red-600' : 'text-foreground'
                }`}
              >
                {formatMoney(data?.settlement_net_profit_cny)}
              </div>
              <div className="mt-2 truncate font-mono-num text-xs text-muted-foreground">
                {netMarginText ? `净利率 ${netMarginText}` : '平台应结 − 货品成本'}
              </div>
            </div>
          </div>
        </div>

        {/* Right 3 Cols: Cash Payout Verification */}
        <div className="lg:col-span-3 flex flex-col justify-center border-t border-border bg-muted/20 p-5 lg:border-t-0 lg:border-l">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">实际到账回款 (CNY)</span>
            <Badge tone={payoutsAllConfirmed ? 'emerald' : 'amber'}>
              {confirmedPayoutCount}/{payoutCount} 笔已确认
            </Badge>
          </div>
          <div className="mt-2 font-mono-num text-[22px] font-semibold tracking-tight text-emerald-700 leading-none">
            {formatMoney(data?.confirmed_payout_cny)}
          </div>
          <div className="mt-2 font-mono-num text-xs text-muted-foreground">
            较应结差额 {formatMoney(data?.fx_payout_diff_cny)}
          </div>
        </div>
      </div>
    </Card>
  );
}
