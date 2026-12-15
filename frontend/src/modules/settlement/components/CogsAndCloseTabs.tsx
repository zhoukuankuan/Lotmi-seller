import { type ColumnDef } from '@tanstack/react-table';
import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import { useMemo } from 'react';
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
type DetailTab = 'cogs' | 'reconcile';

export function SettlementDetailTabs({
  activeTab,
  onTabChange,
  data,
  cogsItems,
  cogsTotal,
  cogsPage,
  cogsLoading,
  cogsSearch,
  cogsStatus,
  canWrite,
  storeId,
  syncingCogs,
  onCogsSearchChange,
  onCogsStatusChange,
  onCogsPageChange,
  onSyncCogs,
  onGoMissingCosts,
  onGoSkuCost,
}: {
  activeTab: DetailTab;
  onTabChange: (tab: DetailTab) => void;
  data?: MonthlySettlement;
  cogsItems: CogsRow[];
  cogsTotal: number;
  cogsPage: number;
  cogsLoading: boolean;
  cogsSearch: string;
  cogsStatus: 'all' | 'pending_cost' | 'locked';
  canWrite: boolean;
  storeId: string;
  syncingCogs: boolean;
  onCogsSearchChange: (val: string) => void;
  onCogsStatusChange: (val: 'all' | 'pending_cost' | 'locked') => void;
  onCogsPageChange: (p: number) => void;
  onSyncCogs: () => void;
  onGoMissingCosts: () => void;
  onGoSkuCost: (storeId: string, sku: string) => void;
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
        cell: ({ row }) => (
          <span className="font-mono-num text-[13px] text-muted-foreground">{row.original.sku}</span>
        ),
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

  const statementCount = data?.statements?.length ?? 0;
  const hasReconcileData = statementCount > 0 || Boolean(data?.realization_diff);

  return (
    <Card className="overflow-hidden">
      {/* Header Tabs & Context Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/40 px-5 py-3">
        <Tabs
          value={activeTab}
          onChange={onTabChange}
          options={[
            { label: `货品成本明细 (${data?.total_cogs_entries ?? 0})`, value: 'cogs' },
            { label: '现金流与官方月报核对', value: 'reconcile' },
          ]}
        />

        {activeTab === 'cogs' ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-48">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder="搜订单号 / SKU…"
                value={cogsSearch}
                onChange={(e) => onCogsSearchChange(e.target.value)}
              />
            </div>

            <Tabs
              value={cogsStatus}
              onChange={onCogsStatusChange}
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
              <Button variant="secondary" size="sm" onClick={onSyncCogs} disabled={syncingCogs || data?.is_locked}>
                <RefreshCw className={`h-3.5 w-3.5 ${syncingCogs ? 'animate-spin' : ''}`} />
                刷新成本
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Tab Content */}
      {activeTab === 'cogs' ? (
        <DataTable
          embedded
          columns={columns}
          data={cogsItems}
          loading={cogsLoading}
          emptyText="暂无货品成本明细"
          page={cogsPage}
          pageSize={20}
          total={cogsTotal}
          onPageChange={onCogsPageChange}
        />
      ) : !hasReconcileData ? (
        <div className="px-5 py-12 text-center text-xs text-muted-foreground">
          暂无现金流账单或官方月报核对数据
        </div>
      ) : (
        <div className="space-y-5 p-5">
          {statementCount > 0 ? (
            <div className="overflow-hidden rounded-lg border border-border">
              <div className="border-b border-border bg-muted/40 px-4 py-2.5 text-xs font-semibold text-foreground">
                现金流账单校验（期初 + 应计 − 划款 = 期末）
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-border bg-muted/20 text-xs font-medium text-muted-foreground">
                      <th className="px-4 py-2.5">店铺</th>
                      <th className="px-4 py-2.5">账期</th>
                      <th className="px-4 py-2.5 text-right">期初</th>
                      <th className="px-4 py-2.5 text-right">应计</th>
                      <th className="px-4 py-2.5 text-right">划款</th>
                      <th className="px-4 py-2.5 text-right">期末</th>
                      <th className="px-4 py-2.5 text-right">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {(data?.statements ?? []).map((st) => (
                      <tr key={st.id} className="hover:bg-muted/30">
                        <td className="px-4 py-2.5 font-medium text-foreground">{st.store_name}</td>
                        <td className="px-4 py-2.5 font-mono-num text-xs text-muted-foreground">
                          {st.period_begin} ~ {st.period_end} ({st.currency})
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-muted-foreground">
                          {formatCurrency(st.begin_balance, st.currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-foreground">
                          {formatCurrency(st.accrued_amount, st.currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-foreground">
                          {formatCurrency(st.payout_amount, st.currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-medium text-foreground">
                          {formatCurrency(st.end_balance, st.currency)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <Badge tone={st.is_balanced ? 'emerald' : 'neutral'}>
                            {st.is_balanced ? '平账' : '有调节项'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {data?.realization_diff ? (
            <div className="overflow-hidden rounded-lg border border-border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5 text-xs font-semibold text-foreground">
                <span>官方月报核对</span>
                <Badge tone="neutral">
                  差额 {formatCurrency(data.realization_diff.diff_amount, data.realization_diff.currency)} ·{' '}
                  {data.realization_diff.report_line_count} 行
                </Badge>
              </div>
              <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0 px-4 py-3 text-xs">
                <div className="py-1 sm:pr-4">
                  <div className="text-muted-foreground">官方月报</div>
                  <div className="mt-1 font-mono-num text-sm font-semibold text-foreground">
                    {formatCurrency(data.realization_diff.realization_net_total, data.realization_diff.currency)}
                  </div>
                </div>
                <div className="py-1 sm:px-4">
                  <div className="text-muted-foreground">系统销售减佣金</div>
                  <div className="mt-1 font-mono-num text-sm font-semibold text-muted-foreground">
                    {formatCurrency(data.realization_diff.accrual_order_net_total, data.realization_diff.currency)}
                  </div>
                </div>
                <div className="py-1 sm:pl-4">
                  <div className="text-muted-foreground">差额</div>
                  <div className="mt-1 font-mono-num text-sm font-semibold text-foreground">
                    {formatCurrency(data.realization_diff.diff_amount, data.realization_diff.currency)}
                  </div>
                </div>
              </div>
              {(data.realization_diff.top_diffs ?? []).length > 0 ? (
                <div className="border-t border-border bg-muted/20 px-4 py-3">
                  <div className="mb-2 text-xs font-medium text-muted-foreground">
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
        </div>
      )}
    </Card>
  );
}
