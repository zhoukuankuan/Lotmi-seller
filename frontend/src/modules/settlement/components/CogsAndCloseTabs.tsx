import { type ColumnDef } from '@tanstack/react-table';
import { Popconfirm } from 'antd';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Lock,
  RefreshCw,
  Search,
  Unlock,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { Tabs } from '@/shared/ui/Tabs';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';

type MonthlySettlement = components['schemas']['MonthlySettlementResponse'];
type CogsRow = components['schemas']['CogsEntryResponse'];

export function CogsStepPanel({
  data,
  items,
  total,
  page,
  loading,
  search,
  status,
  canWrite,
  storeId,
  syncing,
  onSearchChange,
  onStatusChange,
  onPageChange,
  onSyncCogs,
  onGoMissingCosts,
  onGoSkuCost,
  onPrev,
  onNext,
}: {
  data?: MonthlySettlement;
  items: CogsRow[];
  total: number;
  page: number;
  loading: boolean;
  search: string;
  status: 'all' | 'pending_cost' | 'locked';
  canWrite: boolean;
  storeId: string;
  syncing: boolean;
  onSearchChange: (val: string) => void;
  onStatusChange: (val: 'all' | 'pending_cost' | 'locked') => void;
  onPageChange: (p: number) => void;
  onSyncCogs: () => void;
  onGoMissingCosts: () => void;
  onGoSkuCost: (storeId: string, sku: string) => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const columns = useMemo<ColumnDef<CogsRow>[]>(
    () => [
      {
        header: '订单号',
        cell: ({ row }) => (
          <span className="font-mono-num text-[13px] font-semibold text-foreground">{row.original.posting_number}</span>
        ),
      },
      {
        header: 'SKU',
        cell: ({ row }) => <span className="font-mono-num text-[13px] text-muted-foreground">{row.original.sku}</span>,
      },
      {
        header: '类型 / 数量',
        cell: ({ row }) => {
          const c = row.original;
          return (
            <Badge tone={c.entry_kind === 'return_reversal' ? 'rose' : 'neutral'}>
              {c.entry_kind === 'return_reversal' ? '退货冲回' : '销售结转'} (
              {c.quantity_signed > 0 ? `+${c.quantity_signed}` : c.quantity_signed})
            </Badge>
          );
        },
      },
      {
        header: () => <div className="text-right">成本金额 (CNY)</div>,
        id: 'total_cost_cny',
        cell: ({ row }) => (
          <div className="text-right font-mono-num font-medium text-foreground">
            {row.original.total_cost_cny !== null ? (
              formatMoney(row.original.total_cost_cny)
            ) : (
              <span className="text-xs font-medium text-amber-700">缺成本</span>
            )}
          </div>
        ),
      },
      {
        header: () => <div className="text-right">状态 / 操作</div>,
        id: 'status',
        cell: ({ row }) => {
          const c = row.original;
          return (
            <div className="flex justify-end">
              {c.status === 'pending_cost' ? (
                <button
                  type="button"
                  onClick={() => onGoSkuCost(c.store_id, c.sku)}
                  className="inline-flex items-center gap-0.5 text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                >
                  补录成本 <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <Badge tone="emerald">已锁定</Badge>
              )}
            </div>
          );
        },
      },
    ],
    [onGoSkuCost],
  );

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-muted/40 px-5 py-3">
          <span className="text-[13px] font-semibold text-foreground">
            货品成本明细（{data?.total_cogs_entries ?? 0} 条）
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-48">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder="搜订单号 / SKU…"
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
              />
            </div>
            <Tabs
              value={status}
              onChange={onStatusChange}
              options={[
                { label: '全部', value: 'all' },
                { label: `缺成本 (${data?.pending_cost_entries ?? 0})`, value: 'pending_cost' },
                { label: '已锁定', value: 'locked' },
              ]}
            />
            {data && data.pending_cost_entries > 0 ? (
              <Button size="sm" onClick={onGoMissingCosts}>
                补录成本 ({data.pending_cost_entries})
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Button>
            ) : null}
            {canWrite && storeId ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={onSyncCogs}
                disabled={syncing || data?.is_locked}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                刷新成本
              </Button>
            ) : null}
          </div>
        </div>

        <DataTable
          embedded
          columns={columns}
          data={items}
          loading={loading}
          emptyText="暂无货品成本明细"
          page={page}
          pageSize={20}
          total={total}
          onPageChange={onPageChange}
        />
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

export function CloseStepPanel({
  periodMonth,
  data,
  exportUrl,
  canWrite,
  isAdmin,
  storeId,
  locking,
  closeRisks,
  onLock,
  onUnlock,
  onPrev,
}: {
  periodMonth: string;
  data?: MonthlySettlement;
  exportUrl: string;
  canWrite: boolean;
  isAdmin: boolean;
  storeId: string;
  locking: boolean;
  closeRisks: string[];
  onLock: () => void;
  onUnlock: () => void;
  onPrev: () => void;
}) {
  const [showAdvancedRef, setShowAdvancedRef] = useState(false);

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-5 py-3">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-foreground">{periodMonth} 利润汇总</span>
            {data?.is_locked ? <Badge tone="emerald">已关账</Badge> : <Badge tone="neutral">待关账</Badge>}
          </div>
        </div>

        <div className="divide-y divide-border/70 px-5 text-[13px]">
          <div className="flex items-center justify-between py-3">
            <span className="text-muted-foreground">平台应结原币</span>
            <span className="font-mono-num font-semibold text-foreground">
              {data?.platform_accrual
                ? formatCurrency(data.platform_accrual.net_total, data.platform_accrual.currency)
                : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between py-3">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">÷ 折算汇率</span>
              <Badge tone={data?.is_estimated_rate ? 'amber' : 'emerald'}>
                {data?.fx_rate_source === 'weighted_payout' ? '实付汇率' : '暂估汇率'}
              </Badge>
            </div>
            <span className="font-mono-num font-medium text-foreground">
              {data?.fx_rate_used ? `1 CNY = ${data.fx_rate_used} ${data.platform_accrual?.currency ?? 'RUB'}` : '缺失'}
            </span>
          </div>
          <div className="-mx-5 flex items-center justify-between bg-muted/20 px-5 py-3">
            <span className="font-medium text-foreground">= 折合人民币</span>
            <span className="font-mono-num text-sm font-semibold text-foreground">
              {formatMoney(data?.net_accrual_cny)}
            </span>
          </div>
          <div className="flex items-center justify-between py-3">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">− 货品成本</span>
              <Badge tone={data && data.pending_cost_entries > 0 ? 'amber' : 'emerald'}>
                {data && data.pending_cost_entries > 0
                  ? `缺 ${data.pending_cost_entries} 条`
                  : `已锁定 ${data?.locked_cogs_entries ?? 0} 条`}
              </Badge>
            </div>
            <span className="font-mono-num font-semibold text-muted-foreground">
              {formatMoney(data?.accounted_cogs_cny)}
            </span>
          </div>
          <div className="-mx-5 flex items-center justify-between bg-muted/40 px-5 py-4">
            <span className="text-sm font-semibold text-foreground">= 本月净利润</span>
            <span className="font-mono-num text-xl font-semibold text-foreground">
              {formatMoney(data?.settlement_net_profit_cny)}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 py-3 text-xs text-muted-foreground">
            <span>
              实到回款：
              <strong className="ml-1 font-mono-num text-emerald-700">{formatMoney(data?.confirmed_payout_cny)}</strong>
            </span>
            <span>
              回款差额：
              <strong className="ml-1 font-mono-num text-foreground">{formatMoney(data?.fx_payout_diff_cny)}</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/30 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onPrev}>
              <ArrowLeft className="h-3.5 w-3.5" />
              上一步
            </Button>
            <a href={exportUrl} download>
              <Button variant="secondary">
                <Download className="h-3.5 w-3.5" />
                导出 Excel
              </Button>
            </a>
          </div>

          <div className="flex items-center gap-2">
            {canWrite && storeId && !data?.is_locked ? (
              <Popconfirm
                title={`确认关账 ${periodMonth}？`}
                description={
                  closeRisks.length > 0
                    ? `${closeRisks.join('；')}，确认继续关账？`
                    : '关账后将锁定本月数据，如需修改需管理员解锁。'
                }
                onConfirm={onLock}
              >
                <Button disabled={locking}>
                  <Lock className="h-3.5 w-3.5" />
                  月度关账
                </Button>
              </Popconfirm>
            ) : null}
            {data?.is_locked ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                已关账
              </span>
            ) : null}
            {isAdmin && storeId && data?.is_locked ? (
              <Popconfirm title={`确认解锁 ${periodMonth}？`} onConfirm={onUnlock}>
                <Button variant="secondary" disabled={locking}>
                  <Unlock className="h-3.5 w-3.5" />
                  反结账
                </Button>
              </Popconfirm>
            ) : null}
          </div>
        </div>
      </Card>

      {/* Collapsible Advanced Reconciliation Reference */}
      <Card className="overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvancedRef((prev) => !prev)}
          className="flex w-full items-center justify-between bg-muted/40 px-5 py-3 text-left text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            {showAdvancedRef ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            更多对账数据（现金流账单 / 官方月报核对）
          </span>
        </button>

        {showAdvancedRef ? (
          <div className="space-y-4 border-t border-border p-4">
            {(data?.statements ?? []).length > 0 ? (
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="border-b border-border bg-muted/40 px-4 py-2 text-xs font-semibold text-foreground">
                  现金流账单
                </div>
                <div className="divide-y divide-border/70">
                  {(data?.statements ?? []).map((st) => (
                    <div key={st.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                      <div>
                        <span className="font-semibold text-foreground">{st.store_name}</span>
                        <span className="ml-2 font-mono-num text-muted-foreground">
                          {st.period_begin} ~ {st.period_end} ({st.currency})
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 font-mono-num text-muted-foreground">
                        <span>期初 {formatCurrency(st.begin_balance, st.currency)}</span>
                        <span>应计 {formatCurrency(st.accrued_amount, st.currency)}</span>
                        <span>划款 {formatCurrency(st.payout_amount, st.currency)}</span>
                        <span>期末 {formatCurrency(st.end_balance, st.currency)}</span>
                        <Badge tone={st.is_balanced ? 'emerald' : 'neutral'}>
                          {st.is_balanced ? '平账' : '有调节项'}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {data?.realization_diff ? (
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs font-semibold text-foreground">
                  <span>官方月报核对</span>
                  <Badge tone="neutral">
                    差额 {formatCurrency(data.realization_diff.diff_amount, data.realization_diff.currency)} ·{' '}
                    {data.realization_diff.report_line_count} 行
                  </Badge>
                </div>
                <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0 px-4 py-3 text-xs">
                  <div className="py-1 sm:pr-4">
                    <div className="text-muted-foreground">官方月报</div>
                    <div className="mt-0.5 font-mono-num text-sm font-semibold text-foreground">
                      {formatCurrency(data.realization_diff.realization_net_total, data.realization_diff.currency)}
                    </div>
                  </div>
                  <div className="py-1 sm:px-4">
                    <div className="text-muted-foreground">系统销售减佣金</div>
                    <div className="mt-0.5 font-mono-num text-sm font-semibold text-muted-foreground">
                      {formatCurrency(data.realization_diff.accrual_order_net_total, data.realization_diff.currency)}
                    </div>
                  </div>
                  <div className="py-1 sm:pl-4">
                    <div className="text-muted-foreground">差额</div>
                    <div className="mt-0.5 font-mono-num text-sm font-semibold text-foreground">
                      {formatCurrency(data.realization_diff.diff_amount, data.realization_diff.currency)}
                    </div>
                  </div>
                </div>
                {(data.realization_diff.top_diffs ?? []).length > 0 ? (
                  <div className="border-t border-border bg-muted/20 px-4 py-2.5">
                    <div className="mb-1.5 text-xs font-medium text-muted-foreground">
                      主要差异包裹（Top {data.realization_diff.top_diffs?.length}）
                    </div>
                    <div className="divide-y divide-border/70 text-xs">
                      {data.realization_diff.top_diffs?.map((td) => (
                        <div key={td.posting_number} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                          <span className="font-mono-num font-medium text-foreground">{td.posting_number}</span>
                          <div className="flex items-center gap-4 font-mono-num text-muted-foreground">
                            <span>月报 {formatCurrency(td.realization_net, data.realization_diff!.currency)}</span>
                            <span>应计 {formatCurrency(td.accrual_net, data.realization_diff!.currency)}</span>
                            <span className="font-medium text-foreground">
                              差 {formatCurrency(td.diff_amount, data.realization_diff!.currency)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {(data?.statements ?? []).length === 0 && !data?.realization_diff ? (
              <div className="text-xs text-muted-foreground">暂无现金流账单或正式月报参考数据</div>
            ) : null}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
