import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, CloudDownload, Plus, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';

type MonthlySettlement = components['schemas']['MonthlySettlementResponse'];
type PayoutItem = components['schemas']['PayoutResponse'];

export function AccrualStepPanel({
  data,
  canWrite,
  storeId,
  syncing,
  onSync,
  onNext,
}: {
  data?: MonthlySettlement;
  canWrite: boolean;
  storeId: string;
  syncing: boolean;
  onSync: () => void;
  onNext: () => void;
}) {
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const pa = data?.platform_accrual;

  return (
    <div className="space-y-4">
      {pa ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-3">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-foreground">平台账单明细</span>
              <Badge tone="neutral">{pa.currency}</Badge>
            </div>
            {canWrite && storeId ? (
              <Button size="sm" onClick={onSync} disabled={syncing}>
                <CloudDownload className={`h-3.5 w-3.5 ${syncing ? 'animate-pulse' : ''}`} />
                {syncing ? '同步中…' : '同步数据'}
              </Button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 divide-y divide-border md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="p-5">
              <div className="text-xs font-medium text-muted-foreground">销售额</div>
              <div className="mt-1.5 font-mono-num text-xl font-semibold tracking-tight text-foreground">
                {formatCurrency(pa.sales_and_returns, pa.currency)}
              </div>
              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono-num text-muted-foreground">
                <span>正向销售 {formatCurrency(pa.positive_sales, pa.currency)}</span>
                {Number(pa.return_deductions) !== 0 ? (
                  <span className="text-red-600">
                    退货扣减 {formatCurrency(pa.return_deductions, pa.currency)}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="p-5">
              <div className="text-xs font-medium text-muted-foreground">平台扣费</div>
              <div className="mt-1.5 font-mono-num text-xl font-semibold tracking-tight text-amber-700">
                {formatCurrency(pa.total_fees, pa.currency)}
              </div>
              <div className="mt-3 space-y-1">
                {pa.fee_groups.map((fg) => {
                  const isExp = expandedGroup === fg.key;
                  const groupItems = (data?.accrual_drilldown ?? []).filter((d) => d.group_key === fg.key);
                  return (
                    <div key={fg.key} className="rounded-md border border-transparent hover:border-border">
                      <button
                        type="button"
                        onClick={() => setExpandedGroup(isExp ? null : fg.key)}
                        className="flex w-full items-center justify-between px-1.5 py-1 text-xs cursor-pointer"
                      >
                        <span className="flex items-center gap-1 text-muted-foreground">
                          {isExp ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          {fg.label}
                        </span>
                        <span className="font-mono-num font-medium text-foreground">
                          {formatCurrency(fg.amount_original, pa.currency)}
                        </span>
                      </button>
                      {isExp && groupItems.length > 0 ? (
                        <div className="mt-1 space-y-1.5 border-t border-border bg-muted/40 px-2.5 py-2 text-xs">
                          {groupItems.map((it) => (
                            <div
                              key={`${it.operation_type}-${it.scope}`}
                              className="flex items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-1.5 truncate">
                                <Badge tone={it.scope === 'store' ? 'amber' : 'neutral'}>
                                  {it.scope === 'store' ? '店铺级' : '订单级'}
                                </Badge>
                                <span className="truncate text-foreground" title={it.operation_type_name}>
                                  {it.operation_type_name}
                                </span>
                                <span className="text-xs text-muted-foreground">({it.tx_count})</span>
                              </div>
                              <span className="font-mono-num shrink-0 font-medium text-foreground">
                                {formatCurrency(it.amount_original, pa.currency)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : isExp ? (
                        <div className="px-2.5 py-1.5 text-xs text-muted-foreground">该分项本月暂无明细流水</div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col justify-between bg-muted/20 p-5">
              <div>
                <div className="text-xs font-medium text-muted-foreground">平台应结</div>
                <div className="mt-1.5 font-mono-num text-2xl font-semibold tracking-tight text-emerald-700">
                  {formatCurrency(pa.net_total, pa.currency)}
                </div>
              </div>
              <div className="mt-4 space-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
                <div className="flex items-center justify-between">
                  <span>折合人民币（{data?.is_estimated_rate ? '暂估' : '实付'}）</span>
                  <span className="font-mono-num font-medium text-foreground">
                    {formatMoney(data?.net_accrual_cny)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>汇率</span>
                  <span className="font-mono-num">{data?.fx_rate_used ? `1:${data.fx_rate_used}` : '—'}</span>
                </div>
              </div>
            </div>
          </div>
        </Card>
      ) : null}

      <div className="flex justify-end">
        <Button variant="secondary" onClick={onNext}>
          下一步
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

export function PayoutsStepPanel({
  payouts,
  canWrite,
  storeId,
  importing,
  onImportFile,
  onOpenCreate,
  onOpenConfirm,
  onPrev,
  onNext,
}: {
  payouts: PayoutItem[];
  canWrite: boolean;
  storeId: string;
  importing: boolean;
  onImportFile: (file: File) => void;
  onOpenCreate: () => void;
  onOpenConfirm: (p: PayoutItem) => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-3">
          <span className="text-[13px] font-semibold text-foreground">本月回款（{payouts.length} 笔）</span>
          {canWrite && storeId ? (
            <div className="flex flex-wrap items-center gap-2">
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
              <Button size="sm" disabled={importing} onClick={() => fileInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" />
                {importing ? '导入中…' : '导入付款表'}
              </Button>
              <Button variant="secondary" size="sm" onClick={onOpenCreate}>
                <Plus className="h-3.5 w-3.5" />
                手工录入
              </Button>
            </div>
          ) : null}
        </div>

        <div className="divide-y divide-border/70">
          {payouts.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-muted-foreground">暂无回款记录</div>
          ) : (
            payouts.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-[13px]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num font-semibold text-foreground">{p.payout_date}</span>
                    <span className="font-medium text-muted-foreground">{p.store_name}</span>
                    {p.settlement_month && p.settlement_month !== p.payout_date.slice(0, 7) ? (
                      <Badge tone="amber">归属 {p.settlement_month}</Badge>
                    ) : (
                      <Badge tone="neutral">归属 {p.settlement_month || p.payout_date.slice(0, 7)}</Badge>
                    )}
                    <Badge tone={p.confirmed_cny ? 'emerald' : 'amber'}>
                      {p.confirmed_cny ? '已确认到账' : '待填 CNY'}
                    </Badge>
                  </div>
                  <div className="mt-1 font-mono-num text-xs text-muted-foreground">
                    划款原币 {formatCurrency(p.amount_original, p.currency)} ({p.currency})
                    {p.comparison_rate ? ` · 核对汇率 1 CNY = ${p.comparison_rate} ${p.currency}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono-num text-sm font-semibold text-emerald-700">
                    {formatMoney(p.confirmed_cny)}
                  </span>
                  {canWrite ? (
                    <Button variant="secondary" size="sm" onClick={() => onOpenConfirm(p)}>
                      {p.confirmed_cny ? '修改 CNY / 账期' : '确认 CNY'}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>

      <div className="flex items-center justify-between">
        <Button variant="secondary" onClick={onPrev}>
          <ArrowLeft className="h-3.5 w-3.5" />
          上一步
        </Button>
        <Button variant="secondary" onClick={onNext}>
          下一步
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
