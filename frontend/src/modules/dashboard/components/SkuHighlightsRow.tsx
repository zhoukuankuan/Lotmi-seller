import { ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { formatMoney } from '@/shared/utils/cn';

type SkuHighlight = components['schemas']['DashboardSkuHighlightItem'];

interface SkuHighlightsRowProps {
  topProfitSkus: SkuHighlight[];
  alertSkus: SkuHighlight[];
  monthStart: string;
  monthEnd: string;
  storeQueryParam: string;
  showStoreTag: boolean;
}

export function SkuHighlightsRow({
  topProfitSkus,
  alertSkus,
  monthStart,
  monthEnd,
  storeQueryParam,
  showStoreTag,
}: SkuHighlightsRowProps) {
  const navigate = useNavigate();
  const skuPagePath = `/sku-economics?date_from=${monthStart}&date_to=${monthEnd}${storeQueryParam}`;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="min-w-0 overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-foreground">本月盈利 Top 5 SKU</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">按当月下单订单净利贡献排序</p>
          </div>
          <button
            type="button"
            onClick={() => navigate(skuPagePath)}
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
          >
            全部 SKU
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="divide-y divide-border/70">
          {topProfitSkus.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-muted-foreground">本月暂无已核算盈利 SKU</div>
          ) : (
            topProfitSkus.map((item) => (
              <div
                key={`${item.store_id}-${item.sku}`}
                onClick={() => navigate(`${skuPagePath}&q=${encodeURIComponent(item.sku)}`)}
                className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-muted/40 transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-foreground">{item.product_name}</span>
                    {showStoreTag ? <Badge tone="neutral">{item.store_name}</Badge> : null}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono-num text-xs text-muted-foreground">
                    <span>SKU {item.sku}</span>
                    <span>·</span>
                    <span>{item.units_sold} 件 / {item.order_count} 单</span>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-mono-num text-[13px] font-semibold text-emerald-700">
                    {formatMoney(item.net_profit_cny)}
                  </div>
                  {item.margin_pct ? (
                    <div className="mt-0.5 font-mono-num text-xs text-muted-foreground">
                      净利率 {item.margin_pct}%
                    </div>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>

      <Card className="min-w-0 overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-foreground">亏损 / 高退货预警 SKU</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">净利为负或退货率 ≥ 15% 的重点关注商品</p>
          </div>
          <Badge tone={alertSkus.length > 0 ? 'amber' : 'emerald'}>
            {alertSkus.length > 0 ? `${alertSkus.length} 项预警` : '表现健康'}
          </Badge>
        </div>

        <div className="divide-y divide-border/70">
          {alertSkus.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-5 py-8 text-center">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
              </div>
              <div className="mt-2.5 text-[13px] font-medium text-foreground">本月暂无亏损或高退货预警 SKU</div>
            </div>
          ) : (
            alertSkus.map((item) => (
              <div
                key={`${item.store_id}-${item.sku}`}
                onClick={() => navigate(`${skuPagePath}&q=${encodeURIComponent(item.sku)}`)}
                className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-muted/40 transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-foreground">{item.product_name}</span>
                    {showStoreTag ? <Badge tone="neutral">{item.store_name}</Badge> : null}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono-num text-xs text-muted-foreground">
                    <span>SKU {item.sku}</span>
                    {item.is_loss ? <Badge tone="rose">亏损</Badge> : null}
                    {item.is_high_return ? (
                      <Badge tone="amber">退货率 {item.return_rate_pct}% ({item.returned_count} 单)</Badge>
                    ) : null}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div
                    className={`font-mono-num text-[13px] font-semibold ${
                      item.is_loss ? 'text-red-600' : 'text-foreground'
                    }`}
                  >
                    {formatMoney(item.net_profit_cny)}
                  </div>
                  <div className="mt-0.5 font-mono-num text-xs text-muted-foreground">
                    销售额 {formatMoney(item.sales_cny)}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}
