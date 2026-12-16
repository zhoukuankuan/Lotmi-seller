import { Select as AntSelect } from 'antd';
import { Plus } from 'lucide-react';
import type { FormEvent, RefObject } from 'react';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Input } from '@/shared/ui/Fields';
import { Tabs } from '@/shared/ui/Tabs';
import { cn } from '@/shared/utils/cn';

export const PURCHASE_CATEGORY = '采购费用';
export const INCOME_CATEGORIES = ['备用金拨入', '报销到账', '退款返还', '其他收入'] as const;
export const EXPENSE_CATEGORIES = [
  PURCHASE_CATEGORY,
  '物流运费',
  '广告充值',
  '包装耗材',
  '售后退款',
  '样品与选品',
  '运营服务费',
  '日常杂费',
  '其他支出',
] as const;
export const QUICK_PLATFORMS = ['1688', '拼多多', '淘宝', '工厂直采'] as const;

export function LedgerEntryCard({
  amountRef,
  stores,
  requireStore = false,
  businessDate,
  entryStoreId,
  direction,
  category,
  amountCny,
  orderRef,
  vendorPlatform,
  purchaseRef,
  note,
  submitting,
  onBusinessDateChange,
  onStoreChange,
  onDirectionChange,
  onCategoryChange,
  onAmountChange,
  onOrderRefChange,
  onVendorPlatformChange,
  onPurchaseRefChange,
  onNoteChange,
  onSubmit,
}: {
  amountRef: RefObject<HTMLInputElement | null>;
  stores: Array<{ id: string; name: string }>;
  requireStore?: boolean;
  businessDate: string;
  entryStoreId: string;
  direction: 'outflow' | 'inflow';
  category: string;
  amountCny: string;
  orderRef: string;
  vendorPlatform: string;
  purchaseRef: string;
  note: string;
  submitting: boolean;
  onBusinessDateChange: (v: string) => void;
  onStoreChange: (v: string) => void;
  onDirectionChange: (v: 'outflow' | 'inflow') => void;
  onCategoryChange: (v: string) => void;
  onAmountChange: (v: string) => void;
  onOrderRefChange: (v: string) => void;
  onVendorPlatformChange: (v: string) => void;
  onPurchaseRefChange: (v: string) => void;
  onNoteChange: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
}) {
  const isPurchase = direction === 'outflow' && category === PURCHASE_CATEGORY;
  const currentCategories = direction === 'inflow' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  return (
    <Card className="p-5">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[13px] font-semibold text-foreground">快速记账</span>
          <span className="text-xs text-muted-foreground">
            {direction === 'outflow'
              ? '采购费用归入采购货款，其余归入运营支出'
              : '用于登记备用金拨入、报销到账或退款返还'}
          </span>
        </div>
        <Tabs
          value={direction}
          onChange={(d) => {
            onDirectionChange(d);
            onCategoryChange(d === 'inflow' ? INCOME_CATEGORIES[0] : EXPENSE_CATEGORIES[0]);
          }}
          options={[
            { label: '记一笔支出', value: 'outflow' },
            { label: '记一笔收入/拨入', value: 'inflow' },
          ]}
        />
      </div>

      {/* 1-Click Category Quick Pills */}
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {currentCategories.map((c) => {
          const active = category === c;
          return (
            <button
              key={c}
              type="button"
              onClick={() => {
                onCategoryChange(c);
                setTimeout(() => amountRef.current?.focus(), 10);
              }}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
                active
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'bg-muted text-muted-foreground ring-1 ring-inset ring-border hover:bg-muted/80 hover:text-foreground',
              )}
            >
              {c}
            </button>
          );
        })}
      </div>

      <form onSubmit={onSubmit} className="space-y-3">
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <div className="lg:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">业务日期</label>
            <Input type="date" value={businessDate} onChange={(e) => onBusinessDateChange(e.target.value)} required />
          </div>

          <div className="lg:col-span-3">
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">归属店铺</label>
            <AntSelect
              showSearch
              allowClear={!requireStore}
              placeholder="选择店铺"
              value={entryStoreId || undefined}
              onChange={(v) => onStoreChange(v || '')}
              style={{ width: '100%' }}
              optionFilterProp="label"
              options={stores.map((st) => ({ value: st.id, label: st.name }))}
            />
          </div>

          <div className="lg:col-span-4">
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">金额（人民币 CNY）</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm font-semibold text-muted-foreground">
                ¥
              </span>
              <Input
                ref={amountRef}
                type="number"
                step="0.01"
                min="0.01"
                value={amountCny}
                onChange={(e) => onAmountChange(e.target.value)}
                placeholder="0.00"
                required
                className="pl-7 text-right font-mono-num text-sm font-semibold"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <Button type="submit" className="w-full" disabled={submitting}>
              <Plus className="h-3.5 w-3.5" />
              {submitting ? '保存中…' : '保存并继续 (Enter)'}
            </Button>
          </div>
        </div>

        {isPurchase ? (
          <div className="grid items-end gap-3 rounded-lg border border-border bg-muted/40 p-3 sm:grid-cols-2 lg:grid-cols-12">
            <div className="lg:col-span-3">
              <label className="mb-1.5 block text-xs font-medium text-muted-foreground">Lotmi 订单号（选填）</label>
              <Input value={orderRef} onChange={(e) => onOrderRefChange(e.target.value)} placeholder="如 12345-0001-1" />
            </div>
            <div className="lg:col-span-3">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-muted-foreground">采购平台</label>
                <div className="flex items-center gap-1">
                  {QUICK_PLATFORMS.map((pf) => (
                    <button
                      key={pf}
                      type="button"
                      onClick={() => onVendorPlatformChange(pf)}
                      className={cn(
                        'rounded px-1.5 py-0.5 text-xs transition-colors cursor-pointer',
                        vendorPlatform === pf
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-background text-muted-foreground ring-1 ring-border hover:text-foreground',
                      )}
                    >
                      {pf}
                    </button>
                  ))}
                </div>
              </div>
              <Input
                value={vendorPlatform}
                onChange={(e) => onVendorPlatformChange(e.target.value)}
                placeholder="点上方快捷填入或手填"
              />
            </div>
            <div className="lg:col-span-3">
              <label className="mb-1.5 block text-xs font-medium text-muted-foreground">采购单号（选填）</label>
              <Input value={purchaseRef} onChange={(e) => onPurchaseRefChange(e.target.value)} placeholder="采购平台单号" />
            </div>
            <div className="lg:col-span-3">
              <label className="mb-1.5 block text-xs font-medium text-muted-foreground">备注说明（选填）</label>
              <Input value={note} onChange={(e) => onNoteChange(e.target.value)} placeholder="补充说明" />
            </div>
          </div>
        ) : (
          <div>
            <Input
              value={note}
              onChange={(e) => onNoteChange(e.target.value)}
              placeholder="备注：用途、经办事项或补充说明（选填）"
            />
          </div>
        )}
      </form>
    </Card>
  );
}
