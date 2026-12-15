import { ArrowUpRight, ChevronDown, ChevronRight, CloudDownload, Plus, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';
import type { AccrualDrawerFilter } from './AccrualTransactionsDrawer';

type MonthlySettlement = components['schemas']['MonthlySettlementResponse'];
type PayoutItem = components['schemas']['PayoutResponse'];

export function PlatformAccrualCard({
  data,
  hasAccrualData,
  canWrite,
  storeId,
  syncing,
  onSync,
  onOpenFeeDrawer,
}: {
  data?: MonthlySettlement;
  hasAccrualData: boolean;
  canWrite: boolean;
  storeId: string;
  syncing: boolean;
  onSync: () => void;
  onOpenFeeDrawer: (filter: AccrualDrawerFilter) => void;
}) {
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const pa = data?.platform_accrual;

  return (
    <Card className="w-full min-w-0 flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-3">
        <div className="flex items-center gap-2">
          <h2 className="text-[13px] font-semibold text-foreground">平台账单收支</h2>
          {pa ? <Badge tone="neutral">{pa.currency}</Badge> : null}
        </div>
        {canWrite && storeId ? (
          <Button
            variant={hasAccrualData ? 'secondary' : 'primary'}
            size="sm"
            onClick={onSync}
            disabled={syncing}
          >
            <CloudDownload className={`h-3.5 w-3.5 ${syncing ? 'animate-pulse' : ''}`} />
            {syncing ? '同步中…' : '同步数据'}
          </Button>
        ) : null}
      </div>

      {!pa ? (
        <div className="flex-1 px-5 py-12 text-center text-xs text-muted-foreground">
          请选择月份后点击右上角「同步数据」拉取平台账单。
        </div>
      ) : (
        <div className="flex-1 divide-y divide-border/70 text-[13px]">
          {/* + Sales & Returns */}
          <div className="px-5 py-4">
            <div className="flex items-baseline justify-between gap-4">
              <span className="font-semibold text-foreground">+ 销售收入</span>
              <span className="font-mono-num text-base font-semibold text-foreground">
                {formatCurrency(pa.sales_and_returns, pa.currency)}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono-num text-xs text-muted-foreground">
              <span>正向销售 {formatCurrency(pa.positive_sales, pa.currency)}</span>
              {Number(pa.return_deductions) !== 0 ? (
                <span className="text-red-600">退货扣减 {formatCurrency(pa.return_deductions, pa.currency)}</span>
              ) : null}
            </div>
          </div>

          {/* - Platform Fees & Expandable Groups */}
          <div className="px-5 py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3 px-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-foreground">− 平台扣费</span>
                <button
                  type="button"
                  onClick={() => onOpenFeeDrawer({})}
                  className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline cursor-pointer"
                >
                  全部流水 <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
              <div className="flex items-baseline gap-3">
                <span className="font-mono-num text-base font-semibold text-amber-700">
                  {formatCurrency(pa.total_fees, pa.currency)}
                </span>
                <span
                  className="w-16 text-right font-mono-num text-xs font-medium text-muted-foreground"
                  title={pa.total_fee_rate_pct === null ? '销售收入 ≤ 0，无法计算占比' : '占销售收入比例'}
                >
                  {pa.total_fee_rate_pct !== null && pa.total_fee_rate_pct !== undefined
                    ? `${pa.total_fee_rate_pct}%`
                    : '—'}
                </span>
              </div>
            </div>

            <div className="mt-3 space-y-1">
              {pa.fee_groups.map((fg) => {
                const isExp = expandedGroup === fg.key;
                const groupItems = (data?.accrual_drilldown ?? []).filter((d) => d.group_key === fg.key);
                return (
                  <div key={fg.key} className="rounded-md border border-transparent hover:border-border">
                    <div
                      onClick={() => onOpenFeeDrawer({ groupKey: fg.key })}
                      className="group flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted/40 cursor-pointer"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                        <button
                          type="button"
                          aria-label={isExp ? '收起子项' : '展开子项'}
                          title={isExp ? '收起子项' : '展开子项'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedGroup(isExp ? null : fg.key);
                          }}
                          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                        >
                          {isExp ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </button>
                        <span className="font-medium text-foreground group-hover:underline">{fg.label}</span>
                        {groupItems.length > 0 ? (
                          <span className="font-mono-num text-xs text-muted-foreground">
                            ({groupItems.length})
                          </span>
                        ) : null}
                      </span>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="font-mono-num font-medium text-foreground">
                          {formatCurrency(fg.amount_original, pa.currency)}
                        </span>
                        <span
                          className="w-16 text-right font-mono-num text-xs text-muted-foreground"
                          title={fg.fee_rate_pct === null ? '销售收入 ≤ 0，无法计算占比' : '占销售收入比例'}
                        >
                          {fg.fee_rate_pct !== null && fg.fee_rate_pct !== undefined ? `${fg.fee_rate_pct}%` : '—'}
                        </span>
                      </div>
                    </div>
                    {isExp && groupItems.length > 0 ? (
                      <div className="mt-1 space-y-1 border-t border-border bg-muted/40 py-2 pl-3 pr-2 text-xs">
                        {groupItems.map((it) => (
                          <button
                            type="button"
                            key={`${it.operation_type}-${it.scope}`}
                            onClick={() =>
                              onOpenFeeDrawer({
                                groupKey: fg.key,
                                operationType: it.operation_type,
                                operationName: it.operation_type_name,
                                scope: it.scope === 'store' ? 'store' : 'order',
                              })
                            }
                            className="flex w-full items-center justify-between gap-2 rounded py-1 pl-1.5 pr-0 text-left transition-colors hover:bg-background cursor-pointer"
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <Badge tone={it.scope === 'store' ? 'amber' : 'neutral'}>
                                {it.scope === 'store' ? '店铺级' : '订单级'}
                              </Badge>
                              <span className="truncate text-foreground hover:underline" title={it.operation_type_name}>
                                {it.operation_type_name}
                              </span>
                              <span className="shrink-0 font-mono-num text-muted-foreground">({it.tx_count})</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-3">
                              <span className="font-mono-num font-medium text-foreground">
                                {formatCurrency(it.amount_original, pa.currency)}
                              </span>
                              <span
                                className="w-16 text-right font-mono-num text-xs text-muted-foreground"
                                title={it.fee_rate_pct === null ? '销售收入 ≤ 0，无法计算占比' : '占销售收入比例'}
                              >
                                {it.fee_rate_pct !== null && it.fee_rate_pct !== undefined ? `${it.fee_rate_pct}%` : '—'}
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    ) : isExp ? (
                      <div className="px-3 py-1.5 text-xs text-muted-foreground">该分项本月暂无明细流水</div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* = Net Original Accrual */}
          <div className="flex items-center justify-between gap-4 bg-muted/30 px-5 py-3.5">
            <span className="font-semibold text-foreground">= 平台应结原币</span>
            <span className="font-mono-num text-lg font-semibold text-emerald-700">
              {formatCurrency(pa.net_total, pa.currency)}
            </span>
          </div>

          {/* ÷ FX Rate -> CNY */}
          <div className="flex items-center justify-between gap-4 px-5 py-3 text-xs">
            <span className="text-muted-foreground">
              ÷ {data?.is_estimated_rate ? '暂估汇率' : '实付汇率'}{' '}
              <span className="font-mono-num font-medium text-foreground">{data?.fx_rate_used || '—'}</span>
            </span>
            <div className="text-right">
              <span className="mr-2 text-muted-foreground">折合人民币</span>
              <span className="font-mono-num text-sm font-semibold text-foreground">
                {formatMoney(data?.net_accrual_cny)}
              </span>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

export function PayoutsCard({
  data,
  payouts,
  needsPayoutConfirm,
  canWrite,
  storeId,
  importing,
  onImportFile,
  onOpenCreate,
  onOpenConfirm,
}: {
  data?: MonthlySettlement;
  payouts: PayoutItem[];
  needsPayoutConfirm: boolean;
  canWrite: boolean;
  storeId: string;
  importing: boolean;
  onImportFile: (file: File) => void;
  onOpenCreate: () => void;
  onOpenConfirm: (p: PayoutItem) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const currency = data?.platform_accrual?.currency ?? 'RUB';

  return (
    <Card className="w-full min-w-0 flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-3">
        <div className="flex items-center gap-2">
          <h2 className="text-[13px] font-semibold text-foreground">实际回款与汇率</h2>
          <Badge tone="neutral">{payouts.length} 笔</Badge>
        </div>
        {canWrite && storeId ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) onImportFile(f);
              }}
            />
            <Button variant="secondary" size="sm" onClick={onOpenCreate}>
              <Plus className="h-3.5 w-3.5" />
              手工录入
            </Button>
            <Button
              variant={needsPayoutConfirm ? 'primary' : 'secondary'}
              size="sm"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              {importing ? '导入中…' : '导入付款表'}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Effective FX Rate Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-5 py-2.5 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">当前生效汇率</span>
          <Badge tone={data?.is_estimated_rate ? 'amber' : 'emerald'}>
            {data?.fx_rate_source === 'weighted_payout'
              ? '实付汇率'
              : data?.fx_rate_used
                ? '暂估汇率'
                : '缺汇率'}
          </Badge>
        </div>
        <span className="font-mono-num font-semibold text-foreground">
          {data?.fx_rate_used ? `1 CNY = ${data.fx_rate_used} ${currency}` : '—'}
        </span>
      </div>

      <div className="flex-1 divide-y divide-border/70 flex flex-col">
        {payouts.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
            <div className="text-[13px] font-medium text-foreground">本月暂无回款记录</div>
            <p className="mt-1 text-xs text-muted-foreground">
              当前按暂估汇率折算；到账后可点击上方「导入付款表」或「手工录入」
            </p>
          </div>
        ) : (
          payouts.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-[13px]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono-num font-semibold text-foreground">{p.payout_date}</span>
                  <span className="text-xs text-muted-foreground">{p.store_name}</span>
                  {p.settlement_month && p.settlement_month !== p.payout_date.slice(0, 7) ? (
                    <Badge tone="amber">归属 {p.settlement_month}</Badge>
                  ) : (
                    <Badge tone="neutral">归属 {p.settlement_month || p.payout_date.slice(0, 7)}</Badge>
                  )}
                  <Badge tone={p.confirmed_cny ? 'emerald' : 'amber'}>
                    {p.confirmed_cny ? '已确认' : '待填 CNY'}
                  </Badge>
                </div>
                <div className="mt-1 font-mono-num text-xs text-muted-foreground">
                  原币 {formatCurrency(p.amount_original, p.currency)}
                  {p.comparison_rate ? ` · 1:${p.comparison_rate}` : ''}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                <span className="font-mono-num text-sm font-semibold text-emerald-700">
                  {formatMoney(p.confirmed_cny)}
                </span>
                {canWrite ? (
                  <Button variant="secondary" size="sm" onClick={() => onOpenConfirm(p)}>
                    {p.confirmed_cny ? '修改' : '确认 CNY'}
                  </Button>
                ) : null}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Bottom Summary Footer aligned with Left Card */}
      <div className="mt-auto flex items-center justify-between gap-4 border-t border-border bg-muted/20 px-5 py-3 text-xs">
        <span className="text-muted-foreground">
          实到合计{' '}
          <strong className="ml-1 font-mono-num text-emerald-700">{formatMoney(data?.confirmed_payout_cny)}</strong>
        </span>
        <span className="text-muted-foreground">
          较应结差额{' '}
          <strong className="ml-1 font-mono-num text-foreground">{formatMoney(data?.fx_payout_diff_cny)}</strong>
        </span>
      </div>
    </Card>
  );
}
