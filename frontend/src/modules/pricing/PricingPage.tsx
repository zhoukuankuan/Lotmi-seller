import { useQuery } from '@tanstack/react-query';
import { Select as AntSelect } from 'antd';
import { BookmarkPlus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { useStoreSelection } from '@/shared/hooks/useStores';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Button } from '@/shared/ui/Button';
import { FilterBar, NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { Tabs } from '@/shared/ui/Tabs';
import { PricingInputPanel } from './components/PricingInputPanel';
import { PricingResultPanel } from './components/PricingResultPanel';
import { SaveScenarioModal } from './components/SaveScenarioModal';
import { ScenarioTableTab } from './components/ScenarioTableTab';
import { TariffLibraryTab } from './components/TariffLibraryTab';
import {
  INITIAL_PRICING_FORM,
  toCalculatePayload,
  type PricingCalcResult,
  type PricingFormState,
  type PricingScenarioItem,
  type PricingTabKey,
} from './types';

const CUSTOM_DEFAULTS_KEY = 'atlix:pricing_custom_defaults';

interface CustomPricingDefaults {
  exchangeRate?: string;
  stickerFeeCny?: string;
  returnRatePct?: string;
  acquiringPct?: string;
  electronicServicePct?: string;
  electronicServiceMinRub?: string;
  electronicServiceMaxRub?: string;
  contractConclusionPct?: string;
  withdrawalPct?: string;
  importVatPct?: string;
}

function loadCustomDefaults(): CustomPricingDefaults {
  try {
    const raw = window.localStorage.getItem(CUSTOM_DEFAULTS_KEY);
    return raw ? (JSON.parse(raw) as CustomPricingDefaults) : {};
  } catch {
    return {};
  }
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

export function PricingPage() {
  const { user, permissions } = useAuth();
  const canWrite = permissions.canUsePricing;
  const isAdmin = user?.role === 'admin';

  const { get, set } = useUrlFilters();
  const rawTab = get('tab', 'calc');
  const activeTab: PricingTabKey =
    rawTab === 'scenarios' || rawTab === 'tariffs' ? rawTab : 'calc';

  const { storeId, setStoreId, storeOptions } = useStoreSelection();
  const [form, setForm] = useState<PricingFormState>(() => ({
    ...INITIAL_PRICING_FORM,
    ...loadCustomDefaults(),
  }));
  const [skuSearch, setSkuSearch] = useState('');
  const [saveOpen, setSaveOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const skipDefaultsRef = useRef(false);

  const patchForm = useCallback((patch: Partial<PricingFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  }, []);

  const tariffsQuery = useQuery({
    queryKey: ['pricing-tariffs'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/pricing/tariffs');
      if (error) throw error;
      return data;
    },
  });

  const defaultsQuery = useQuery({
    queryKey: ['pricing-defaults', storeId],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/pricing/defaults', {
        params: { query: { store_id: storeId || undefined } },
      });
      if (error) throw error;
      return data;
    },
  });

  const applyStoreDefaults = useCallback((d: NonNullable<typeof defaultsQuery.data>) => {
    const custom = loadCustomDefaults();
    setForm((prev) => ({
      ...prev,
      exchangeRate: custom.exchangeRate ?? INITIAL_PRICING_FORM.exchangeRate,
      stickerFeeCny: custom.stickerFeeCny ?? INITIAL_PRICING_FORM.stickerFeeCny,
      returnRatePct: custom.returnRatePct ?? INITIAL_PRICING_FORM.returnRatePct,
      commissionPct: d.commission_pct,
      acquiringPct: custom.acquiringPct ?? d.acquiring_pct,
      electronicServicePct: custom.electronicServicePct ?? d.electronic_service_pct,
      electronicServiceMinRub: custom.electronicServiceMinRub ?? d.electronic_service_min_rub,
      electronicServiceMaxRub: custom.electronicServiceMaxRub ?? d.electronic_service_max_rub,
      contractConclusionPct: custom.contractConclusionPct ?? d.contract_conclusion_pct,
      withdrawalPct: custom.withdrawalPct ?? prev.withdrawalPct,
      importVatPct: custom.importVatPct ?? prev.importVatPct,
    }));
  }, []);

  const handleSaveCustomDefaults = useCallback((current: PricingFormState) => {
    const next: CustomPricingDefaults = {
      exchangeRate: current.exchangeRate,
      stickerFeeCny: current.stickerFeeCny,
      returnRatePct: current.returnRatePct,
      acquiringPct: current.acquiringPct,
      electronicServicePct: current.electronicServicePct,
      electronicServiceMinRub: current.electronicServiceMinRub,
      electronicServiceMaxRub: current.electronicServiceMaxRub,
      contractConclusionPct: current.contractConclusionPct,
      withdrawalPct: current.withdrawalPct,
      importVatPct: current.importVatPct,
    };
    try {
      window.localStorage.setItem(CUSTOM_DEFAULTS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
    setNotice('已将当前高级参数设为本地默认');
  }, []);

  useEffect(() => {
    if (!defaultsQuery.data) return;
    if (skipDefaultsRef.current) {
      skipDefaultsRef.current = false;
      return;
    }
    applyStoreDefaults(defaultsQuery.data);
  }, [defaultsQuery.data, applyStoreDefaults]);

  const skusQuery = useQuery({
    queryKey: ['pricing-skus', storeId, skuSearch],
    enabled: Boolean(storeId),
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/pricing/skus', {
        params: { query: { store_id: storeId, q: skuSearch || undefined } },
      });
      if (error) throw error;
      return data;
    },
  });

  const handleSelectSku = useCallback(
    async (skuVal?: string) => {
      const nextSku = skuVal?.trim() || '';
      if (!nextSku || !storeId) {
        patchForm({ sku: '', productName: '' });
        return;
      }
      patchForm({ sku: nextSku });
      const { data } = await apiClient.GET('/api/pricing/sku-context', {
        params: { query: { store_id: storeId, sku: nextSku } },
      });
      if (data) {
        setForm((prev) => ({
          ...prev,
          sku: nextSku,
          productName: data.product_name || nextSku,
          purchaseCostCny: data.latest_cost_cny ?? prev.purchaseCostCny,
        }));
      }
    },
    [storeId, patchForm],
  );

  const calcPayload = useMemo(() => toCalculatePayload(form, storeId), [form, storeId]);
  const debouncedPayload = useDebouncedValue(calcPayload, 250);

  const calcQuery = useQuery({
    queryKey: ['pricing-calculate', debouncedPayload],
    enabled: activeTab === 'calc' && debouncedPayload !== null,
    retry: false,
    queryFn: async () => {
      if (!debouncedPayload) return undefined;
      const { data, error } = await apiClient.POST('/api/pricing/calculate', {
        body: debouncedPayload,
      });
      if (error) throw error;
      return data as PricingCalcResult;
    },
  });

  const handleLoadScenario = useCallback(
    (item: PricingScenarioItem) => {
      skipDefaultsRef.current = true;
      if (item.store_id) {
        setStoreId(item.store_id);
      }
      setForm({
        sku: item.sku || '',
        productName: item.product_name,
        inputMode: item.input_mode === 'reverse' ? 'reverse' : 'forward',
        priceCurrency: item.price_currency === 'CNY' ? 'CNY' : 'RUB',
        sellingPrice:
          item.price_currency === 'CNY' ? item.selling_price_cny : item.selling_price_rub,
        targetNetMarginPct: item.target_net_margin_pct ?? item.computed_net_margin_pct,
        purchaseCostCny: item.purchase_cost_cny,
        stickerFeeCny: item.sticker_fee_cny,
        exchangeRate: item.exchange_rate,
        actualWeightKg: item.actual_weight_kg,
        lengthCm: item.length_cm || '',
        widthCm: item.width_cm || '',
        heightCm: item.height_cm || '',
        tariffId: item.tariff_id || '',
        providerName: 'Auto',
        tierKey: 'Auto',
        transportType: 'Auto',
        commissionPct: item.commission_pct,
        returnRatePct: item.return_rate_pct,
        acquiringPct: item.acquiring_pct,
        electronicServicePct: item.electronic_service_pct,
        electronicServiceMinRub: item.electronic_service_min_rub,
        electronicServiceMaxRub: item.electronic_service_max_rub,
        contractConclusionPct: item.contract_conclusion_pct,
        withdrawalPct: item.withdrawal_pct,
        adPct: item.ad_pct,
        promoDiscountPct: item.promo_discount_pct,
        includeImportVat: item.include_import_vat,
        importVatPct: item.import_vat_pct,
      });
      set({ tab: null });
      setNotice(`已载入方案「${item.product_name}」到测算台`);
    },
    [set, setStoreId],
  );

  const skuOptions = useMemo(
    () =>
      (skusQuery.data ?? []).map((item) => ({
        value: item.sku,
        label: `${item.sku}${item.product_name ? ` · ${item.product_name}` : ''}${
          item.latest_cost_cny ? ` (¥${item.latest_cost_cny})` : ''
        }`,
      })),
    [skusQuery.data],
  );

  const calcErrorText = calcQuery.error
    ? extractErrorMessage(calcQuery.error, '测算参数有误，请检查输入')
    : null;

  return (
    <PageLayout
      title="价格计算器"
      actions={
        <Tabs
          value={activeTab}
          onChange={(val) => set({ tab: val === 'calc' ? null : val })}
          options={[
            { value: 'calc', label: '定价测算台' },
            { value: 'scenarios', label: '已存方案' },
            {
              value: 'tariffs',
              label: '物流资费库',
              badge: (
                <span className="font-mono-num text-xs text-muted-foreground">
                  {tariffsQuery.data?.length ?? 0}
                </span>
              ),
            },
          ]}
        />
      }
    >
      {notice ? (
        <NoticeBanner tone="emerald">
          <div className="flex items-center justify-between gap-2">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs underline cursor-pointer"
            >
              关闭
            </button>
          </div>
        </NoticeBanner>
      ) : null}

      {activeTab === 'calc' ? (
        <div className="space-y-4">
          <FilterBar>
            <AntSelect
              value={storeId}
              onChange={(val) => {
                setStoreId(val);
                patchForm({ sku: '', productName: '' });
              }}
              options={storeOptions}
              className="w-44"
            />

            <AntSelect
              showSearch
              allowClear
              disabled={!storeId}
              value={form.sku || undefined}
              onSearch={setSkuSearch}
              onChange={(val) => {
                void handleSelectSku(val);
              }}
              filterOption={false}
              options={skuOptions}
              placeholder={storeId ? '从已有 SKU 导入参数（可选）' : '请先选择店铺'}
              className="min-w-[240px] flex-1 max-w-sm"
            />

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  if (defaultsQuery.data) {
                    applyStoreDefaults(defaultsQuery.data);
                    setNotice('已重置为当前店铺默认费率与最新汇率');
                  }
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                恢复店铺默认
              </Button>

              {canWrite ? (
                <Button
                  disabled={!calcPayload || !calcQuery.data}
                  onClick={() => setSaveOpen(true)}
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  保存新品方案
                </Button>
              ) : null}
            </div>
          </FilterBar>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <PricingInputPanel
                form={form}
                onPatch={patchForm}
                tariffs={tariffsQuery.data ?? []}
                defaults={defaultsQuery.data}
                activeTierKey={calcQuery.data?.selected_tariff.tier_key}
                onSaveDefaults={handleSaveCustomDefaults}
              />
            </div>

            <div className="lg:col-span-7">
              <PricingResultPanel
                result={calcQuery.data}
                loading={calcQuery.isFetching}
                errorMessage={calcErrorText}
                onSelectChannel={(id) => patchForm({ tariffId: id })}
              />
            </div>
          </div>
        </div>
      ) : null}

      {activeTab === 'scenarios' ? (
        <ScenarioTableTab
          storeId={storeId}
          canWrite={canWrite}
          onLoadScenario={handleLoadScenario}
          onNotify={setNotice}
        />
      ) : null}

      {activeTab === 'tariffs' ? (
        <TariffLibraryTab
          tariffs={tariffsQuery.data ?? []}
          loading={tariffsQuery.isFetching}
          canWrite={canWrite}
          isAdmin={isAdmin}
          onNotify={setNotice}
        />
      ) : null}

      <SaveScenarioModal
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        defaultName={form.productName || (form.sku ? `SKU ${form.sku} 定价方案` : '新品定价方案')}
        storeId={storeId || undefined}
        sku={form.sku || undefined}
        calcPayload={calcPayload}
        calcResult={calcQuery.data}
        onSaved={(savedName) => setNotice(`已保存定价方案「${savedName}」`)}
      />
    </PageLayout>
  );
}
