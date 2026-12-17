import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { NoticeBanner } from '@/shared/ui/PageLayout';

type StoreProductItem = components['schemas']['StoreProductItem'];

interface Props {
  open: boolean;
  product: StoreProductItem | null;
  onClose: () => void;
  onSaved: (msg: string) => void;
}

export function VatOverrideModal({ open, product, onClose, onSaved }: Props) {
  const qc = useQueryClient();
  const [vatInput, setVatInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !product) return;
    setVatInput(product.import_vat_pct_override ?? '');
    setErrorMsg(null);
  }, [open, product]);

  const mutation = useMutation({
    mutationFn: async (overrideVal: string | null) => {
      if (!product) throw new Error('未选择商品');
      const { error } = await apiClient.PATCH('/api/products/{store_product_id}/vat', {
        params: { path: { store_product_id: product.id } },
        body: { import_vat_pct_override: overrideVal },
      });
      if (error) throw error;
    },
    onSuccess: (_data, overrideVal) => {
      qc.invalidateQueries({ queryKey: ['store-products'] });
      onSaved(
        overrideVal !== null
          ? `已将 ${product?.offer_id} 进口 VAT 设为 ${overrideVal}%`
          : `已恢复 ${product?.offer_id} 使用店铺默认税率`,
      );
      onClose();
    },
    onError: (err) => setErrorMsg(extractErrorMessage(err, '保存单品税率失败')),
  });

  if (!product) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = vatInput.trim();
    if (trimmed === '') {
      mutation.mutate(null);
      return;
    }
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0 || num > 50) {
      setErrorMsg('请输入 0 ~ 50 之间的有效税率百分比，或留空恢复默认');
      return;
    }
    setErrorMsg(null);
    mutation.mutate(trimmed);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`设置单品进口 VAT：${product.offer_id}`}
      subtitle={product.name}
      widthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg ? <NoticeBanner tone="rose">{errorMsg}</NoticeBanner> : null}

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
            单品自定义 VAT 税率（%，0 表示免税，留空则跟随全局开关）
          </label>
          <Input
            type="number"
            step="0.1"
            min="0"
            max="50"
            value={vatInput}
            onChange={(e) => setVatInput(e.target.value)}
            placeholder="留空跟随默认（如 0 或 22）"
            className="font-mono-num text-right"
            autoFocus
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {['0', '10', '22'].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setVatInput(preset)}
              className="rounded border border-border bg-muted/50 px-2.5 py-1 text-xs font-mono-num text-foreground hover:bg-muted cursor-pointer"
            >
              {preset}%
            </button>
          ))}
          <button
            type="button"
            onClick={() => setVatInput('')}
            className="rounded border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
          >
            恢复默认
          </button>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? '保存中…' : '保存税率'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
