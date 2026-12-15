import { DatePicker } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { RefreshCw, Upload } from 'lucide-react';
import type { FormEvent } from 'react';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Input, Select } from '@/shared/ui/Fields';
import { Drawer, Modal } from '@/shared/ui/Overlay';

type StoreItem = components['schemas']['StoreResponse'];
type FailedDayItem = components['schemas']['SyncDayStateResponse'];

const { RangePicker } = DatePicker;

const RANGE_SYNC_PRESETS: { label: string; value: [Dayjs, Dayjs] }[] = [
  { label: '本月', value: [dayjs().startOf('month'), dayjs()] },
  {
    label: '上月',
    value: [
      dayjs().subtract(1, 'month').startOf('month'),
      dayjs().subtract(1, 'month').endOf('month'),
    ],
  },
  { label: '近 30 天', value: [dayjs().subtract(29, 'day'), dayjs()] },
  { label: '近 90 天', value: [dayjs().subtract(89, 'day'), dayjs()] },
  { label: '近 180 天', value: [dayjs().subtract(179, 'day'), dayjs()] },
  { label: '近 365 天', value: [dayjs().subtract(364, 'day'), dayjs()] },
];

export function StoreEditDrawer({
  open,
  editingStore,
  canSync,
  name,
  clientId,
  apiKey,
  sellerBaseUrl,
  perfClientId,
  perfSecret,
  contractCurrency,
  marketCountry,
  isActive,
  saving,
  onNameChange,
  onClientIdChange,
  onApiKeyChange,
  onSellerBaseUrlChange,
  onPerfClientIdChange,
  onPerfSecretChange,
  onContractCurrencyChange,
  onMarketCountryChange,
  onIsActiveChange,
  onUploadDelivery,
  onSubmit,
  onClose,
}: {
  open: boolean;
  editingStore: StoreItem | null;
  canSync: boolean;
  name: string;
  clientId: string;
  apiKey: string;
  sellerBaseUrl: string;
  perfClientId: string;
  perfSecret: string;
  contractCurrency: string;
  marketCountry: string;
  isActive: boolean;
  saving: boolean;
  onNameChange: (v: string) => void;
  onClientIdChange: (v: string) => void;
  onApiKeyChange: (v: string) => void;
  onSellerBaseUrlChange: (v: string) => void;
  onPerfClientIdChange: (v: string) => void;
  onPerfSecretChange: (v: string) => void;
  onContractCurrencyChange: (v: string) => void;
  onMarketCountryChange: (v: string) => void;
  onIsActiveChange: (v: boolean) => void;
  onUploadDelivery: (storeId: string, file: File) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}) {
  return (
    <Drawer
      open={open}
      title={editingStore ? `编辑店铺 · ${editingStore.name}` : '新增店铺'}
      subtitle={editingStore ? `Client-Id: ${editingStore.client_id}` : undefined}
      onClose={onClose}
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">店铺名称</label>
          <Input value={name} onChange={(e) => onNameChange(e.target.value)} placeholder="例如 欧亚跨境旗舰店" required />
        </div>

        {!editingStore ? (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">Client-Id（创建后不可修改）</label>
            <Input
              value={clientId}
              onChange={(e) => onClientIdChange(e.target.value)}
              placeholder="Lotmi/Ozon 后台数字 ID"
              required
            />
          </div>
        ) : null}

        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">
            {editingStore ? '轮换 Seller API Key（留空保持不变）' : 'Seller API Key（加密保存）'}
          </label>
          <Input
            type="password"
            value={apiKey}
            onChange={(e) => onApiKeyChange(e.target.value)}
            required={!editingStore}
            placeholder={editingStore ? '输入新密钥以轮换' : '粘贴 API Key'}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          {!editingStore ? (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">合同币种</label>
              <Select
                className="w-full"
                value={contractCurrency}
                onChange={(e) => onContractCurrencyChange(e.target.value)}
              >
                <option value="CNY">CNY</option>
                <option value="RUB">RUB</option>
                <option value="USD">USD</option>
              </Select>
            </div>
          ) : null}
          <div className={editingStore ? 'col-span-2' : ''}>
            <label className="mb-1.5 block text-xs font-medium text-foreground">默认目的市场</label>
            <Select className="w-full" value={marketCountry} onChange={(e) => onMarketCountryChange(e.target.value)}>
              <option value="RU">RU（俄罗斯）</option>
              <option value="KZ">KZ（哈萨克斯坦）</option>
              <option value="BY">BY（白俄罗斯）</option>
              <option value="UZ">UZ（乌兹别克斯坦）</option>
            </Select>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">
            自定义 Seller API Base URL（留空使用全局默认）
          </label>
          <Input
            value={sellerBaseUrl}
            onChange={(e) => onSellerBaseUrlChange(e.target.value)}
            placeholder="默认 https://api-seller.ozon.ru"
          />
        </div>

        <div className="border-t border-border pt-4">
          <div className="mb-2 text-xs font-semibold text-foreground">广告 Performance API 凭据（可选）</div>
          <div className="space-y-2.5">
            <Input
              value={perfClientId}
              onChange={(e) => onPerfClientIdChange(e.target.value)}
              placeholder="Performance Client ID"
            />
            <Input
              type="password"
              value={perfSecret}
              onChange={(e) => onPerfSecretChange(e.target.value)}
              placeholder={editingStore ? '新 Performance Client Secret（留空不变）' : 'Performance Client Secret'}
            />
          </div>
        </div>

        {editingStore ? (
          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => onIsActiveChange(e.target.checked)}
              className="rounded border-border accent-primary"
            />
            启用该店铺同步（停用不会删除历史数据）
          </label>
        ) : null}

        <Button type="submit" className="w-full" disabled={saving}>
          {editingStore ? '保存修改' : '保存店铺'}
        </Button>
      </form>

      {editingStore && canSync ? (
        <details className="mt-5 rounded-lg border border-border bg-muted/40 p-3.5 text-xs">
          <summary className="cursor-pointer font-medium text-foreground">手工导入签收报告 (CSV)</summary>
          <label className="mt-3 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted">
            <Upload className="h-3.5 w-3.5" />
            选择签收报告 CSV 文件
            <input
              type="file"
              accept=".csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadDelivery(editingStore.id, f);
                e.target.value = '';
              }}
            />
          </label>
        </details>
      ) : null}
    </Drawer>
  );
}

