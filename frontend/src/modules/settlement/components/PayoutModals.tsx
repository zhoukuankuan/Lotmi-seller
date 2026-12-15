import type { FormEvent } from 'react';
import { Button } from '@/shared/ui/Button';
import { Input, Select } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { formatCurrency } from '@/shared/utils/cn';

export function CreatePayoutModal({
  open,
  stores,
  storeId,
  date,
  currency,
  amountOriginal,
  amountCny,
  settlementMonth,
  submitting,
  onStoreChange,
  onDateChange,
  onCurrencyChange,
  onAmountOriginalChange,
  onAmountCnyChange,
  onSettlementMonthChange,
  onSubmit,
  onClose,
}: {
  open: boolean;
  stores: Array<{ id: string; name: string }>;
  storeId: string;
  date: string;
  currency: string;
  amountOriginal: string;
  amountCny: string;
  settlementMonth: string;
  submitting: boolean;
  onStoreChange: (v: string) => void;
  onDateChange: (v: string) => void;
  onCurrencyChange: (v: string) => void;
  onAmountOriginalChange: (v: string) => void;
  onAmountCnyChange: (v: string) => void;
  onSettlementMonthChange: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} title="登记实际平台回款" onClose={onClose} widthClass="max-w-md">
      <form onSubmit={onSubmit} className="space-y-3.5">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">所属店铺</label>
          <Select className="w-full" value={storeId} onChange={(e) => onStoreChange(e.target.value)} required>
            <option value="">请选择店铺</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">实际划款日</label>
            <Input type="date" value={date} onChange={(e) => onDateChange(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">原币种</label>
            <Select className="w-full" value={currency} onChange={(e) => onCurrencyChange(e.target.value)}>
              <option value="RUB">RUB</option>
              <option value="CNY">CNY</option>
              <option value="USD">USD</option>
            </Select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">划款原币金额</label>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              value={amountOriginal}
              onChange={(e) => onAmountOriginalChange(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">实际到账 CNY（可稍后填）</label>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              value={amountCny}
              onChange={(e) => onAmountCnyChange(e.target.value)}
            />
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">归属账期月（用于计算加权实付汇率）</label>
          <Input
            type="month"
            value={settlementMonth || date.slice(0, 7)}
            onChange={(e) => onSettlementMonthChange(e.target.value)}
          />
        </div>
        <Button type="submit" className="w-full" disabled={submitting}>
          保存回款记录
        </Button>
      </form>
    </Modal>
  );
}

export function ConfirmCnyModal({
  target,
  cnyVal,
  settlementMonth,
  submitting,
  onCnyChange,
  onSettlementMonthChange,
  onSubmit,
  onClose,
}: {
  target: { id: string; amountOriginal: string; currency: string; settlementMonth: string } | null;
  cnyVal: string;
  settlementMonth: string;
  submitting: boolean;
  onCnyChange: (v: string) => void;
  onSettlementMonthChange: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={Boolean(target)}
      title="确认实际到账人民币 (CNY)"
      subtitle={
        target ? `划款原币：${formatCurrency(target.amountOriginal, target.currency)} (${target.currency})` : undefined
      }
      onClose={onClose}
      widthClass="max-w-sm"
    >
      <form onSubmit={onSubmit} className="space-y-3.5">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">实际到账人民币 (CNY)</label>
          <Input
            type="number"
            step="0.01"
            min="0.01"
            value={cnyVal}
            onChange={(e) => onCnyChange(e.target.value)}
            autoFocus
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">归属账期月（跨月尾款可改归属上月）</label>
          <Input
            type="month"
            value={settlementMonth}
            onChange={(e) => onSettlementMonthChange(e.target.value)}
            required
          />
        </div>
        <Button type="submit" className="w-full" disabled={submitting}>
          确认保存
        </Button>
      </form>
    </Modal>
  );
}
