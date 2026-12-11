import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Input, Select } from '@/shared/ui/Fields';
import { Drawer, Modal } from '@/shared/ui/Overlay';

type StoreItem = components['schemas']['StoreResponse'];

export function StoresPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canSync = user?.role === 'admin' || user?.role === 'finance';
  const qc = useQueryClient();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingStore, setEditingStore] = useState<StoreItem | null>(null);
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [sellerBaseUrl, setSellerBaseUrl] = useState('');
  const [perfClientId, setPerfClientId] = useState('');
  const [perfSecret, setPerfSecret] = useState('');
  const [contractCurrency, setContractCurrency] = useState('CNY');
  const [marketCountry, setMarketCountry] = useState('RU');
  const [isActive, setIsActive] = useState(true);

  const [rangeModalStore, setRangeModalStore] = useState<StoreItem | null>(null);
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [failedDaysStore, setFailedDaysStore] = useState<StoreItem | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const storesQuery = useQuery({
    queryKey: ['stores'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 100 } } });
      if (error) throw error;
      return data.items;
    },
  });

  const runsQuery = useQuery({
    queryKey: ['sync-runs'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/sync/runs', { params: { query: { limit: 15 } } });
      if (error) throw error;
      return data;
    },
    refetchInterval: (query) => {
      const items = query.state.data ?? [];
      return items.some((r) => r.status === 'queued' || r.status === 'running') ? 2500 : false;
    },
  });

  const failedDaysQuery = useQuery({
    queryKey: ['failed-days', failedDaysStore?.id],
    enabled: Boolean(failedDaysStore),
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/sync/stores/{store_id}/failed-days', {
        params: { path: { store_id: failedDaysStore!.id } },
      });
      if (error) throw error;
      return data;
    },
  });

  const openCreate = () => {
    setEditingStore(null);
    setName('');
    setClientId('');
    setApiKey('');
    setSellerBaseUrl('');
    setPerfClientId('');
    setPerfSecret('');
    setContractCurrency('CNY');
    setMarketCountry('RU');
    setIsActive(true);
    setDrawerOpen(true);
  };

  const openEdit = (s: StoreItem) => {
    setEditingStore(s);
    setName(s.name);
    setClientId(s.client_id);
    setApiKey('');
    setSellerBaseUrl(s.seller_api_base_url);
    setPerfClientId(s.perf_client_id || '');
    setPerfSecret('');
    setContractCurrency(s.contract_currency);
    setMarketCountry(s.default_market_country);
    setIsActive(s.is_active);
    setDrawerOpen(true);
  };

  const saveStoreMutation = useMutation({
    mutationFn: async () => {
      if (editingStore) {
        const { data, error } = await apiClient.PATCH('/api/stores/{store_id}', {
          params: { path: { store_id: editingStore.id } },
          body: {
            name: name.trim(),
            api_key: apiKey.trim() || null,
            seller_api_base_url: sellerBaseUrl.trim() || null,
            perf_client_id: perfClientId.trim() || null,
            perf_secret: perfSecret.trim() || null,
            default_market_country: marketCountry,
            is_active: isActive,
          },
        });
        if (error) throw error;
        return data;
      }
      const { data, error } = await apiClient.POST('/api/stores', {
        body: {
          name: name.trim(),
          client_id: clientId.trim(),
          api_key: apiKey.trim(),
          seller_api_base_url: sellerBaseUrl.trim() || null,
          perf_client_id: perfClientId.trim() || null,
          perf_secret: perfSecret.trim() || null,
          contract_currency: contractCurrency,
          default_market_country: marketCountry,
          timezone: 'Europe/Moscow',
        },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      setDrawerOpen(false);
      setNotice({ tone: 'ok', text: editingStore ? '店铺配置已更新。' : '店铺已添加，凭据已加密保存。' });
      void qc.invalidateQueries({ queryKey: ['stores'] });
      void qc.invalidateQueries({ queryKey: ['stores-select'] });
    },
    onError: (err) => setNotice({ tone: 'err', text: extractErrorMessage(err, '保存店铺失败') }),
  });

  const testMutation = useMutation({
    mutationFn: async (storeId: string) => {
      const { data, error } = await apiClient.POST('/api/stores/{store_id}/test-connection', {
        params: { path: { store_id: storeId } },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (res) => {
      setNotice({ tone: res.ok ? 'ok' : 'err', text: res.message });
      void qc.invalidateQueries({ queryKey: ['stores'] });
    },
  });

  const syncMutation = useMutation({
    mutationFn: async (payload: { storeId: string; mode: 'quick' | 'range'; date_from?: string; date_to?: string }) => {
      const { data, error } = await apiClient.POST('/api/sync/stores/{store_id}/run', {
        params: { path: { store_id: payload.storeId } },
        body: {
          mode: payload.mode,
          date_from: payload.date_from || null,
          date_to: payload.date_to || null,
        },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (run) => {
      setRangeModalStore(null);
      setNotice({
        tone: run.status === 'failed' ? 'err' : 'ok',
        text:
          run.status === 'queued' || run.status === 'running'
            ? '同步任务已提交至后台异步执行，下方任务列表将自动轮询更新进度。'
            : `同步完成（状态：${run.status}），更新订单 ${run.orders_upserted} 笔、应计流水 ${run.transactions_upserted} 条、重算利润 ${run.orders_recomputed} 笔。`,
      });
      void qc.invalidateQueries({ queryKey: ['stores'] });
      void qc.invalidateQueries({ queryKey: ['sync-runs'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) => setNotice({ tone: 'err', text: extractErrorMessage(err, '触发同步失败') }),
  });

  const handleUploadDelivery = async (storeId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const resp = await fetch(`/api/sync/stores/${storeId}/delivery-evidence`, {
      method: 'POST',
      body: fd,
      credentials: 'include',
    });
    const json = await resp.json();
    if (!resp.ok) {
      setNotice({ tone: 'err', text: extractErrorMessage(json, '导入签收报告失败') });
      return;
    }
    setNotice({ tone: 'ok', text: `签收报告已归档，更新并重算了 ${json.orders_recomputed} 笔订单。` });
    void qc.invalidateQueries({ queryKey: ['sync-runs'] });
    void qc.invalidateQueries({ queryKey: ['orders'] });
  };

  const expiryBadge = (status: string, days: number | null) => {
    if (status === 'expired') {
      return (
        <Badge tone="rose">
          <ShieldAlert className="h-3 w-3" />
          密钥已过期
        </Badge>
      );
    }
    if (status === 'expiring_soon') {
      return (
        <Badge tone="amber">
          <AlertTriangle className="h-3 w-3" />
          密钥 {days} 天后到期
        </Badge>
      );
    }
    if (status === 'ok') {
      return (
        <Badge tone="emerald">
          <CheckCircle2 className="h-3 w-3" />
          密钥有效 ({days}天)
        </Badge>
      );
    }
    return <Badge tone="neutral">到期日未检出</Badge>;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">店铺与同步中心</h1>
          <p className="text-xs text-slate-500">
            维护 Lotmi 店铺 API 凭据与自定义 Endpoint，监控 2026 API Key 有效期预警并执行「同步并补全」。
          </p>
        </div>
        {isAdmin ? (
          <Button onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            新增店铺
          </Button>
        ) : null}
      </div>

      {notice ? (
        <div
          className={`rounded-md border px-3 py-2 text-xs ${
            notice.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2">
        {(storesQuery.data ?? []).map((store) => (
          <Card key={store.id} className="p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="text-sm font-semibold text-slate-900">{store.name}</h2>
                  <Badge tone={store.is_active ? 'emerald' : 'neutral'}>
                    {store.is_active ? '同步启用' : '已停用'}
                  </Badge>
                  {expiryBadge(store.api_key_expiry_status, store.days_until_expiry)}
                  {store.has_perf_credentials ? <Badge tone="blue">已绑广告</Badge> : null}
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  Client-Id: {store.client_id} · 合同币：{store.contract_currency} · 默认市场：{store.default_market_country}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400 truncate">
                  API: {store.seller_api_base_url}
                </div>
              </div>
              {isAdmin ? (
                <Button variant="ghost" size="sm" onClick={() => openEdit(store)}>
                  <Pencil className="h-3.5 w-3.5" />
                  编辑
                </Button>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <span>最近同步：{store.last_sync_status || '从未同步'}</span>
                <button
                  type="button"
                  onClick={() => setFailedDaysStore(store)}
                  className="text-indigo-600 hover:underline cursor-pointer"
                >
                  异常日期
                </button>
              </div>
              {canSync ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => testMutation.mutate(store.id)}
                    disabled={testMutation.isPending}
                  >
                    测试连接
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setRangeModalStore(store);
                      setRangeFrom('');
                      setRangeTo('');
                    }}
                    disabled={!store.is_active}
                  >
                    <CalendarRange className="h-3 w-3" />
                    按日补拉
                  </Button>
                  <label className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <Upload className="h-3 w-3" />
                    签收 CSV
                    <input
                      type="file"
                      accept=".csv"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadDelivery(store.id, f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <Button
                    size="sm"
                    onClick={() => syncMutation.mutate({ storeId: store.id, mode: 'quick' })}
                    disabled={syncMutation.isPending || !store.is_active}
                  >
                    <RefreshCw className={`h-3 w-3 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
                    同步并补全
                  </Button>
                </div>
              ) : null}
            </div>
          </Card>
        ))}

        {(storesQuery.data ?? []).length === 0 && !storesQuery.isLoading ? (
          <Card className="col-span-full p-8 text-center text-xs text-slate-400">
            尚未添加任何 Lotmi 店铺，请点击右上角「新增店铺」。
          </Card>
        ) : null}
      </div>

      {/* Recent Sync Runs */}
      <Card className="overflow-hidden">
        <div className="border-b border-slate-200/80 px-4 py-2.5 text-xs font-semibold text-slate-800">
          最近同步任务记录
        </div>
        <div className="divide-y divide-slate-100">
          {(runsQuery.data ?? []).length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-400">暂无同步记录</div>
          ) : (
            (runsQuery.data ?? []).map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <Badge
                    tone={
                      r.status === 'succeeded' ? 'emerald' : r.status === 'failed' ? 'rose' : 'amber'
                    }
                  >
                    {r.status}
                  </Badge>
                  <span className="font-medium text-slate-700">{r.mode}</span>
                  <span className="text-slate-400">
                    订单 +{r.orders_upserted} / 流水 +{r.transactions_upserted} / 重算 {r.orders_recomputed}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  {r.started_at.slice(0, 19).replace('T', ' ')} · {r.triggered_by}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Create / Edit Store Drawer */}
      <Drawer
        open={drawerOpen}
        title={editingStore ? `编辑店铺 · ${editingStore.name}` : '新增 Lotmi 店铺'}
        subtitle={editingStore ? `Client-Id: ${editingStore.client_id}（不可修改）` : undefined}
        onClose={() => setDrawerOpen(false)}
      >
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveStoreMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">店铺名称</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 欧亚跨境旗舰店" required />
          </div>
          {!editingStore ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Client-Id（创建后不可修改）</label>
              <Input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Lotmi/Ozon 后台数字 ID" required />
            </div>
          ) : null}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              {editingStore ? '轮换 Seller API Key（留空保持不变）' : 'Seller API Key（加密保存）'}
            </label>
            <Input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              required={!editingStore}
              placeholder={editingStore ? '输入新密钥以轮换' : '粘贴 API Key'}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {!editingStore ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">合同币种</label>
                <Select className="w-full" value={contractCurrency} onChange={(e) => setContractCurrency(e.target.value)}>
                  <option value="CNY">CNY</option>
                  <option value="RUB">RUB</option>
                  <option value="USD">USD</option>
                </Select>
              </div>
            ) : null}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">默认目的市场</label>
              <Select className="w-full" value={marketCountry} onChange={(e) => setMarketCountry(e.target.value)}>
                <option value="RU">RU（俄罗斯）</option>
                <option value="KZ">KZ（哈萨克斯坦）</option>
                <option value="BY">BY（白俄罗斯）</option>
                <option value="UZ">UZ（乌兹别克斯坦）</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              自定义 Seller API Base URL（留空使用全局默认）
            </label>
            <Input
              value={sellerBaseUrl}
              onChange={(e) => setSellerBaseUrl(e.target.value)}
              placeholder="默认 https://api-seller.ozon.ru"
            />
          </div>

          <div className="border-t border-slate-200 pt-3">
            <div className="mb-2 text-xs font-semibold text-slate-700">广告 Performance API 凭据（可选，供 Phase 3 使用）</div>
            <div className="space-y-2.5">
              <Input
                value={perfClientId}
                onChange={(e) => setPerfClientId(e.target.value)}
                placeholder="Performance Client ID"
              />
              <Input
                type="password"
                value={perfSecret}
                onChange={(e) => setPerfSecret(e.target.value)}
                placeholder={editingStore ? '新 Performance Client Secret（留空不变）' : 'Performance Client Secret'}
              />
            </div>
          </div>

          {editingStore ? (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              启用该店铺同步（停用不会删除历史数据）
            </label>
          ) : null}

          <Button type="submit" className="w-full" disabled={saveStoreMutation.isPending}>
            {editingStore ? '保存修改' : '保存店铺'}
          </Button>
        </form>
      </Drawer>

      {/* Range Sync Modal */}
      <Modal
        open={Boolean(rangeModalStore)}
        title={`按日期范围补拉 · ${rangeModalStore?.name ?? ''}`}
        onClose={() => setRangeModalStore(null)}
        widthClass="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!rangeModalStore) return;
            syncMutation.mutate({
              storeId: rangeModalStore.id,
              mode: 'range',
              date_from: rangeFrom,
              date_to: rangeTo,
            });
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">开始日期</label>
              <Input type="date" value={rangeFrom} onChange={(e) => setRangeFrom(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">结束日期</label>
              <Input type="date" value={rangeTo} onChange={(e) => setRangeTo(e.target.value)} required />
            </div>
          </div>
          <Button type="submit" className="w-full" disabled={syncMutation.isPending}>
            开始补拉指定日期
          </Button>
        </form>
      </Modal>

      {/* Failed Sync Days Modal */}
      <Modal
        open={Boolean(failedDaysStore)}
        title={`同步失败日期清单 · ${failedDaysStore?.name ?? ''}`}
        onClose={() => setFailedDaysStore(null)}
        widthClass="max-w-lg"
      >
        <div className="space-y-2 text-xs">
          {(failedDaysQuery.data ?? []).length === 0 ? (
            <div className="py-6 text-center text-slate-400">该店铺目前没有未恢复的失败同步日期。</div>
          ) : (
            (failedDaysQuery.data ?? []).map((d, i) => (
              <div key={`${d.domain}-${d.business_date}-${i}`} className="rounded-md border border-rose-100 bg-rose-50/60 p-2.5">
                <div className="flex items-center justify-between font-medium text-rose-800">
                  <span>
                    {d.business_date} · {d.domain}
                  </span>
                  <Badge tone="rose">failed</Badge>
                </div>
                {d.error_message ? <div className="mt-1 text-[11px] text-rose-700">{d.error_message}</div> : null}
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
