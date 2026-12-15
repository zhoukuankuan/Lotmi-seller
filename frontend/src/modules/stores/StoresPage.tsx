import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatePicker } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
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
import { NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';

type StoreItem = components['schemas']['StoreResponse'];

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

  const [failedDaysStore, setFailedDaysStore] = useState<StoreItem | null>(null);
  const [rangeSyncStore, setRangeSyncStore] = useState<StoreItem | null>(null);
  const [syncRange, setSyncRange] = useState<[Dayjs, Dayjs]>([dayjs().subtract(29, 'day'), dayjs()]);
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
      setNotice({
        tone: run.status === 'failed' ? 'err' : 'ok',
        text:
          run.status === 'queued' || run.status === 'running'
            ? `同步任务已启动（范围 ${run.date_from} ~ ${run.date_to}），下方任务列表将每 2.5 秒自动轮询进度。`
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
    <PageLayout
      title="店铺与同步中心"
      subtitle="新店首次点击「同步并补全」自动回溯近 365 天建账 · 日常自动刷新近期、复查历史未签收在途订单并拉取平台签收报告"
      actions={
        isAdmin ? (
          <Button onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            新增店铺
          </Button>
        ) : null
      }
    >
      {notice ? (
        <NoticeBanner tone={notice.tone === 'ok' ? 'emerald' : 'rose'}>{notice.text}</NoticeBanner>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2">
        {(storesQuery.data ?? []).map((store) => {
          const activeRun = (runsQuery.data ?? []).find(
            (r) => r.store_id === store.id && (r.status === 'queued' || r.status === 'running'),
          );
          return (
            <Card key={store.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="text-sm font-semibold text-[#18181B]">{store.name}</h2>
                    <Badge tone={store.is_active ? 'emerald' : 'neutral'}>
                      {store.is_active ? '同步启用' : '已停用'}
                    </Badge>
                    {expiryBadge(store.api_key_expiry_status, store.days_until_expiry)}
                    {store.has_perf_credentials ? <Badge tone="blue">已绑广告</Badge> : null}
                  </div>
                  <div className="mt-1 font-mono-num text-[11px] text-[#57534E]">
                    Client-Id: {store.client_id} · 合同币：{store.contract_currency} · 默认市场：
                    {store.default_market_country}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#8C877E] truncate">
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

              {/* Live Sync Progress Bar */}
              {activeRun ? (
                <div className="mt-3 rounded-[8px] border border-[#E6E5E0] bg-[#FAF9F6] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5 font-medium text-[#18181B]">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#18181B]" />
                      <span>{activeRun.progress_stage || '同步中'}</span>
                    </div>
                    <span className="font-mono-num text-[11px] font-semibold text-[#18181B]">
                      {activeRun.progress_percent ?? 0}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E6E5E0]">
                    <div
                      className="h-full rounded-full bg-[#18181B] transition-all duration-300"
                      style={{ width: `${Math.max(4, activeRun.progress_percent ?? 0)}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#57534E]">
                    <span>{activeRun.progress_message || '正在处理平台数据…'}</span>
                    <span className="font-mono-num">
                      订单 +{activeRun.orders_upserted} · 流水 +{activeRun.transactions_upserted}
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Last Sync Failure Reason Callout (Collapsible) */}
              {!activeRun && store.last_sync_error ? (
                <details className="mt-3 rounded-[8px] border border-rose-200 bg-rose-50/80 px-3 py-2 text-[11px] text-rose-800">
                  <summary className="cursor-pointer font-semibold select-none">
                    最近同步存在异常（共 {store.last_sync_error.split('\n').filter(Boolean).length} 条，点击展开原因）
                  </summary>
                  <div className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-all font-mono-num border-t border-rose-200/70 pt-1.5">
                    {store.last_sync_error}
                  </div>
                </details>
              ) : null}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#EFECE6] pt-3">
                <div className="flex items-center gap-2 text-[11px] text-[#57534E]">
                  <span>最近同步：{store.last_sync_status || '从未同步'}</span>
                  <button
                    type="button"
                    onClick={() => setFailedDaysStore(store)}
                    className="text-[#18181B] underline decoration-[#D6D3CD] underline-offset-2 hover:decoration-[#18181B] cursor-pointer"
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
                        setRangeSyncStore(store);
                        setSyncRange([dayjs().subtract(29, 'day'), dayjs()]);
                      }}
                      disabled={syncMutation.isPending || Boolean(activeRun) || !store.is_active}
                    >
                      <CalendarRange className="h-3 w-3" />
                      指定日期补拉
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => syncMutation.mutate({ storeId: store.id, mode: 'quick' })}
                      disabled={syncMutation.isPending || Boolean(activeRun) || !store.is_active}
                    >
                      <RefreshCw className={`h-3 w-3 ${activeRun || syncMutation.isPending ? 'animate-spin' : ''}`} />
                      {activeRun ? '同步进行中' : '同步并补全'}
                    </Button>
                  </div>
                ) : null}
              </div>
            </Card>
          );
        })}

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
            <div className="px-4 py-6 text-center text-xs text-[#8C877E]">暂无同步记录</div>
          ) : (
            (runsQuery.data ?? []).map((r) => (
              <div key={r.id} className="px-4 py-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      tone={
                        r.status === 'succeeded'
                          ? 'emerald'
                          : r.status === 'failed'
                            ? 'rose'
                            : r.status === 'running' || r.status === 'queued'
                              ? 'blue'
                              : 'amber'
                      }
                    >
                      {r.progress_stage || r.status}
                    </Badge>
                    <span className="font-mono-num text-[11px] font-medium text-[#18181B]">
                      {r.progress_percent ?? 0}%
                    </span>
                    <span className="text-[#57534E]">
                      {r.date_from && r.date_to ? `${r.date_from} ~ ${r.date_to}` : r.mode}
                    </span>
                    <span className="font-mono-num text-[#8C877E]">
                      订单 +{r.orders_upserted} / 流水 +{r.transactions_upserted} / 重算 {r.orders_recomputed}
                    </span>
                  </div>
                  <div className="font-mono-num text-[11px] text-[#8C877E]">
                    {r.started_at.slice(0, 19).replace('T', ' ')} · {r.triggered_by}
                  </div>
                </div>
                {r.progress_message ? (
                  <div className="text-[11px] text-[#57534E]">{r.progress_message}</div>
                ) : null}
                {r.error_message ? (
                  <details className="rounded-[6px] border border-rose-200/80 bg-rose-50/70 px-2.5 py-1.5 text-[11px] text-rose-800">
                    <summary className="cursor-pointer font-medium select-none">
                      查看失败原因（{r.error_message.split('\n').filter(Boolean).length} 条异常）
                    </summary>
                    <div className="mt-1.5 max-h-44 overflow-y-auto border-t border-rose-200/70 pt-1.5 font-mono-num whitespace-pre-wrap break-all">
                      {r.error_message}
                    </div>
                  </details>
                ) : null}
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Create / Edit Store Drawer */}
      <Drawer
        open={drawerOpen}
        title={editingStore ? `编辑店铺 · ${editingStore.name}` : '新增店铺'}
        subtitle={editingStore ? `Client-Id: ${editingStore.client_id}` : undefined}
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

        {editingStore && canSync ? (
          <details className="mt-5 rounded-[8px] border border-[#E6E5E0] bg-[#FAF9F6] p-3 text-xs">
            <summary className="cursor-pointer font-medium text-[#57534E]">
              手工导入签收报告 (CSV)
            </summary>
            <label className="mt-2.5 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[#E6E5E0] bg-white px-2.5 text-xs font-medium text-[#18181B] hover:bg-[#F6F6F3]">
              <Upload className="h-3 w-3" />
              选择签收报告 CSV 文件
              <input
                type="file"
                accept=".csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadDelivery(editingStore.id, f);
                  e.target.value = '';
                }}
              />
            </label>
          </details>
        ) : null}
      </Drawer>

      {/* Range Backfill Modal */}
      <Modal
        open={Boolean(rangeSyncStore)}
        title={`按日期补拉 · ${rangeSyncStore?.name ?? ''}`}
        onClose={() => setRangeSyncStore(null)}
        widthClass="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#18181B]">补拉日期</label>
            <RangePicker
              className="w-full"
              value={syncRange}
              presets={RANGE_SYNC_PRESETS}
              allowClear={false}
              disabledDate={(current) => current && current.isAfter(dayjs().endOf('day'))}
              onChange={(vals) => {
                if (vals && vals[0] && vals[1]) {
                  setSyncRange([vals[0], vals[1]]);
                }
              }}
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button variant="secondary" size="sm" onClick={() => setRangeSyncStore(null)}>
              取消
            </Button>
            <Button
              size="sm"
              disabled={!rangeSyncStore || syncMutation.isPending}
              onClick={() => {
                if (!rangeSyncStore) return;
                syncMutation.mutate({
                  storeId: rangeSyncStore.id,
                  mode: 'range',
                  date_from: syncRange[0].format('YYYY-MM-DD'),
                  date_to: syncRange[1].format('YYYY-MM-DD'),
                });
                setRangeSyncStore(null);
              }}
            >
              <RefreshCw className={`h-3 w-3 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
              开始区间补拉
            </Button>
          </div>
        </div>
      </Modal>

      {/* Failed Sync Days Modal */}
      <Modal
        open={Boolean(failedDaysStore)}
        title={`失败日期 · ${failedDaysStore?.name ?? ''}`}
        onClose={() => setFailedDaysStore(null)}
        widthClass="max-w-lg"
      >
        <div className="space-y-2 text-xs">
          {(failedDaysQuery.data ?? []).length === 0 ? (
            <div className="py-6 text-center text-slate-400">暂无失败日期</div>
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
    </PageLayout>
  );
}
