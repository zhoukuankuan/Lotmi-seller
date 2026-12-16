import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Select as AntSelect } from 'antd';
import { useEffect, useState, type FormEvent } from 'react';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { NoticeBanner } from '@/shared/ui/PageLayout';
import type { TariffItem } from '../types';

interface Props {
  open: boolean;
  editing: TariffItem | null;
  onClose: () => void;
  onSaved: (msg: string) => void;
}

const TIER_CHOICES = [
  { value: 'ExtraSmall', label: 'ExtraSmall 超轻小件' },
  { value: 'Budget', label: 'Budget 低客单标准件' },
  { value: 'Small', label: 'Small 轻小件' },
  { value: 'Big', label: 'Big 大件' },
  { value: 'PremiumSmall', label: 'PremiumSmall 高客单小件' },
  { value: 'PremiumBig', label: 'PremiumBig 高客单大件' },
  { value: 'Custom', label: 'Custom 自定义渠道' },
];

const TRANSPORT_CHOICES = [
  { value: 'Economy', label: 'Economy 陆运经济' },
  { value: 'Standard', label: 'Standard 陆空标准' },
  { value: 'Express', label: 'Express 陆空特快' },
];

export function TariffFormModal({ open, editing, onClose, onSaved }: Props) {
  const qc = useQueryClient();
  const [providerName, setProviderName] = useState('CEL · V7.24');
  const [transportType, setTransportType] = useState('Standard');
  const [tierKey, setTierKey] = useState('Custom');
  const [tierLabel, setTierLabel] = useState('Custom 自定义渠道');
  const [name, setName] = useState('');
  const [deliveryDays, setDeliveryDays] = useState('10-15天');
  const [baseFeeCny, setBaseFeeCny] = useState('18');
  const [perGramFeeCny, setPerGramFeeCny] = useState('0.035');
  const [minWeightKg, setMinWeightKg] = useState('0.001');
  const [maxWeightKg, setMaxWeightKg] = useState('30');
  const [minGoodsRub, setMinGoodsRub] = useState('1');
  const [maxGoodsRub, setMaxGoodsRub] = useState('250000');
  const [minGoodsCny, setMinGoodsCny] = useState('');
  const [maxGoodsCny, setMaxGoodsCny] = useState('');
  const [maxSideSumCm, setMaxSideSumCm] = useState('150');
  const [maxLongestCm, setMaxLongestCm] = useState('60');
  const [maxVolWeightKg, setMaxVolWeightKg] = useState('');
  const [volDivisor, setVolDivisor] = useState('12000');
  const [volThreshold, setVolThreshold] = useState('');
  const [roundingGrams, setRoundingGrams] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (editing) {
      setProviderName(editing.provider_name);
      setTransportType(editing.transport_type);
      setTierKey(editing.tier_key);
      setTierLabel(editing.tier_label);
      setName(editing.name);
      setDeliveryDays(editing.delivery_days);
      setBaseFeeCny(editing.base_fee_cny);
      setPerGramFeeCny(editing.per_gram_fee_cny);
      setMinWeightKg(editing.min_weight_kg);
      setMaxWeightKg(editing.max_weight_kg);
      setMinGoodsRub(editing.min_goods_value_rub);
      setMaxGoodsRub(editing.max_goods_value_rub);
      setMinGoodsCny(editing.min_goods_value_cny ?? '');
      setMaxGoodsCny(editing.max_goods_value_cny ?? '');
      setMaxSideSumCm(editing.max_side_sum_cm ?? '');
      setMaxLongestCm(editing.max_longest_side_cm ?? '');
      setMaxVolWeightKg(editing.max_volume_weight_kg ?? '');
      setVolDivisor(editing.volume_divisor);
      setVolThreshold(editing.volume_threshold_side_sum_cm ?? '');
      setRoundingGrams(editing.weight_rounding_grams ? String(editing.weight_rounding_grams) : '');
      setIsActive(editing.is_active);
      setNote(editing.note ?? '');
    } else {
      setProviderName('GLS (原 OGL)');
      setTransportType('Standard');
      setTierKey('Custom');
      setTierLabel('Custom 自定义渠道');
      setName('');
      setDeliveryDays('13-17天');
      setBaseFeeCny('15.48');
      setPerGramFeeCny('0.0242');
      setMinWeightKg('0.001');
      setMaxWeightKg('35');
      setMinGoodsRub('1');
      setMaxGoodsRub('500000');
      setMinGoodsCny('0.01');
      setMaxGoodsCny('22525');
      setMaxSideSumCm('150');
      setMaxLongestCm('60');
      setMaxVolWeightKg('');
      setVolDivisor('12000');
      setVolThreshold('');
      setRoundingGrams('');
      setIsActive(true);
      setNote('');
    }
  }, [open, editing]);

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = {
        provider_name: providerName.trim(),
        transport_type: transportType,
        tier_key: tierKey,
        tier_label: tierLabel.trim(),
        name: name.trim(),
        delivery_days: deliveryDays.trim(),
        base_fee_cny: baseFeeCny.trim(),
        per_gram_fee_cny: perGramFeeCny.trim(),
        min_weight_kg: minWeightKg.trim(),
        max_weight_kg: maxWeightKg.trim(),
        min_goods_value_rub: minGoodsRub.trim(),
        max_goods_value_rub: maxGoodsRub.trim(),
        min_goods_value_cny: minGoodsCny.trim() || null,
        max_goods_value_cny: maxGoodsCny.trim() || null,
        max_side_sum_cm: maxSideSumCm.trim() || null,
        max_longest_side_cm: maxLongestCm.trim() || null,
        max_volume_weight_kg: maxVolWeightKg.trim() || null,
        volume_divisor: volDivisor.trim() || '12000',
        volume_threshold_side_sum_cm: volThreshold.trim() || null,
        weight_rounding_grams: roundingGrams.trim() ? Number(roundingGrams.trim()) : null,
        is_default_provider: editing?.is_default_provider ?? false,
        is_active: isActive,
        note: note.trim() || null,
      };
      if (editing) {
        const { error } = await apiClient.PUT('/api/pricing/tariffs/{tariff_id}', {
          params: { path: { tariff_id: editing.id } },
          body: payload,
        });
        if (error) throw error;
      } else {
        const { error } = await apiClient.POST('/api/pricing/tariffs', {
          body: payload,
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pricing-tariffs'] });
      onSaved(editing ? '已更新物流渠道资费' : '已新增物流渠道');
      onClose();
    },
    onError: (err) => {
      setErrorMsg(extractErrorMessage(err, '保存物流渠道失败'));
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !providerName.trim()) {
      setErrorMsg('请填写承运商和渠道名称');
      return;
    }
    setErrorMsg(null);
    mutation.mutate();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `编辑渠道：${editing.name}` : '新增物流渠道'}
      subtitle="配置单票挂号费、克重单价及抛重/三边限重规则，修改后立即参与定价测算。"
      widthClass="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg ? <NoticeBanner tone="rose">{errorMsg}</NoticeBanner> : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">渠道名称</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：陆空标准 小件专线" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">物流商 / 协议版本</label>
            <Input
              value={providerName}
              onChange={(e) => setProviderName(e.target.value)}
              placeholder="如：CEL · V7.24 / GUOO / OGL"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">分层 Key</label>
            <AntSelect
              value={tierKey}
              onChange={(val) => {
                setTierKey(val);
                const found = TIER_CHOICES.find((c) => c.value === val);
                if (found) setTierLabel(found.label);
              }}
              options={TIER_CHOICES}
              className="w-full"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">运输方式</label>
            <AntSelect
              value={transportType}
              onChange={setTransportType}
              options={TRANSPORT_CHOICES}
              className="w-full"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">参考时效</label>
            <Input value={deliveryDays} onChange={(e) => setDeliveryDays(e.target.value)} placeholder="如：10-15天" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">挂号费 (CNY)</label>
              <Input
                type="number"
                step="0.01"
                value={baseFeeCny}
                onChange={(e) => setBaseFeeCny(e.target.value)}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">每克单价 (CNY/g)</label>
              <Input
                type="number"
                step="0.0001"
                value={perGramFeeCny}
                onChange={(e) => setPerGramFeeCny(e.target.value)}
                className="font-mono-num text-right"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">最小实重 (kg)</label>
              <Input
                type="number"
                step="0.001"
                value={minWeightKg}
                onChange={(e) => setMinWeightKg(e.target.value)}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">最大实重 (kg)</label>
              <Input
                type="number"
                step="0.001"
                value={maxWeightKg}
                onChange={(e) => setMaxWeightKg(e.target.value)}
                className="font-mono-num text-right"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">最低货值 (CNY，优先)</label>
              <Input
                type="number"
                step="0.01"
                value={minGoodsCny}
                onChange={(e) => setMinGoodsCny(e.target.value)}
                placeholder="如 0.01"
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">最高货值 (CNY，优先)</label>
              <Input
                type="number"
                step="0.01"
                value={maxGoodsCny}
                onChange={(e) => setMaxGoodsCny(e.target.value)}
                placeholder="如 135"
                className="font-mono-num text-right"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">兜底最低货值 (RUB)</label>
              <Input
                type="number"
                step="1"
                value={minGoodsRub}
                onChange={(e) => setMinGoodsRub(e.target.value)}
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">最高货值 (RUB)</label>
              <Input
                type="number"
                step="1"
                value={maxGoodsRub}
                onChange={(e) => setMaxGoodsRub(e.target.value)}
                className="font-mono-num text-right"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">三边和上限 (cm)</label>
              <Input
                type="number"
                step="1"
                value={maxSideSumCm}
                onChange={(e) => setMaxSideSumCm(e.target.value)}
                placeholder="留空不限"
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">最长边上限 (cm)</label>
              <Input
                type="number"
                step="1"
                value={maxLongestCm}
                onChange={(e) => setMaxLongestCm(e.target.value)}
                placeholder="留空不限"
                className="font-mono-num text-right"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">抛重上限 (kg，填写即计抛)</label>
              <Input
                type="number"
                step="0.1"
                value={maxVolWeightKg}
                onChange={(e) => setMaxVolWeightKg(e.target.value)}
                placeholder="留空仅按实重"
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">抛重系数 (如 12000/6000)</label>
              <Input
                type="number"
                step="100"
                value={volDivisor}
                onChange={(e) => setVolDivisor(e.target.value)}
                className="font-mono-num text-right"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">免抛三边和阈值 (cm)</label>
              <Input
                type="number"
                step="1"
                value={volThreshold}
                onChange={(e) => setVolThreshold(e.target.value)}
                placeholder="可选，如 60"
                className="font-mono-num text-right"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">计费进位步长 (g)</label>
              <Input
                type="number"
                step="10"
                value={roundingGrams}
                onChange={(e) => setRoundingGrams(e.target.value)}
                placeholder="可选，如 100"
                className="font-mono-num text-right"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">启用状态</label>
            <label className="flex h-9 items-center gap-2 rounded-md border border-input bg-background px-3 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 accent-zinc-900"
              />
              <span>启用该渠道参与自动比价</span>
            </label>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">备注</label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="渠道说明" />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? '提交中…' : '保存渠道'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
