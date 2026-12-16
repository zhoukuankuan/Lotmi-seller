import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Scale,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { EmptyState, NoticeBanner } from '@/shared/ui/PageLayout';
import { Tabs } from '@/shared/ui/Tabs';
import { cn, formatCurrency, formatMoney } from '@/shared/utils/cn';
import type { PricingCalcResult } from '../types';

interface Props {
  result?: PricingCalcResult;
  loading: boolean;
  errorMessage?: string | null;
  onSelectChannel: (tariffId: string) => void;
}

const RISK_BADGE: Record<PricingCalcResult['risk_level'], { label: string; tone: 'emerald' | 'amber' | 'rose' }> = {
  healthy: { label: '利润健康', tone: 'emerald' },
  thin: { label: '偏薄 / 有预警', tone: 'amber' },
  loss: { label: '预计亏损', tone: 'rose' },
};

const PLATFORM_KEYS = new Set([
  'commission',
  'return_reserve',
  'acquiring',
  'electronic_service',
  'contract_conclusion',
  'withdrawal',
]);

export function PricingResultPanel({ result, loading, errorMessage, onSelectChannel }: Props) {
  const [channelsOpen, setChannelsOpen] = useState(false);
  const [platformOpen, setPlatformOpen] = useState(false);
  const [tableCurrency, setTableCurrency] = useState<'CNY' | 'RUB'>('CNY');

  if (errorMessage) {
    return (
      <NoticeBanner tone="rose">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>{errorMessage}</div>
        </div>
      </NoticeBanner>
    );
  }

  if (!result) {
    return (
      <EmptyState
        title={loading ? '正在计算建议报价与物流…' : '输入新品采购价与尺寸'}
        description="支持按竞品价算利润，或按目标净利率一键反推建议售价与保本底价。"
      />
    );
  }

  const netProfitNum = Number(result.net_profit_cny);
  const priceCnyNum = Math.max(Number(result.selling_price_cny), 0.01);
  const purchaseShare = Math.min(
    100,
    Math.max(0, ((Number(result.purchase_cost_cny) + Number(result.sticker_fee_cny)) / priceCnyNum) * 100),
  );
  const shippingShare = Math.min(
    100 - purchaseShare,
    Math.max(0, (Number(result.shipping_cny) / priceCnyNum) * 100),
  );
  const feesAndAdShare = Math.min(
    100 - purchaseShare - shippingShare,
    Math.max(
      0,
      ((Number(result.platform_fees_cny) + Number(result.vat_cny) + Number(result.ad_cost_cny)) /
        priceCnyNum) *
        100,
    ),
  );
  const profitShare = Math.max(0, 100 - purchaseShare - shippingShare - feesAndAdShare);

  const riskMeta = RISK_BADGE[result.risk_level];
  const promoPctNum = Number(result.promo_analysis.promo_discount_pct);
  const bench = result.sku_benchmark;
  const deltaNum =
    result.margin_delta_pct !== null && result.margin_delta_pct !== undefined
      ? Number(result.margin_delta_pct)
      : null;

  const findLine = (key: string) => result.cost_breakdown.find((l) => l.key === key);
  const purchaseAndStickerCny = Number(result.purchase_cost_cny) + Number(result.sticker_fee_cny);
  const purchaseAndStickerRub =
    Number(findLine('purchase')?.amount_rub ?? 0) + Number(findLine('sticker')?.amount_rub ?? 0);
  const purchaseAndStickerPct = ((purchaseAndStickerCny / priceCnyNum) * 100).toFixed(2);
  const platformSubLines = result.cost_breakdown.filter((l) => PLATFORM_KEYS.has(l.key));
  const vatLine = findLine('vat');
  const platformPct = ((Number(result.platform_fees_cny) / priceCnyNum) * 100).toFixed(2);
  const showRub = tableCurrency === 'RUB';
  const fmtTableAmt = (cnyVal: string | number, rubVal: string | number) =>
    showRub ? formatCurrency(rubVal, 'RUB') : formatMoney(cnyVal);

  return (
    <div className="space-y-4">
      {/* 1. Calm Adaptive Hero Card (Forward -> Profit first; Reverse -> Suggested Price first) */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {result.input_mode === 'reverse'
                  ? '建议零售价（含税费与目标净利）'
                  : `当前售价 ${formatMoney(result.selling_price_cny)}（${formatCurrency(result.selling_price_rub, 'RUB')}）下 · 预计单笔净利`}
              </span>
              <Badge tone={riskMeta.tone}>{riskMeta.label}</Badge>
              {loading ? <span className="text-xs text-muted-foreground">更新中…</span> : null}
            </div>

            {result.input_mode === 'reverse' ? (
              <div className="mt-2 flex flex-wrap items-baseline gap-3">
                <span className="font-mono-num text-[30px] font-semibold leading-none tracking-tight text-foreground">
                  {formatMoney(result.selling_price_cny)}
                </span>
                <span className="font-mono-num text-sm text-muted-foreground">
                  {formatCurrency(result.selling_price_rub, 'RUB')}
                </span>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap items-baseline gap-3">
                <span
                  className={cn(
                    'font-mono-num text-[30px] font-semibold leading-none tracking-tight',
                    netProfitNum < 0 ? 'text-red-600' : 'text-emerald-700',
                  )}
                >
                  {formatMoney(result.net_profit_cny)}
                </span>
                <span className="font-mono-num text-sm text-muted-foreground">
                  净利率 {result.net_margin_pct}%
                </span>
              </div>
            )}
          </div>

          {promoPctNum > 0 ? (
            <Badge tone={result.promo_analysis.is_below_floor ? 'rose' : 'emerald'}>
              -{result.promo_analysis.promo_discount_pct}% 折后净利{' '}
              {formatMoney(result.promo_analysis.discounted_net_profit_cny)}（
              {result.promo_analysis.discounted_net_margin_pct}%）
            </Badge>
          ) : null}
        </div>

        {/* 2 Key Decision Blocks */}
        <div className="grid grid-cols-1 gap-3 rounded-lg bg-muted/50 p-3.5 sm:grid-cols-2">
          {result.input_mode === 'reverse' ? (
            <div>
              <div className="text-xs text-muted-foreground">对应单笔净利</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span
                  className={cn(
                    'font-mono-num text-lg font-semibold',
                    netProfitNum < 0 ? 'text-red-600' : 'text-emerald-700',
                  )}
                >
                  {formatMoney(result.net_profit_cny)}
                </span>
                <span className="font-mono-num text-xs text-muted-foreground">
                  净利率 {result.net_margin_pct}%
                </span>
              </div>
            </div>
          ) : (
            <div>
              <div className="text-xs text-muted-foreground">保本防亏底价</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono-num text-lg font-semibold text-foreground">
                  {result.break_even_price_cny ? formatMoney(result.break_even_price_cny) : '—'}
                </span>
                <span className="font-mono-num text-xs text-muted-foreground">
                  {result.break_even_price_rub ? formatCurrency(result.break_even_price_rub, 'RUB') : ''} · 最多让利{' '}
                  {result.promo_analysis.max_safe_discount_pct}%
                </span>
              </div>
            </div>
          )}

          <div>
            <div className="text-xs text-muted-foreground">
              {result.input_mode === 'reverse' ? '保本底价 · 广告 ROI 红线' : '广告保本 ROI 红线'}
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono-num text-lg font-semibold text-foreground">
                {result.input_mode === 'reverse'
                  ? result.break_even_price_cny
                    ? formatMoney(result.break_even_price_cny)
                    : '—'
                  : result.break_even_roi
                    ? `${result.break_even_roi}x`
                    : '无法保本'}
              </span>
              <span className="font-mono-num text-xs text-muted-foreground">
                {result.input_mode === 'reverse'
                  ? `ROI ${result.break_even_roi ? `${result.break_even_roi}x` : '—'} · 最多让利 ${result.promo_analysis.max_safe_discount_pct}%`
                  : `广告前毛利 ${formatMoney(result.pre_ad_profit_cny)} (${result.pre_ad_margin_pct}%)`}
              </span>
            </div>
          </div>
        </div>

        {/* Clean 4-segment visual bar (details are in the table below) */}
        <div
          className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
          title={`采购 ${purchaseShare.toFixed(1)}% · 物流 ${shippingShare.toFixed(1)}% · 税费与平台广告 ${feesAndAdShare.toFixed(1)}% · 净利 ${result.net_margin_pct}%`}
        >
          <div className="bg-zinc-900" style={{ width: `${purchaseShare}%` }} />
          <div className="bg-zinc-500" style={{ width: `${shippingShare}%` }} />
          <div className="bg-amber-500" style={{ width: `${feesAndAdShare}%` }} />
          <div className="bg-emerald-600" style={{ width: `${profitShare}%` }} />
        </div>

        {/* Logistics Summary Line */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Scale className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="font-medium text-foreground">{result.selected_tariff.name}</span>
            <span className="font-mono-num font-semibold text-foreground">
              {formatMoney(result.shipping_cny)}
            </span>
            <span className="text-muted-foreground">
              （{result.weight_basis === 'volumetric' ? '抛重' : '实重'} {result.chargeable_weight_kg} kg）
            </span>
          </div>

          <button
            type="button"
            onClick={() => setChannelsOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <span>换渠道比价</span>
            {channelsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        </div>

        {channelsOpen ? (
          <div className="divide-y divide-border/70 rounded-md border border-border">
            {result.candidate_channels.map((ch) => (
              <button
                key={ch.tariff_id}
                type="button"
                onClick={() => onSelectChannel(ch.tariff_id)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors cursor-pointer',
                  ch.is_selected ? 'bg-muted/80 font-medium text-foreground' : 'hover:bg-muted/40',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {ch.is_selected ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                  ) : (
                    <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-border" />
                  )}
                  <span className="truncate">{ch.name}</span>
                  {new Set(result.candidate_channels.map((c) => c.provider_name)).size > 1 ? (
                    <Badge tone="neutral">{ch.provider_name}</Badge>
                  ) : null}
                  {ch.warnings.length > 0 ? <Badge tone="amber">超限</Badge> : null}
                </span>
                <span className="font-mono-num shrink-0 font-semibold">
                  {formatMoney(ch.shipping_cny)}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </Card>

      {/* Cliff Optimization Tips */}
      {result.cliff_tips && result.cliff_tips.length > 0 ? (
        <NoticeBanner tone="emerald">
          <div className="space-y-1 text-xs">
            {result.cliff_tips.map((tip) => (
              <div key={tip}>{tip}</div>
            ))}
          </div>
        </NoticeBanner>
      ) : null}

      {/* Warnings Banner */}
      {result.warnings.length > 0 ? (
        <NoticeBanner
          tone={
            result.risk_level === 'loss' || (promoPctNum > 0 && result.promo_analysis.is_below_floor)
              ? 'rose'
              : 'amber'
          }
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <ul className="space-y-0.5 text-xs">
              {result.warnings.map((w) => (
                <li key={w}>· {w}</li>
              ))}
            </ul>
          </div>
        </NoticeBanner>
      ) : null}

      {/* 2. Clean 3-column P&L Summary with Card Header Currency Toggle */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <span className="text-[13px] font-semibold text-foreground">费用与利润明细</span>
          <Tabs
            value={tableCurrency}
            onChange={setTableCurrency}
            options={[
              { value: 'CNY', label: '¥ CNY' },
              { value: 'RUB', label: '₽ RUB' },
            ]}
            className="p-0.5"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                <th className="w-[52%] px-4 py-2 text-left">费用项目</th>
                <th className="w-[26%] px-4 py-2 text-right">金额 ({tableCurrency})</th>
                <th className="w-[22%] px-4 py-2 text-right">占售价</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              <tr className="hover:bg-muted/30">
                <td className="px-4 py-2.5 text-foreground">采购与包材成本</td>
                <td className="px-4 py-2.5 text-right font-mono-num text-foreground">
                  {fmtTableAmt(purchaseAndStickerCny.toFixed(2), purchaseAndStickerRub.toFixed(2))}
                </td>
                <td className="px-4 py-2.5 text-right font-mono-num text-muted-foreground">
                  {purchaseAndStickerPct}%
                </td>
              </tr>

              <tr className="hover:bg-muted/30">
                <td className="px-4 py-2.5 text-foreground">国际物流（{result.selected_tariff.name}）</td>
                <td className="px-4 py-2.5 text-right font-mono-num text-foreground">
                  {fmtTableAmt(result.shipping_cny, result.shipping_rub)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono-num text-muted-foreground">
                  {findLine('shipping')?.pct_of_price ?? '0.00'}%
                </td>
              </tr>

              {vatLine ? (
                <tr className="hover:bg-muted/30">
                  <td className="px-4 py-2.5 text-foreground">{vatLine.label}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num text-foreground">
                    {fmtTableAmt(vatLine.amount_cny, vatLine.amount_rub)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-num text-muted-foreground">
                    {vatLine.pct_of_price}%
                  </td>
                </tr>
              ) : null}

              <tr className="hover:bg-muted/30">
                <td className="px-4 py-2.5 text-foreground">
                  <button
                    type="button"
                    onClick={() => setPlatformOpen((v) => !v)}
                    className="inline-flex items-center gap-1 font-medium text-foreground hover:underline cursor-pointer"
                  >
                    <span>平台扣费合计</span>
                    {platformOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                  </button>
                </td>
                <td className="px-4 py-2.5 text-right font-mono-num text-foreground">
                  {fmtTableAmt(result.platform_fees_cny, result.platform_fees_rub)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono-num text-muted-foreground">
                  {platformPct}%
                </td>
              </tr>

              {platformOpen
                ? platformSubLines.map((sub) => (
                    <tr key={sub.key} className="bg-muted/20 text-xs text-muted-foreground">
                      <td className="py-1.5 pl-8 pr-4">· {sub.label}</td>
                      <td className="px-4 py-1.5 text-right font-mono-num">
                        {fmtTableAmt(sub.amount_cny, sub.amount_rub)}
                      </td>
                      <td className="px-4 py-1.5 text-right font-mono-num">{sub.pct_of_price}%</td>
                    </tr>
                  ))
                : null}

              <tr className="hover:bg-muted/30">
                <td className="px-4 py-2.5 text-foreground">广告推广预留</td>
                <td className="px-4 py-2.5 text-right font-mono-num text-foreground">
                  {fmtTableAmt(result.ad_cost_cny, result.ad_cost_rub)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono-num text-muted-foreground">
                  {findLine('advertising')?.pct_of_price ?? '0.00'}%
                </td>
              </tr>

              <tr className="bg-muted/60 font-semibold">
                <td className="px-4 py-2.5 text-foreground">预计单笔净利</td>
                <td
                  className={cn(
                    'px-4 py-2.5 text-right font-mono-num',
                    netProfitNum < 0 ? 'text-red-600' : 'text-emerald-700',
                  )}
                >
                  {fmtTableAmt(result.net_profit_cny, result.net_profit_rub)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono-num text-foreground">
                  {result.net_margin_pct}%
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      {/* Optional SKU 30-day Actual Benchmark (only shown when importing an existing SKU) */}
      {bench ? (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />
              <span>已导入 SKU 实测对照（{bench.sku} · {bench.window_label}）</span>
            </div>
            {deltaNum !== null ? (
              <Badge tone={deltaNum >= 0 ? 'emerald' : 'rose'}>
                比实测 {deltaNum >= 0 ? `+${result.margin_delta_pct}%` : `${result.margin_delta_pct}%`}
              </Badge>
            ) : null}
          </div>
          {bench.accounted_order_count > 0 ? (
            <div className="mt-2.5 grid grid-cols-3 gap-3 text-xs">
              <div>
                <span className="text-muted-foreground">实测毛利率</span>
                <div className="mt-0.5 font-mono-num text-sm font-semibold text-foreground">
                  {bench.actual_margin_pct !== null ? `${bench.actual_margin_pct}%` : '—'}
                </div>
              </div>
              <div>
                <span className="text-muted-foreground">实测件均净利</span>
                <div className="mt-0.5 font-mono-num text-sm font-semibold text-foreground">
                  {formatMoney(bench.avg_net_profit_cny)}
                </div>
              </div>
              <div>
                <span className="text-muted-foreground">样本 / 退货率</span>
                <div className="mt-0.5 font-mono-num text-sm font-semibold text-foreground">
                  {bench.order_count} 单 · {bench.return_rate_pct !== null ? `${bench.return_rate_pct}%` : '—'}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-1.5 text-xs text-muted-foreground">
              该 SKU 暂无已核算历史订单，不展示实测对照。
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
