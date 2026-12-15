import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { formatMoney } from '@/shared/utils/cn';

type MonthlySettlement = components['schemas']['MonthlySettlementResponse'];

export function SettlementSummaryCard({
  data,
  onGoMissingCosts,
}: {
  data?: MonthlySettlement;
  onGoMissingCosts: () => void;
}) {
  const netProfitNum = data?.settlement_net_profit_cny ? Number(data.settlement_net_profit_cny) : null;

  return (
    <Card className="p-5">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">本月净利润 (CNY)</span>
            {data?.is_locked ? <Badge tone="emerald">已关账</Badge> : <Badge tone="neutral">未关账</Badge>}
            <Badge tone={data && data.pending_cost_entries > 0 ? 'amber' : 'emerald'}>
              {data && data.pending_cost_entries > 0 ? `缺 ${data.pending_cost_entries} 条成本` : '成本已全覆盖'}
            </Badge>
            <Badge tone={data?.is_estimated_rate ? 'amber' : 'emerald'}>
              {data?.fx_rate_source === 'weighted_payout'
                ? `实付汇率 1:${data.fx_rate_used}`
                : data?.fx_rate_used
                  ? `暂估汇率 1:${data.fx_rate_used}`
                  : '缺汇率'}
            </Badge>
          </div>
          <div className="mt-2.5 flex flex-wrap items-baseline gap-4">
            <span
              className={`font-mono-num text-[28px] font-semibold tracking-tight leading-none ${
                netProfitNum !== null && netProfitNum < 0 ? 'text-red-600' : 'text-foreground'
              }`}
            >
              {formatMoney(data?.settlement_net_profit_cny)}
            </span>
            {data && data.pending_cost_entries > 0 ? (
              <button
                type="button"
                onClick={onGoMissingCosts}
                className="text-xs font-medium text-amber-700 underline underline-offset-4 hover:text-amber-900 cursor-pointer"
              >
                补录缺失成本 →
              </button>
            ) : null}
          </div>
        </div>

        <div className="grid shrink-0 grid-cols-2 gap-x-7 gap-y-4 border-t border-border pt-4 sm:grid-cols-4 lg:border-t-0 lg:pt-0">
          <div className="lg:text-right">
            <div className="whitespace-nowrap text-xs text-muted-foreground">平台应结</div>
            <div className="mt-1 font-mono-num text-[15px] font-semibold text-foreground">
              {formatMoney(data?.net_accrual_cny)}
            </div>
          </div>
          <div className="lg:text-right">
            <div className="whitespace-nowrap text-xs text-muted-foreground">货品成本</div>
            <div className="mt-1 font-mono-num text-[15px] font-semibold text-muted-foreground">
              {formatMoney(data?.accounted_cogs_cny)}
            </div>
          </div>
          <div className="lg:text-right">
            <div className="whitespace-nowrap text-xs text-muted-foreground">实到回款</div>
            <div className="mt-1 font-mono-num text-[15px] font-semibold text-emerald-700">
              {formatMoney(data?.confirmed_payout_cny)}
            </div>
          </div>
          <div className="lg:text-right">
            <div className="whitespace-nowrap text-xs text-muted-foreground">回款差额</div>
            <div className="mt-1 font-mono-num text-[15px] font-semibold text-muted-foreground">
              {formatMoney(data?.fx_payout_diff_cny)}
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}
