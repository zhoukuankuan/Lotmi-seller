import { ArrowUpRight } from 'lucide-react';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Drawer } from '@/shared/ui/Overlay';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';

type OrderDetail = components['schemas']['OrderProfitDetailResponse'];

export const MISSING_REASON_LABELS: Record<string, string> = {
  missing_cost: '缺 SKU 采购成本',
  missing_goods_rate: '缺 GOODS 汇率',
  missing_services_rate: '缺 SERVICES 汇率',
  not_computed: '尚未计算',
};

function calcFeeRatioText(
  b: { category: string; amount_original: string | null; currency: string },
  detail: OrderDetail,
): string | null {
  if (b.amount_original === null) return null;
  const grossCny = detail.gross_sales_cny ? Number(detail.gross_sales_cny) : 0;
  if (!(grossCny > 0)) return null;
  const amt = Number(b.amount_original);
  const feeCurr = b.currency.toUpperCase();
  if (feeCurr === 'CNY') {
    return `${((amt / grossCny) * 100).toFixed(2)}%`;
  }
  if (feeCurr === 'RUB') {
    const goodsRate = detail.goods_rate_to_rub ? Number(detail.goods_rate_to_rub) : 0;
    if (!(goodsRate > 0)) return null;
    const grossRub = grossCny * goodsRate;
    return `${((amt / grossRub) * 100).toFixed(2)}%`;
  }
  return null;
}

export function OrderReceiptSheet({
  open,
  loading,
  detail,
  onClose,
  onMaintainCost,
}: {
  open: boolean;
  loading: boolean;
  detail?: OrderDetail;
  onClose: () => void;
  onMaintainCost: (storeId: string, sku: string) => void;
}) {
  return (
    <Drawer
      open={open}
      title={`订单明细 · ${detail?.posting_number ?? ''}`}
      subtitle={detail ? `${detail.store_name} · ${detail.market_country} · ${detail.fulfillment_type}` : undefined}
      onClose={onClose}
      widthClass="max-w-xl"
    >
      {loading ? (
        <div className="py-12 text-center text-xs text-muted-foreground">正在加载订单明细…</div>
      ) : detail ? (
        <div className="space-y-5">
          {detail.missing_reasons.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              <strong>待补录项：</strong>
              {detail.missing_reasons.map((r) => MISSING_REASON_LABELS[r] || r).join('、')}
            </div>
          ) : null}

          {/* Timeline & FX Snapshot */}
          <div className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/40 p-3.5 text-xs">
            <div>
              <div className="text-muted-foreground">下单 / 发货 / 签收</div>
              <div className="mt-1 font-mono-num text-foreground space-y-0.5">
                <div>下 {detail.ordered_date || '—'}</div>
                <div>
                  {detail.lifecycle_stage === 'pending_shipment' ? '计发' : '发'} {detail.shipped_date || '—'}
                </div>
                <div>签 {detail.delivered_date || '—'}</div>
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">GOODS 汇率</div>
              <div className="mt-1 font-mono-num text-[13px] font-semibold text-foreground">
                {detail.goods_rate_to_rub ? `1 : ${detail.goods_rate_to_rub}` : '缺失'}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">SERVICES 汇率</div>
              <div className="mt-1 font-mono-num text-[13px] font-semibold text-foreground">
                {detail.services_rate_to_rub ? `1 : ${detail.services_rate_to_rub}` : '缺失'}
              </div>
            </div>
          </div>

          {/* Vertical Receipt Ledger */}
          <div className="rounded-lg border border-border bg-card p-5">
            {/* + Revenue */}
            <div className="flex items-baseline justify-between pb-3.5">
              <div>
                <div className="text-[13px] font-semibold text-foreground">+ 销售收入</div>
                <div className="mt-0.5 font-mono-num text-xs text-muted-foreground">
                  原单价 {formatCurrency(detail.gross_sales_original, detail.original_currency)} (
                  {detail.original_currency})
                </div>
              </div>
              <div className="font-mono-num text-[15px] font-semibold text-foreground">
                {formatMoney(detail.gross_sales_cny)}
              </div>
            </div>

            {/* - Platform Fees */}
            <div className="border-t border-dashed border-border py-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-foreground">
                <span>− 平台费用明细</span>
                <span className="inline-flex shrink-0 items-baseline gap-3 font-mono-num">
                  <span className="w-14 text-right text-xs font-normal text-muted-foreground">
                    {detail.gross_sales_cny &&
                    Number(detail.gross_sales_cny) > 0 &&
                    detail.platform_fees_cny !== null
                      ? `${((Number(detail.platform_fees_cny) / Number(detail.gross_sales_cny)) * 100).toFixed(2)}%`
                      : ''}
                  </span>
                  <span className="w-20 text-right text-amber-700">-{formatMoney(detail.platform_fees_cny)}</span>
                </span>
              </div>
              {detail.breakdown
                .filter((b) => b.category !== 'purchase_cost')
                .map((b, idx) => {
                  const ratioText = calcFeeRatioText(b, detail);
                  return (
                    <div key={`${b.category}-${idx}`} className="flex items-start justify-between gap-2 pl-2 text-xs">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-foreground">
                          <span>{b.label}</span>
                          <Badge
                            tone={b.source === 'actual' ? 'emerald' : b.source === 'rule_estimate' ? 'blue' : 'amber'}
                          >
                            {b.source === 'actual' ? '实际' : b.source === 'rule_estimate' ? '估算' : '缺失'}
                          </Badge>
                        </div>
                        <div className="mt-0.5 text-xs text-muted-foreground">{b.formula}</div>
                      </div>
                      <div className="inline-flex shrink-0 items-baseline gap-3 font-mono-num text-foreground">
                        <span className="w-14 text-right text-muted-foreground">{ratioText ?? ''}</span>
                        <span className="w-20 text-right font-medium">
                          {b.amount_original !== null ? formatCurrency(b.amount_original, b.currency) : '—'}
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>

            {/* - Purchase Cost */}
            <div className="border-t border-dashed border-border py-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-[13px] font-semibold text-foreground">
                <span>− SKU 采购成本</span>
                <span className="font-mono-num text-foreground">
                  {detail.purchase_cost_cny !== null ? `-${formatMoney(detail.purchase_cost_cny)}` : '缺成本'}
                </span>
              </div>
              {detail.items.map((item) => (
                <div key={item.sku} className="flex items-center justify-between gap-3 pl-2 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">
                      {item.product_name || item.sku} × {item.quantity}
                    </div>
                    <div className="font-mono-num text-muted-foreground">SKU: {item.sku}</div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onMaintainCost(detail.store_id, item.sku)}
                  >
                    维护成本
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>

            {/* = Net Profit */}
            <div className="border-t-2 border-foreground pt-3.5 flex items-baseline justify-between">
              <div>
                <div className="text-sm font-semibold text-foreground">= 订单毛利 (CNY)</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  毛利率 {detail.profit_margin_pct !== null ? `${detail.profit_margin_pct}%` : '—'}
                </div>
              </div>
              <div
                className={`font-mono-num text-xl font-semibold ${
                  detail.net_profit_cny === null
                    ? 'text-muted-foreground'
                    : Number(detail.net_profit_cny) >= 0
                      ? 'text-emerald-700'
                      : 'text-red-600'
                }`}
              >
                {formatMoney(detail.net_profit_cny)}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
