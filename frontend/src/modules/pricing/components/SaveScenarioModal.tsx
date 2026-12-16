import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { NoticeBanner } from '@/shared/ui/PageLayout';
import { formatCurrency, formatMoney } from '@/shared/utils/cn';
import type { PricingCalcRequest, PricingCalcResult } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  defaultName: string;
  storeId?: string;
  sku?: string;
  calcPayload: PricingCalcRequest | null;
  calcResult?: PricingCalcResult;
  onSaved: (name: string) => void;
}

export function SaveScenarioModal({
  open,
  onClose,
  defaultName,
  storeId,
  sku,
  calcPayload,
  calcResult,
  onSaved,
}: Props) {
  const qc = useQueryClient();
  const [name, setName] = useState(defaultName);
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(defaultName || '未命名测算方案');
      setNote('');
      setErrorMsg(null);
    }
  }, [open, defaultName]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!calcPayload) throw new Error('测算参数不完整');
      const { data, error } = await apiClient.POST('/api/pricing/scenarios', {
        body: {
          store_id: storeId || null,
          sku: sku?.trim() || null,
          product_name: name.trim(),
          note: note.trim() || null,
          calculation: calcPayload,
        },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['pricing-scenarios'] });
      onSaved(data.product_name);
      onClose();
    },
    onError: (err) => {
      setErrorMsg(extractErrorMessage(err, '保存方案失败'));
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('请填写方案名称或商品标题');
      return;
    }
    setErrorMsg(null);
    mutation.mutate();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="保存定价测算方案"
      subtitle="将当前售价、成本、物流渠道与费率快照存入测算台帐，方便后续随时一键调出对比。"
      widthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg ? <NoticeBanner tone="rose">{errorMsg}</NoticeBanner> : null}

        {calcResult ? (
          <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
            <div>
              <div className="text-muted-foreground">测算售价</div>
              <div className="mt-0.5 font-mono-num font-semibold text-foreground">
                {formatCurrency(calcResult.selling_price_rub, 'RUB')}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">预计净利</div>
              <div className="mt-0.5 font-mono-num font-semibold text-foreground">
                {formatMoney(calcResult.net_profit_cny)}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">净利率</div>
              <div className="mt-0.5 font-mono-num font-semibold text-foreground">
                {calcResult.net_margin_pct}%
              </div>
            </div>
          </div>
        ) : null}

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted-foreground">方案 / 商品名称</label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如：无线蓝牙耳机 · 夏季大促 9折预演"
            autoFocus
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted-foreground">备注（可选）</label>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="记录供应商报价、活动周期或调价原因"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={mutation.isPending || !calcPayload}>
            {mutation.isPending ? '保存中…' : '确认保存'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
