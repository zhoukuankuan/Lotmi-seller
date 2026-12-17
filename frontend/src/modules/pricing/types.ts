import type { components } from '@/shared/api/schema';

export type TariffItem = components['schemas']['TariffResponse'];
export type PricingDefaults = components['schemas']['PricingDefaultsResponse'];
export type PricingSkuOption = components['schemas']['PricingSkuOption'];
export type SkuBenchmark = components['schemas']['SkuBenchmarkResponse'];
export type PricingCalcRequest = components['schemas']['PricingCalculateRequest'];
export type PricingCalcResult = components['schemas']['PricingCalculateResponse'];
export type PricingScenarioItem = components['schemas']['PricingScenarioResponse'];

export type PricingTabKey = 'calc' | 'scenarios' | 'tariffs';
export type PricingMode = 'forward' | 'reverse';
export type PriceCurrency = 'RUB' | 'CNY';

export interface PricingFormState {
  sku: string;
  productName: string;
  inputMode: PricingMode;
  priceCurrency: PriceCurrency;
  sellingPrice: string;
  targetNetMarginPct: string;
  purchaseCostCny: string;
  stickerFeeCny: string;
  exchangeRate: string;
  actualWeightKg: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  tariffId: string;
  providerName: string;
  tierKey: string;
  transportType: string;
  commissionPct: string;
  returnRatePct: string;
  acquiringPct: string;
  electronicServicePct: string;
  electronicServiceMinRub: string;
  electronicServiceMaxRub: string;
  contractConclusionPct: string;
  withdrawalPct: string;
  adPct: string;
  promoDiscountPct: string;
  includeImportVat: boolean;
  importVatPct: string;
}

export const INITIAL_PRICING_FORM: PricingFormState = {
  sku: '',
  productName: '',
  inputMode: 'forward',
  priceCurrency: 'CNY',
  sellingPrice: '134',
  targetNetMarginPct: '20',
  purchaseCostCny: '30',
  stickerFeeCny: '2',
  exchangeRate: '12.5',
  actualWeightKg: '0.3',
  lengthCm: '20',
  widthCm: '15',
  heightCm: '8',
  tariffId: '',
  providerName: 'Auto',
  tierKey: 'Auto',
  transportType: 'Auto',
  commissionPct: '12',
  returnRatePct: '5',
  acquiringPct: '1.5',
  electronicServicePct: '2',
  electronicServiceMinRub: '15',
  electronicServiceMaxRub: '200',
  contractConclusionPct: '0.33',
  withdrawalPct: '1.2',
  adPct: '8',
  promoDiscountPct: '0',
  includeImportVat: Date.now() >= Date.parse('2027-01-01T00:00:00+03:00'),
  importVatPct: '22',
};

export const TIER_OPTIONS = [
  { value: 'Auto', label: '自动匹配货值/重量档位' },
  { value: 'ExtraSmall', label: 'ExtraSmall 超轻小件 (¥0.01~135, ≤0.5 kg)' },
  { value: 'Budget', label: 'Budget 低客单重件 (¥0.01~135, >0.5 kg)' },
  { value: 'Small', label: 'Small 轻小件 (¥135.01~635, ≤2 kg)' },
  { value: 'Big', label: 'Big 大件 (¥135.01~635, >2 kg 计抛)' },
  { value: 'PremiumSmall', label: 'PremiumSmall 高客单小件 (>¥635, ≤5 kg)' },
  { value: 'PremiumBig', label: 'PremiumBig 高客单大件 (>¥635, >5 kg 计抛)' },
  { value: 'Custom', label: 'Custom 自定义渠道' },
];

export const TRANSPORT_OPTIONS = [
  { value: 'Auto', label: '自动选最省运费渠道' },
  { value: 'Economy', label: 'Economy 陆运经济 (15-25天)' },
  { value: 'Standard', label: 'Standard 陆空标准 (10-15天)' },
  { value: 'Express', label: 'Express 陆空特快 (5-10天)' },
];

function positiveOrNull(raw: string): string | null {
  const n = Number(raw);
  return raw.trim() !== '' && Number.isFinite(n) && n > 0 ? raw.trim() : null;
}

export function toCalculatePayload(
  form: PricingFormState,
  storeId?: string,
): PricingCalcRequest | null {
  const ex = Number(form.exchangeRate);
  const weight = Number(form.actualWeightKg);
  const purchase = Number(form.purchaseCostCny);
  if (!Number.isFinite(ex) || ex <= 0) return null;
  if (!Number.isFinite(weight) || weight <= 0) return null;
  if (!Number.isFinite(purchase) || purchase < 0) return null;

  if (form.inputMode === 'forward') {
    const sp = Number(form.sellingPrice);
    if (!Number.isFinite(sp) || sp <= 0) return null;
  } else {
    const tm = Number(form.targetNetMarginPct);
    if (!Number.isFinite(tm) || tm < -50 || tm > 85) return null;
  }

  return {
    store_id: storeId || null,
    sku: form.sku.trim() || null,
    input_mode: form.inputMode,
    price_currency: form.priceCurrency,
    selling_price: form.inputMode === 'forward' ? form.sellingPrice.trim() : null,
    target_net_margin_pct: form.inputMode === 'reverse' ? form.targetNetMarginPct.trim() : null,
    purchase_cost_cny: form.purchaseCostCny.trim() || '0',
    sticker_fee_cny: form.stickerFeeCny.trim() || '0',
    exchange_rate: form.exchangeRate.trim(),
    actual_weight_kg: form.actualWeightKg.trim(),
    length_cm: positiveOrNull(form.lengthCm),
    width_cm: positiveOrNull(form.widthCm),
    height_cm: positiveOrNull(form.heightCm),
    tariff_id: form.tariffId || null,
    provider_name: form.providerName || 'Auto',
    tier_key: form.tierKey || 'Auto',
    transport_type: form.transportType || 'Auto',
    commission_pct: form.commissionPct.trim() || '0',
    return_rate_pct: form.returnRatePct.trim() || '0',
    acquiring_pct: form.acquiringPct.trim() || '0',
    electronic_service_pct: form.electronicServicePct.trim() || '0',
    electronic_service_min_rub: form.electronicServiceMinRub.trim() || '0',
    electronic_service_max_rub: form.electronicServiceMaxRub.trim() || '0',
    contract_conclusion_pct: form.contractConclusionPct.trim() || '0',
    withdrawal_pct: form.withdrawalPct.trim() || '0',
    ad_pct: form.adPct.trim() || '0',
    promo_discount_pct: form.promoDiscountPct.trim() || '0',
    include_import_vat: form.includeImportVat,
    import_vat_pct: form.importVatPct.trim() || '22',
  };
}
