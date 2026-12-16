import { Select as AntSelect } from 'antd';
import type { FormEvent } from 'react';
import type { components } from '@/shared/api/schema';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, PURCHASE_CATEGORY } from './LedgerEntryCard';

type LedgerRow = components['schemas']['LedgerEntryResponse'];

export function LedgerEditModal({
  row,
  date,
  category,
  amount,
  orderRef,
  platform,
  purchaseRef,
  note,
  submitting,
  onDateChange,
  onCategoryChange,
  onAmountChange,
  onOrderRefChange,
  onPlatformChange,
  onPurchaseRefChange,
  onNoteChange,
  onSubmit,
  onClose,
}: {
  row: LedgerRow | null;
  date: string;
  category: string;
  amount: string;
  orderRef: string;
  platform: string;
  purchaseRef: string;
  note: string;
  submitting: boolean;
  onDateChange: (v: string) => void;
  onCategoryChange: (v: string) => void;
  onAmountChange: (v: string) => void;
  onOrderRefChange: (v: string) => void;
  onPlatformChange: (v: string) => void;
  onPurchaseRefChange: (v: string) => void;
  onNoteChange: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={Boolean(row)}
      title="修改记录"
      subtitle={row ? `原记录：${row.business_date} · ${row.category} · ¥${row.amount_cny}` : undefined}
      onClose={onClose}
      widthClass="max-w-md"
    >
      <form onSubmit={onSubmit} className="space-y-3.5">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">业务日期</label>
            <Input type="date" value={date} onChange={(e) => onDateChange(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">金额 (CNY)</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm font-semibold text-muted-foreground">
                ¥
              </span>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => onAmountChange(e.target.value)}
                required
                className="pl-7 text-right font-mono-num font-semibold"
              />
            </div>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">收支分类</label>
          <AntSelect
            value={category}
            onChange={(v) => onCategoryChange(v)}
            style={{ width: '100%' }}
            options={(row?.direction === 'inflow' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map((c) => ({
              value: c,
              label: c,
            }))}
          />
        </div>
        {category === PURCHASE_CATEGORY ? (
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">订单号</label>
              <Input value={orderRef} onChange={(e) => onOrderRefChange(e.target.value)} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">采购平台</label>
              <Input value={platform} onChange={(e) => onPlatformChange(e.target.value)} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">采购单号</label>
              <Input value={purchaseRef} onChange={(e) => onPurchaseRefChange(e.target.value)} />
            </div>
          </div>
        ) : null}
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">备注</label>
          <Input placeholder="选填" value={note} onChange={(e) => onNoteChange(e.target.value)} />
        </div>
        <Button type="submit" className="w-full" disabled={submitting}>
          {submitting ? '保存中…' : '保存更正'}
        </Button>
      </form>
    </Modal>
  );
}
