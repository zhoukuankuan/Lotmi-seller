import { useQuery } from '@tanstack/react-query';
import { Calculator } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Drawer } from '@/shared/ui/Overlay';
import { NoticeBanner } from '@/shared/ui/PageLayout';
import { cn, formatCurrency, formatMoney } from '@/shared/utils/cn';

type StoreProductItem = components['schemas']['StoreProductItem'];

interface Props {
  product: StoreProductItem | null;
  onClose: () => void;
}

export function ProductProfitDetailDrawer({ product, onClose }: Props) {
  const navigate = useNavigate();

  const detailQuery = useQuery({
    queryKey: [
      'product-profit-detail',
      product?.id,
      product?.effective_price,
      product?.unit_cost_cny,
      product?.include_import_vat,
      product?.effective_import_vat_pct,
    ],
    enabled: Boolean(
      product &&
        !product.missing_cost &&
        !product.missing_rate &&
        product.effective_price &&
        Number(product.effective_price) > 0 &&
        product.unit_cost_cny !== null,
    ),
    queryFn: async () => {
      if (!product || !product.effective_price || product.unit_cost_cny === null) {
        return null;
      }
      const { data: defaults, error: defErr } = await apiClient.GET('/api/pricing/defaults', {
        params: { query: { store_id: product.store_id } },
      });
      if (defErr || !defaults?.exchange_rate) {
        throw defErr ?? new Error('暂无可用汇率，无法还原计算明细');
      }

      const curr = product.currency_code.toUpperCase() === 'CNY' ? 'CNY' : 'RUB';
      const weightKg =
        !product.weight_is_estimated && product.volume_weight_kg && Number(product.volume_weight_kg) > 0
          ? product.volume_weight_kg
          : '0.5';

      const { data: calc, error: calcErr } = await apiClient.POST('/api/pricing/calculate', {
        body: {
          store_id: product.store_id,
          sku: product.sku || null,
          input_mode: 'forward',
          price_currency: curr,
          selling_price: product.effective_price,
          purchase_cost_cny: product.unit_cost_cny,
          sticker_fee_cny: '0',
          exchange_rate: defaults.exchange_rate,
          actual_weight_kg: weightKg,
          provider_name: 'Auto',
          tier_key: 'Auto',
          transport_type: 'Auto',
          commission_pct: product.commission_pct ?? defaults.commission_pct,
          return_rate_pct: '0',
          acquiring_pct: defaults.acquiring_pct,
          electronic_service_pct: defaults.electronic_service_pct,
          electronic_service_min_rub: defaults.electronic_service_min_rub,
          electronic_service_max_rub: defaults.electronic_service_max_rub,
          contract_conclusion_pct: defaults.contract_conclusion_pct,
          withdrawal_pct: defaults.withdrawal_pct,
          ad_pct: '0',
          promo_discount_pct: '0',
          include_import_vat: product.include_import_vat,
          import_vat_pct: product.effective_import_vat_pct,
        },
      });
      if (calcErr) throw calcErr;
      return { defaults, calc };
    },
  });

  if (!product) return null;

  const curr = product.currency_code.toUpperCase() === 'CNY' ? 'CNY' : 'RUB';
  const calc = detailQuery.data?.calc;
  const defaults = detailQuery.data?.defaults;
  const beDisplay = calc
    ? curr === 'CNY'
      ? calc.break_even_price_cny
      : calc.break_even_price_rub
    : product.break_even_price;

  return (
    <Drawer
      open={Boolean(product)}
      onClose={onClose}
      title={`毛利与保本底价计算明细 · ${product.offer_id}`}
      subtitle={`${product.name}${product.sku ? ` · SKU ${product.sku}` : ''}`}
      widthClass="max-w-xl"
    >
      <div className="space-y-4">
        {/* Top Summary Receipt Header */}
        <div className="rounded-lg border border-border bg-muted/40 p-4">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <div className="text-xs text-muted-foreground">核算有效售价</div>
              <div className="mt-1 font-mono-num text-base font-semibold text-foreground">
                {formatCurrency(product.effective_price, curr)}
              </div>
              {calc ? (
                <div className="font-mono-num text-xs text-muted-foreground">
                  {curr === 'CNY'
                    ? `约 ${formatCurrency(calc.selling_price_rub, 'RUB')}`
                    : `折合 ${formatMoney(calc.selling_price_cny)}`}
                </div>
              ) : null}
            </div>

            <div>
              <div className="text-xs text-muted-foreground">保本防亏底价</div>
              <div className="mt-1 font-mono-num text-base font-semibold text-foreground">
                {formatCurrency(beDisplay, curr)}
              </div>
              <div className="text-xs text-muted-foreground">净利 = 0 的最低售价</div>
            </div>

            <div className="text-right">
              <div className="text-xs text-muted-foreground">预估毛利</div>
              <div
                className={cn(
                  'mt-1 font-mono-num text-base font-semibold',
                  product.is_loss ? 'text-red-600' : 'text-emerald-700',
                )}
              >
                {formatMoney(calc ? calc.net_profit_cny : product.estimated_net_profit_cny)}
              </div>
              <div className="font-mono-num text-xs text-muted-foreground">
                {calc ? `${calc.net_margin_pct}%` : product.estimated_margin_pct ? `${product.estimated_margin_pct}%` : '—'}
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/70 pt-3 text-xs text-muted-foreground">
            <Badge tone={product.include_import_vat ? 'amber' : 'neutral'}>
              {product.include_import_vat ? `22% 税改计税 (${product.effective_import_vat_pct}%)` : '免 VAT 计税'}
            </Badge>
            <Badge tone={product.weight_is_estimated ? 'amber' : 'neutral'}>
              {product.weight_is_estimated
                ? '重量未录入 · 暂按 0.5 kg 估算'
                : `体积/计费重 ${product.volume_weight_kg} kg`}
            </Badge>
            {defaults?.exchange_rate ? (
              <span className="font-mono-num">
                汇率 1 CNY = {defaults.exchange_rate} RUB（{defaults.exchange_rate_date}）
              </span>
            ) : null}
          </div>
        </div>

        {product.missing_cost || product.missing_rate ? (
          <NoticeBanner tone="amber">
            {product.missing_cost
              ? '该 SKU 尚未录入采购成本，系统不伪造 0，补录成本后即可生成完整费用拆解。'
              : '当前缺少 CNY 汇率配置，请在「汇率管理」补录后查看。'}
          </NoticeBanner>
        ) : detailQuery.isLoading ? (
          <div className="py-10 text-center text-xs text-muted-foreground">正在还原逐项费用拆解…</div>
        ) : detailQuery.error ? (
          <NoticeBanner tone="rose">
            {extractErrorMessage(detailQuery.error, '计算明细加载失败')}
          </NoticeBanner>
        ) : calc ? (
          <>
            {/* Cost Breakdown Table */}
            <div className="overflow-hidden rounded-lg border border-border">
              <div className="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
                <span className="text-xs font-semibold text-foreground">逐项扣费拆解</span>
                <span className="text-xs text-muted-foreground">
                  匹配物流：{calc.selected_tariff.name}
                </span>
              </div>
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-muted/20 text-xs text-muted-foreground">
                    <th className="px-4 py-2 text-left font-medium">项目</th>
                    <th className="px-4 py-2 text-right font-medium">人民币 (CNY)</th>
                    <th className="px-4 py-2 text-right font-medium">卢布 (RUB)</th>
                    <th className="px-4 py-2 text-right font-medium">占售价</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {calc.cost_breakdown
                    .filter((line) => Number(line.amount_cny) !== 0 || line.key === 'net_profit')
                    .map((line) => {
                      const isProfit = line.key === 'net_profit';
                      const numCny = Number(line.amount_cny);
                      return (
                        <tr key={line.key} className={isProfit ? 'bg-muted/50 font-semibold' : ''}>
                          <td className="px-4 py-2.5 text-foreground">
                            {line.label}
                            {line.key === 'commission' && product.commission_pct ? (
                              <span className="ml-1.5 font-mono-num text-xs text-muted-foreground">
                                ({product.commission_pct}%)
                              </span>
                            ) : null}
                          </td>
                          <td
                            className={cn(
                              'px-4 py-2.5 text-right font-mono-num',
                              isProfit ? (numCny < 0 ? 'text-red-600' : 'text-emerald-700') : 'text-foreground',
                            )}
                          >
                            {formatMoney(line.amount_cny)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono-num text-muted-foreground">
                            {formatCurrency(line.amount_rub, 'RUB')}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono-num text-muted-foreground">
                            {line.pct_of_price}%
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {/* Formula Explanation */}
            <div className="rounded-lg border border-border bg-card p-3.5 text-xs text-muted-foreground space-y-1.5">
              <div className="font-medium text-foreground">计算口径说明</div>
              <div>· 预估毛利 = 有效售价（当前取 {formatCurrency(product.effective_price, curr)}） − 采购成本 − 跨境物流 − 平台佣金 − 收单/电子服务/合同/提现费{product.include_import_vat ? ' − 进口价内 VAT' : ''}</div>
              <div>· 保本防亏底价 = 按上述同一套费率、物流档位与税率，二分求解「预计毛利 = ¥0.00」的最低售价</div>
            </div>
          </>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="secondary"
            onClick={() => {
              onClose();
              navigate(`/pricing?store_id=${product.store_id}`);
            }}
          >
            <Calculator className="h-3.5 w-3.5" />
            去价格计算器深入调参
          </Button>
          <Button onClick={onClose}>关闭</Button>
        </div>
      </div>
    </Drawer>
  );
}