export function RangeSyncModal({
  store,
  syncRange,
  syncing,
  onRangeChange,
  onConfirm,
  onClose,
}: {
  store: StoreItem | null;
  syncRange: [Dayjs, Dayjs];
  syncing: boolean;
  onRangeChange: (v: [Dayjs, Dayjs]) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal open={Boolean(store)} title={`按日期补拉 · ${store?.name ?? ''}`} onClose={onClose} widthClass="max-w-md">
      <div className="space-y-4 text-xs">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground">补拉日期范围</label>
          <RangePicker
            className="w-full"
            value={syncRange}
            presets={RANGE_SYNC_PRESETS}
            allowClear={false}
            disabledDate={(current) => current && current.isAfter(dayjs().endOf('day'))}
            onChange={(vals) => {
              if (vals && vals[0] && vals[1]) onRangeChange([vals[0], vals[1]]);
            }}
          />
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button size="sm" disabled={!store || syncing} onClick={onConfirm}>
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            开始区间补拉
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function FailedDaysModal({
  store,
  days,
  onClose,
}: {
  store: StoreItem | null;
  days: FailedDayItem[];
  onClose: () => void;
}) {
  return (
    <Modal open={Boolean(store)} title={`失败日期 · ${store?.name ?? ''}`} onClose={onClose} widthClass="max-w-lg">
      <div className="space-y-2 text-xs">
        {days.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">暂无失败日期</div>
        ) : (
          days.map((d, i) => (
            <div
              key={`${d.domain}-${d.business_date}-${i}`}
              className="rounded-lg border border-red-200 bg-red-50 p-3"
            >
              <div className="flex items-center justify-between font-medium text-red-800">
                <span className="font-mono-num">
                  {d.business_date} · {d.domain}
                </span>
                <Badge tone="rose">failed</Badge>
              </div>
              {d.error_message ? <div className="mt-1 text-xs text-red-700">{d.error_message}</div> : null}
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}
