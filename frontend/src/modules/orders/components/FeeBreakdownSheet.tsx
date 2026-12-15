import { ArrowUpRight, ChevronDown, ChevronRight } from 'lucide-react';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Drawer } from '@/shared/ui/Overlay';
import { Tabs } from '@/shared/ui/Tabs';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';

type FinanceTreeNode = components['schemas']['FinanceTreeNode'];
type FinanceTreeResponse = components['schemas']['FinanceAccrualTreeResponse'];

export function FeeBreakdownSheet({
  open,
  storeName,
  dateFrom,
  dateTo,
  loading,
  errorText,
  data,
  activeTab,
  onTabChange,
  expandedNodes,
  onToggleNode,
  onToggleAll,
  onGoSettlement,
  onClose,
}: {
  open: boolean;
  storeName: string;
  dateFrom: string;
  dateTo: string;
  loading: boolean;
  errorText: string | null;
  data?: FinanceTreeResponse;
  activeTab: 'tree' | 'daily';
  onTabChange: (tab: 'tree' | 'daily') => void;
  expandedNodes: Record<string, boolean>;
  onToggleNode: (key: string) => void;
  onToggleAll: () => void;
  onGoSettlement: () => void;
  onClose: () => void;
}) {
  const allOpen = Object.values(expandedNodes).every(Boolean);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="平台费用明细"
      subtitle={`${storeName} · ${dateFrom || '起始'} ~ ${dateTo || '至今'}`}
      widthClass="max-w-2xl"
    >
      {loading ? (
        <div className="py-12 text-center text-sm text-muted-foreground">正在加载费用明细…</div>
      ) : errorText ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          加载失败：{errorText}
        </div>
      ) : data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4 rounded-lg border border-border bg-muted/40 p-4">
            <div>
              <div className="text-xs text-muted-foreground">净销售额（销售 − 退货）</div>
              <div className="mt-1 font-mono-num text-lg font-semibold text-foreground">
                {formatCurrency(data.net_sales_rub, 'RUB')}
              </div>
              <div className="mt-0.5 font-mono-num text-xs text-muted-foreground">
                ≈ {formatMoney(data.net_sales_cny)}
              </div>
            </div>
            <div className="border-l border-border pl-4 text-right">
              <div className="text-xs text-muted-foreground">
                平台应计净额 · {data.total_count.toLocaleString()} 笔流水
              </div>
              <div className="mt-1 font-mono-num text-lg font-semibold text-emerald-700">
                {formatCurrency(data.net_accrual_rub, 'RUB')}
              </div>
              <div className="mt-0.5 font-mono-num text-xs text-muted-foreground">
                ≈ {formatMoney(data.net_accrual_cny)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Tabs
              value={activeTab}
              onChange={onTabChange}
              options={[
                { label: '应计费用明细树', value: 'tree' },
                { label: `店铺级按日明细 (${data.daily.length} 天)`, value: 'daily' },
              ]}
            />
            <div className="flex items-center gap-2">
              {activeTab === 'tree' ? (
                <Button variant="ghost" size="sm" onClick={onToggleAll}>
                  {allOpen ? '全部收起' : '全部展开'}
                </Button>
              ) : null}
              <Button variant="secondary" size="sm" onClick={onGoSettlement}>
                去平台结算
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {data.total_count === 0 ? (
            <div className="rounded-lg border border-border bg-card py-10 text-center text-xs text-muted-foreground">
              暂无费用流水
            </div>
          ) : activeTab === 'tree' ? (
            <div className="rounded-lg border border-border bg-card divide-y divide-border/70">
              {data.nodes.map((node) => (
                <FinanceTreeRow
                  key={node.key}
                  node={node}
                  depth={0}
                  expandedNodes={expandedNodes}
                  onToggle={onToggleNode}
                />
              ))}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-muted/50 text-xs font-medium text-muted-foreground">
                    <th className="px-3.5 py-2.5 text-left">发生日期</th>
                    <th className="px-3.5 py-2.5 text-right">笔数</th>
                    <th className="px-3.5 py-2.5 text-right">广告</th>
                    <th className="px-3.5 py-2.5 text-right">订阅/服务</th>
                    <th className="px-3.5 py-2.5 text-right">合计 (CNY)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {data.daily.map((d) => (
                    <tr key={d.accrual_date} className="hover:bg-muted/40">
                      <td className="px-3.5 py-2.5 font-mono-num text-foreground">{d.accrual_date}</td>
                      <td className="px-3.5 py-2.5 text-right font-mono-num text-muted-foreground">
                        {d.transaction_count}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono-num text-foreground">
                        {Number(d.advertising_cny) !== 0 ? formatMoney(d.advertising_cny) : '—'}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono-num text-foreground">
                        {Number(d.store_service_cny) !== 0 ? formatMoney(d.store_service_cny) : '—'}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <div className="font-mono-num font-semibold text-foreground">{formatMoney(d.total_cny)}</div>
                        <div className="font-mono-num text-xs text-muted-foreground">
                          {formatCurrency(d.total_rub, 'RUB')}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </Drawer>
  );
}

function FinanceTreeRow({
  node,
  depth,
  expandedNodes,
  onToggle,
}: {
  node: FinanceTreeNode;
  depth: number;
  expandedNodes: Record<string, boolean>;
  onToggle: (key: string) => void;
}) {
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const isExpanded = hasChildren && Boolean(expandedNodes[node.key]);
  const rubNum = Number(node.amount_rub);
  const isPositive = rubNum > 0;
  const isTopLevel = depth === 0;

  return (
    <div>
      <div
        onClick={hasChildren ? () => onToggle(node.key) : undefined}
        className={`flex items-start justify-between gap-3 px-4 py-3 transition-colors ${
          hasChildren ? 'cursor-pointer hover:bg-muted/40' : ''
        } ${depth === 1 ? 'pl-8 bg-muted/20' : depth >= 2 ? 'pl-12 bg-background' : ''}`}
      >
        <div className="flex min-w-0 items-start gap-2">
          {hasChildren ? (
            <span className="mt-0.5 text-muted-foreground">
              {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </span>
          ) : (
            <span className="mt-2 h-px w-3 shrink-0 bg-border" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={
                  isTopLevel
                    ? 'text-[13px] font-semibold text-foreground'
                    : depth === 1
                      ? 'text-[13px] font-medium text-foreground'
                      : 'text-xs text-foreground'
                }
              >
                {node.label}
              </span>
              {node.is_store_level && depth > 0 ? <Badge tone="neutral">店铺级</Badge> : null}
            </div>
            <div className="mt-0.5 truncate text-xs text-muted-foreground" title={node.subtitle ?? undefined}>
              {node.subtitle ? `${node.subtitle} · ` : ''}
              {node.transaction_count.toLocaleString()} 笔
            </div>
          </div>
        </div>

        <div className="shrink-0 text-right">
          <div
            className={`font-mono-num ${isTopLevel ? 'text-sm font-semibold' : 'text-[13px] font-medium'} ${
              isPositive ? 'text-emerald-700' : 'text-foreground'
            }`}
          >
            {formatCurrency(node.amount_rub, 'RUB')}
          </div>
          <div className="mt-0.5 flex items-center justify-end gap-1.5">
            <span className="font-mono-num text-xs text-muted-foreground">≈ {formatMoney(node.amount_cny)}</span>
            {node.share_pct ? (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono-num text-xs text-muted-foreground">
                {node.share_pct}%
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {hasChildren && isExpanded ? (
        <div className="border-t border-border/60 divide-y divide-border/50">
          {node.children!.map((child) => (
            <FinanceTreeRow
              key={child.key}
              node={child}
              depth={depth + 1}
              expandedNodes={expandedNodes}
              onToggle={onToggle}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
