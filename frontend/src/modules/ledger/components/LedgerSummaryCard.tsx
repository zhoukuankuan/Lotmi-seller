import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { formatMoney } from '@/shared/utils/cn';

type LedgerSummary = components['schemas']['LedgerSummaryResponse'];

export function LedgerSummaryCard({
  summary,
  total,
}: {
  summary?: LedgerSummary;
  total: number;
}) {
  const netNum = summary?.net_balance_cny ? Number(summary.net_balance_cny) : 0;
  const opNum = summary?.operating_expense_cny ? Math.max(0, Number(summary.operating_expense_cny)) : 0;
  const purNum = summary?.purchase_payment_cny ? Math.max(0, Number(summary.purchase_payment_cny)) : 0;
  const expSum = opNum + purNum;
  const opPct = expSum > 0 ? Math.round((opNum / expSum) * 100) : 0;
  const purPct = expSum > 0 ? 100 - opPct : 0;

  return (
    <Card className="overflow-hidden">
      <div className="grid lg:grid-cols-12">
        {/* Left 9 Cols: Connected Cash Flow Equation */}
        <div className="lg:col-span-9 p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between md:gap-2">
            {/* Term 1: Total Inflow */}
            <div className="min-w-0 flex-1">
              <div className="flex min-h-[22px] flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">资金总流入 (CNY)</span>
                <Badge tone="emerald">拨入/收入</Badge>
              </div>
              <div className="mt-2 font-mono-num text-[22px] font-semibold tracking-tight text-emerald-700 leading-none">
                {formatMoney(summary?.total_inflow_cny)}
              </div>
              <div className="mt-2 font-mono-num text-xs text-muted-foreground">
                含备用金拨入 {formatMoney(summary?.reserve_inflow_cny)}
              </div>
            </div>

            {/* Operator: Minus */}
            <div className="hidden md:mt-7 md:flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground">
              −
            </div>

            {/* Term 2: Total Outflow */}
            <div className="min-w-0 flex-1">
              <div className="flex min-h-[22px] flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">资金总流出 (CNY)</span>
              </div>
              <div className="mt-2 font-mono-num text-[22px] font-semibold tracking-tight text-foreground leading-none">
                {formatMoney(summary?.total_outflow_cny)}
              </div>
              <div className="mt-2 text-xs text-muted-foreground">含运营支出与采购货款</div>
            </div>

            {/* Operator: Equals */}
            <div className="hidden md:mt-7 md:flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground">
              =
            </div>

            {/* Term 3: Net Balance */}
            <div className="min-w-0 flex-1">
              <div className="flex min-h-[22px] flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">资金净余额 (CNY)</span>
                <Badge tone={netNum < 0 ? 'rose' : 'neutral'}>{netNum < 0 ? '净流出' : '可用结余'}</Badge>
              </div>
              <div
                className={`mt-2 font-mono-num text-[28px] font-semibold tracking-tight leading-none ${
                  netNum < 0 ? 'text-red-600' : 'text-foreground'
                }`}
              >
                {formatMoney(summary?.net_balance_cny)}
              </div>
              <div className="mt-2 font-mono-num text-xs text-muted-foreground">
                当前筛选共 {total} 笔流水
              </div>
            </div>
          </div>
        </div>

        {/* Right 3 Cols: Outflow Structure Split */}
        <div className="lg:col-span-3 flex flex-col justify-center gap-3 border-t border-border bg-muted/20 p-5 lg:border-t-0 lg:border-l">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">支出结构</span>
            <span className="text-xs text-muted-foreground">占比构成</span>
          </div>

          <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
            {expSum > 0 ? (
              <>
                {opPct > 0 ? <div className="bg-amber-600 transition-all" style={{ width: `${opPct}%` }} /> : null}
                {purPct > 0 ? <div className="bg-primary transition-all" style={{ width: `${purPct}%` }} /> : null}
              </>
            ) : null}
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="h-2 w-2 rounded-full bg-amber-600" />
                运营支出
              </span>
              <span className="font-mono-num font-medium text-foreground">
                {formatMoney(summary?.operating_expense_cny)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="h-2 w-2 rounded-full bg-primary" />
                采购货款
              </span>
              <span className="font-mono-num font-medium text-foreground">
                {formatMoney(summary?.purchase_payment_cny)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}
