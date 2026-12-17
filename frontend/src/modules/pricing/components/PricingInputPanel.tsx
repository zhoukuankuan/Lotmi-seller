import { Select as AntSelect, Tooltip } from 'antd';
import { HelpCircle, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Input } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { Tabs } from '@/shared/ui/Tabs';
import { cn } from '@/shared/utils/cn';
import type { PricingDefaults, PricingFormState, TariffItem } from '../types';

interface Props {
  form: PricingFormState;
  onPatch: (patch: Partial<PricingFormState>) => void;
  tariffs: TariffItem[];
  defaults?: PricingDefaults;
  activeTierKey?: string;
  onSaveDefaults?: (form: PricingFormState) => void;
}

const MARGIN_PRESETS = ['10', '15', '20', '25'];
const PROMO_PRESETS = ['0', '10', '15', '20'];

function FieldLabel({ label, hint }: { label: string; hint?: string }) {
  return (
    <label className="mb-1.5 flex items-center gap-1 text-xs font-medium text-muted-foreground">
      <span>{label}</span>
      {hint ? (
        <Tooltip title={hint}>
          <HelpCircle className="h-3.5 w-3.5 cursor-help text-muted-foreground/80" />
        </Tooltip>
      ) : null}
    </label>
  );
}

export function PricingInputPanel({
  form,
  onPatch,
  tariffs,
  defaults,
  activeTierKey,
  onSaveDefaults,
}: Props) {
  const [advancedModalOpen, setAdvancedModalOpen] = useState(false);

  const l = Number(form.lengthCm);
  const w = Number(form.widthCm);
  const h = Number(form.heightCm);
  const hasAllDims = l > 0 && w > 0 && h > 0;
  const sideSum = hasAllDims ? l + w + h : null;
  const longest = hasAllDims ? Math.max(l, w, h) : null;

  const activeTariffs = tariffs.filter((t) => t.is_active);
  const activeProviders = Array.from(new Set(activeTariffs.map((t) => t.provider_name)));
  const hasMultiProviders = activeProviders.length > 1;

  const visibleTariffs =
    hasMultiProviders && form.providerName && form.providerName !== 'Auto'
      ? activeTariffs.filter((t) => t.provider_name === form.providerName)
      : activeTariffs;

  const tariffOptions = [
    {
      value: '',
      label:
        hasMultiProviders && form.providerName !== 'Auto'
          ? `自动匹配 ${form.providerName} 最省渠道`
          : '自动匹配最省运费渠道（推荐）',
    },
    ...visibleTariffs.map((t) => ({
      value: t.id,
      label: `${hasMultiProviders && form.providerName === 'Auto' ? `[${t.provider_name}] ` : ''}${t.name} · ¥${t.base_fee_cny} + ¥${t.per_gram_fee_cny}/g`,
    })),
  ];

  const tierGuide = [
    { key: 'ExtraSmall', title: 'Extra Small 轻小件', rule: '售价 ≤ ¥135 · 实重 ≤ 0.5 kg', note: '¥2.90 + ¥0.0247/g' },
    { key: 'Small', title: 'Small 标准小件', rule: '¥135~¥635 · 实重 ≤ 2 kg', note: '¥15.48 + ¥0.0242/g' },
    { key: 'Big', title: 'Budget / Big / Premium', rule: '> 0.5 kg 或 > ¥635 · 200€≈¥1,600', note: 'Big/PremBig 计抛 /12000' },
  ];

  const isGuideActive = (k: string) => {
    if (!activeTierKey) return false;
    if (k === 'Big') return ['Budget', 'Big', 'PremiumSmall', 'PremiumBig'].includes(activeTierKey);
    return activeTierKey === k;
  };

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-4">
      {/* Mode Switch + 22% VAT Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          value={form.inputMode}
          onChange={(val) => onPatch({ inputMode: val })}
          options={[
            { value: 'forward', label: '按售价算利润' },
            { value: 'reverse', label: '按净利率反推售价' },
          ]}
        />
        <button
          type="button"
          onClick={() => onPatch({ includeImportVat: !form.includeImportVat })}
          title="2027年1月1日起跨境包裹按 22/122 (≈18.03%) 价内代扣进口 VAT，点击可切换试算"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
            form.includeImportVat
              ? 'border-foreground bg-primary text-primary-foreground'
              : 'border-border bg-background text-muted-foreground hover:text-foreground',
          )}
        >
          <span>
            {form.includeImportVat
              ? `试算含 ${form.importVatPct || '22'}% VAT`
              : `不含 ${form.importVatPct || '22'}% VAT（1.1生效）`}
          </span>
        </button>
      </div>

      {/* 1. Primary Price (CNY) or Target Margin */}
      {form.inputMode === 'forward' ? (
        <div>
          <FieldLabel label="设定售价 (¥ CNY)" />
          <Input
            type="number"
            step="0.01"
            min="0.01"
            value={form.sellingPrice}
            onChange={(e) => onPatch({ sellingPrice: e.target.value, priceCurrency: 'CNY' })}
            placeholder="如 134"
            className="h-10 font-mono-num text-right text-base font-semibold"
          />
        </div>
      ) : (
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <FieldLabel
              label="目标净利率 (%)"
              hint="按当前成本、物流、VAT 与平台费率分段反推最低建议售价"
            />
            <div className="flex items-center gap-1">
              {MARGIN_PRESETS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onPatch({ targetNetMarginPct: m })}
                  className={cn(
                    'rounded border px-2 py-0.5 text-xs font-mono-num transition-colors cursor-pointer',
                    form.targetNetMarginPct === m
                      ? 'border-foreground bg-primary text-primary-foreground'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground',
                  )}
                >
                  {m}%
                </button>
              ))}
            </div>
          </div>
          <Input
            type="number"
            step="0.1"
            min="-50"
            max="85"
            value={form.targetNetMarginPct}
            onChange={(e) => onPatch({ targetNetMarginPct: e.target.value })}
            placeholder="如 20"
            className="h-10 font-mono-num text-right text-base font-semibold"
          />
        </div>
      )}

      {/* 2. Purchase Cost, Commission, Ad Budget */}
      <div className="grid grid-cols-3 gap-3">
        <div>
          <FieldLabel label="采购成本 (¥)" />
          <Input
            type="number"
            step="0.01"
            min="0"
            value={form.purchaseCostCny}
            onChange={(e) => onPatch({ purchaseCostCny: e.target.value })}
            className="font-mono-num text-right"
          />
        </div>
        <div>
          <FieldLabel label="类目佣金 (%)" hint="默认读取店铺费率规则，可按新品类目微调" />
          <Input
            type="number"
            step="0.1"
            min="0"
            value={form.commissionPct}
            onChange={(e) => onPatch({ commissionPct: e.target.value })}
            className="font-mono-num text-right"
          />
        </div>
        <div>
          <FieldLabel label="广告预留 (%)" />
          <Input
            type="number"
            step="0.1"
            min="0"
            value={form.adPct}
            onChange={(e) => onPatch({ adPct: e.target.value })}
            className="font-mono-num text-right"
          />
        </div>
      </div>

      {/* 3. Weight & Dimensions */}
      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">包裹实重与尺寸（自动校验抛重）</span>
          {hasAllDims && sideSum !== null && longest !== null ? (
            <span className="font-mono-num text-xs text-muted-foreground">
              三边和 {sideSum.toFixed(0)} · 最长 {longest.toFixed(0)} cm
            </span>
          ) : null}
        </div>
        <div className="grid grid-cols-4 gap-2">
          <div>
            <Input
              type="number"
              step="0.01"
              min="0.001"
              value={form.actualWeightKg}
              onChange={(e) => onPatch({ actualWeightKg: e.target.value })}
              placeholder="实重 kg"
              className="font-mono-num text-right"
            />
            <div className="mt-1 text-center text-xs text-muted-foreground">实重 kg</div>
          </div>
          <div>
            <Input
              type="number"
              step="0.1"
              min="0"
              value={form.lengthCm}
              onChange={(e) => onPatch({ lengthCm: e.target.value })}
              placeholder="长"
              className="font-mono-num text-right"
            />
            <div className="mt-1 text-center text-xs text-muted-foreground">长 cm</div>
          </div>
          <div>
            <Input
              type="number"
              step="0.1"
              min="0"
              value={form.widthCm}
              onChange={(e) => onPatch({ widthCm: e.target.value })}
              placeholder="宽"
              className="font-mono-num text-right"
            />
            <div className="mt-1 text-center text-xs text-muted-foreground">宽 cm</div>
          </div>
          <div>
            <Input
              type="number"
              step="0.1"
              min="0"
              value={form.heightCm}
              onChange={(e) => onPatch({ heightCm: e.target.value })}
              placeholder="高"
              className="font-mono-num text-right"
            />
            <div className="mt-1 text-center text-xs text-muted-foreground">高 cm</div>
          </div>
        </div>
      </div>

      {/* 4. Single or Multi-Provider Logistics Selector */}
      {hasMultiProviders ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <FieldLabel label="物流商" />
            <AntSelect
              value={form.providerName || 'Auto'}
              onChange={(val) =>
                onPatch({
                  providerName: val,
                  tariffId: '',
                  tierKey: 'Auto',
                  transportType: 'Auto',
                })
              }
              options={[
                { value: 'Auto', label: '全部比价' },
                ...activeProviders.map((p) => ({ value: p, label: p })),
              ]}
              className="w-full"
            />
          </div>
          <div className="sm:col-span-2">
            <FieldLabel label="物流渠道" />
            <AntSelect
              showSearch
              optionFilterProp="label"
              value={form.tariffId}
              onChange={(val) =>
                onPatch({
                  tariffId: val || '',
                  tierKey: 'Auto',
                  transportType: 'Auto',
                })
              }
              options={tariffOptions}
              className="w-full"
            />
          </div>
        </div>
      ) : (
        <div>
          <FieldLabel label="物流渠道" />
          <AntSelect
            showSearch
            optionFilterProp="label"
            value={form.tariffId}
            onChange={(val) =>
              onPatch({
                tariffId: val || '',
                providerName: 'Auto',
                tierKey: 'Auto',
                transportType: 'Auto',
              })
            }
            options={tariffOptions}
            className="w-full"
          />
        </div>
      )}

      {/* 5. Clean One-Line Footer Opening Low-Frequency Settings Modal */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <span className="font-mono-num">
          汇率 {form.exchangeRate} · 杂费 ¥{form.stickerFeeCny || '0'} · 退货 {form.returnRatePct || '0'}%
          {Number(form.promoDiscountPct) > 0 ? ` · 折扣 -${form.promoDiscountPct}%` : ''}
        </span>
        <Button size="sm" variant="ghost" onClick={() => setAdvancedModalOpen(true)}>
          <SlidersHorizontal className="h-3.5 w-3.5" />
          高级费率与促销试算
        </Button>
      </div>

      <Modal
        open={advancedModalOpen}
        onClose={() => setAdvancedModalOpen(false)}
        title="高级费率与促销折扣试算"
        subtitle="以下参数已按当前店铺默认费率与最新汇率自动填充，仅在需要特殊测算时微调。"
        widthClass="max-w-lg"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <FieldLabel label="折算汇率 (1¥=?₽)" />
              <Input
                type="number"
                step="0.0001"
                min="0.0001"
                value={form.exchangeRate}
                onChange={(e) => onPatch({ exchangeRate: e.target.value })}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <FieldLabel label="贴单/包材 (CNY)" />
              <Input
                type="number"
                step="0.01"
                min="0"
                value={form.stickerFeeCny}
                onChange={(e) => onPatch({ stickerFeeCny: e.target.value })}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <FieldLabel label="退货预留 (%)" />
              <Input
                type="number"
                step="0.1"
                min="0"
                value={form.returnRatePct}
                onChange={(e) => onPatch({ returnRatePct: e.target.value })}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <FieldLabel label="收单费率 (%)" />
              <Input
                type="number"
                step="0.01"
                min="0"
                value={form.acquiringPct}
                onChange={(e) => onPatch({ acquiringPct: e.target.value })}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <FieldLabel label="电子服务 (%)" />
              <Input
                type="number"
                step="0.1"
                min="0"
                value={form.electronicServicePct}
                onChange={(e) => onPatch({ electronicServicePct: e.target.value })}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <FieldLabel label="电子服务上下限 (₽)" />
              <div className="grid grid-cols-2 gap-1">
                <Input
                  type="number"
                  step="1"
                  min="0"
                  value={form.electronicServiceMinRub}
                  onChange={(e) => onPatch({ electronicServiceMinRub: e.target.value })}
                  className="font-mono-num text-right px-2"
                />
                <Input
                  type="number"
                  step="1"
                  min="0"
                  value={form.electronicServiceMaxRub}
                  onChange={(e) => onPatch({ electronicServiceMaxRub: e.target.value })}
                  className="font-mono-num text-right px-2"
                />
              </div>
            </div>
            <div>
              <FieldLabel label="合同订立 (%)" />
              <Input
                type="number"
                step="0.01"
                min="0"
                value={form.contractConclusionPct}
                onChange={(e) => onPatch({ contractConclusionPct: e.target.value })}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <FieldLabel label="提现损耗 (%)" />
              <Input
                type="number"
                step="0.1"
                min="0"
                value={form.withdrawalPct}
                onChange={(e) => onPatch({ withdrawalPct: e.target.value })}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <FieldLabel label="进口 VAT 税率 (%)" />
              <Input
                type="number"
                step="0.5"
                min="0"
                max="50"
                value={form.importVatPct}
                onChange={(e) => onPatch({ importVatPct: e.target.value })}
                className="font-mono-num text-right"
              />
            </div>
          </div>

          <div className="border-t border-border pt-3">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">大促折扣预演 (%)</span>
              <div className="flex gap-1">
                {PROMO_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => onPatch({ promoDiscountPct: p })}
                    className={cn(
                      'rounded border px-2 py-0.5 text-xs font-mono-num transition-colors cursor-pointer',
                      form.promoDiscountPct === p
                        ? 'border-foreground bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    -{p}%
                  </button>
                ))}
              </div>
            </div>
            <Input
              type="number"
              step="0.5"
              min="0"
              max="90"
              value={form.promoDiscountPct}
              onChange={(e) => onPatch({ promoDiscountPct: e.target.value })}
              className="font-mono-num text-right"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              {onSaveDefaults ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => onSaveDefaults(form)}
                >
                  设为我的默认
                </Button>
              ) : null}
              {defaults?.exchange_rate ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => onPatch({ exchangeRate: defaults.exchange_rate ?? form.exchangeRate })}
                >
                  用店铺汇率 ({defaults.exchange_rate})
                </Button>
              ) : null}
            </div>
            <Button onClick={() => setAdvancedModalOpen(false)}>完成</Button>
          </div>
        </div>
      </Modal>
    </Card>

    <Card className="p-4">
      <div className="mb-2.5 flex items-center justify-between text-xs">
        <span className="font-semibold text-foreground">GLS 定价卡档速查</span>
        <span className="text-muted-foreground">先卡 ¥135 / 500g 档位</span>
      </div>
      <div className="space-y-1.5 text-xs">
        {tierGuide.map((item) => {
          const active = isGuideActive(item.key);
          return (
            <div
              key={item.key}
              className={cn(
                'flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5',
                active ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground',
              )}
            >
              <div className="min-w-0">
                <span className={active ? 'text-foreground' : 'text-foreground/80'}>{item.title}</span>
                <span className="ml-2 font-mono-num">{item.rule}</span>
              </div>
              <span className="shrink-0 font-mono-num">{item.note}</span>
            </div>
          );
        })}
      </div>
    </Card>
  </div>
  );
}
