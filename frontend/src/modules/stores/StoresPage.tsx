import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import dayjs, { type Dayjs } from 'dayjs';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useStores } from '@/shared/hooks/useStores';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { EmptyState, NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { FailedDaysModal, RangeSyncModal, StoreEditDrawer } from './components/StoreOverlays';

type StoreItem = components['schemas']['StoreResponse'];
type SyncRunItem = components['schemas']['SyncRunResponse'];

export function StoresPage() {
  const { permissions } = useAuth();
  const isAdmin = permissions.canManageStores;
  const canSync = permissions.canTriggerSync;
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

  const storesQuery = useStores();
  const stores = useMemo(() => storesQuery.data ?? [], [storesQuery.data]);
  const storeNameMap = useMemo(() => new Map(stores.map((s) => [s.id, s.name])), [stores]);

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
      void qc.invalidateQueries({ queryKey: ['auth-status'] });
    },
    onError: (err) => setNotice({ tone: 'err', text: extractErrorMessage(err, '保存店铺失败') }),
  });

  const testMutation = useMutation({
    mutationFn: async (sid: string) => {
      const { data, error } = await apiClient.POST('/api/stores/{store_id}/test-connection', {
        params: { path: { store_id: sid } },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (res) => {
      setNotice({ tone: res.ok ? 'ok' : 'err', text: res.message });
      void qc.invalidateQueries({ queryKey: ['stores'] });
      void qc.invalidateQueries({ queryKey: ['stores-select'] });
      void qc.invalidateQueries({ queryKey: ['auth-status'] });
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
      void qc.invalidateQueries({ queryKey: ['stores-select'] });
      void qc.invalidateQueries({ queryKey: ['auth-status'] });
      void qc.invalidateQueries({ queryKey: ['sync-runs'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) => setNotice({ tone: 'err', text: extractErrorMessage(err, '触发同步失败') }),
  });

  const handleUploadDelivery = async (sid: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const resp = await fetch(`/api/sync/stores/${sid}/delivery-evidence`, {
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

  const runColumns = useMemo<ColumnDef<SyncRunItem>[]>(
    () => [
      {
        header: '店铺',
        cell: ({ row }) => (
          <span className="font-medium text-foreground">
            {storeNameMap.get(row.original.store_id) ?? row.original.store_id.slice(0, 8)}
          </span>
        ),
      },
      {
        header: '状态与进度',
        cell: ({ row }) => {
          const r = row.original;
          const tone =
            r.status === 'succeeded'
              ? 'emerald'
              : r.status === 'failed'
                ? 'rose'
                : r.status === 'running' || r.status === 'queued'
                  ? 'blue'
                  : 'amber';
          return (
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Badge tone={tone}>{r.progress_stage || r.status}</Badge>
                <span className="font-mono-num text-xs font-medium text-foreground">{r.progress_percent ?? 0}%</span>
              </div>
              {r.progress_message ? <div className="text-xs text-muted-foreground">{r.progress_message}</div> : null}
              {r.error_message ? (
                <details className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-800">
                  <summary className="cursor-pointer font-medium select-none">
                    查看失败原因（{r.error_message.split('\n').filter(Boolean).length} 条异常）
                  </summary>
                  <div className="mt-1.5 max-h-40 overflow-y-auto border-t border-red-200 pt-1.5 font-mono-num whitespace-pre-wrap break-all">
                    {r.error_message}
                  </div>
                </details>
              ) : null}
            </div>
          );
        },
      },
      {
        header: '同步范围',
        cell: ({ row }) => (
          <span className="font-mono-num text-xs text-muted-foreground">
            {row.original.date_from && row.original.date_to
              ? `${row.original.date_from} ~ ${row.original.date_to}`
              : row.original.mode}
          </span>
        ),
      },
      {
        header: () => <div className="text-right">订单 / 流水 / 重算</div>,
        id: 'counts',
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-xs text-foreground">
            +{row.original.orders_upserted} / +{row.original.transactions_upserted} / {row.original.orders_recomputed}
          </div>
        ),
      },
      {
        header: () => <div className="text-right">触发时间与操作人</div>,
        id: 'meta',
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-xs text-muted-foreground">
            {row.original.started_at.slice(0, 19).replace('T', ' ')} · {row.original.triggered_by}
          </div>
        ),
      },
    ],
    [storeNameMap],
  );

  return (
    <PageLayout
      title="店铺与同步"
      actions={
        isAdmin ? (
          <Button onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            新增店铺
          </Button>
        ) : null
      }
    >
      {notice ? <NoticeBanner tone={notice.tone === 'ok' ? 'emerald' : 'rose'}>{notice.text}</NoticeBanner> : null}

      {/* Store Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {stores.map((store) => {
          const activeRun = (runsQuery.data ?? []).find(
            (r) => r.store_id === store.id && (r.status === 'queued' || r.status === 'running'),
          );
          return (
            <Card key={store.id} className="p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="text-[15px] font-semibold text-foreground">{store.name}</h2>
                    <Badge tone={store.is_active ? 'emerald' : 'neutral'}>
                      {store.is_active ? '同步启用' : '已停用'}
                    </Badge>
                    {expiryBadge(store.api_key_expiry_status, store.days_until_expiry)}
                    {store.has_perf_credentials ? <Badge tone="blue">已绑广告</Badge> : null}
                  </div>
                  <div className="mt-1.5 font-mono-num text-xs text-muted-foreground">
                    Client-Id: {store.client_id} · 合同币：{store.contract_currency} · 市场：{store.default_market_country}
                  </div>
                </div>
                {isAdmin ? (
                  <Button variant="ghost" size="sm" onClick={() => openEdit(store)}>
                    <Pencil className="h-3.5 w-3.5" />
                    编辑
                  </Button>
                ) : null}
              </div>

              {activeRun ? (
                <div className="mt-3.5 rounded-lg border border-border bg-muted/40 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5 font-medium text-foreground">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      <span>{activeRun.progress_stage || '同步中'}</span>
                    </div>
                    <span className="font-mono-num font-semibold text-foreground">
                      {activeRun.progress_percent ?? 0}%
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-border">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{ width: `${Math.max(4, activeRun.progress_percent ?? 0)}%` }}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{activeRun.progress_message || '正在处理平台数据…'}</span>
                    <span className="font-mono-num">
                      订单 +{activeRun.orders_upserted} · 流水 +{activeRun.transactions_upserted}
                    </span>
                  </div>
                </div>
              ) : null}

              {!activeRun && store.last_sync_error ? (
                <details className="mt-3.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  <summary className="cursor-pointer font-medium select-none">
                    最近同步存在异常（共 {store.last_sync_error.split('\n').filter(Boolean).length} 条，点击展开）
                  </summary>
                  <div className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-all font-mono-num border-t border-red-200 pt-1.5">
                    {store.last_sync_error}
                  </div>
                </details>
              ) : null}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
                <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
                  <span>最近同步：{store.last_sync_status || '从未同步'}</span>
                  <button
                    type="button"
                    onClick={() => setFailedDaysStore(store)}
                    className="font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground cursor-pointer"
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
                      <CalendarRange className="h-3.5 w-3.5" />
                      指定日期补拉
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => syncMutation.mutate({ storeId: store.id, mode: 'quick' })}
                      disabled={syncMutation.isPending || Boolean(activeRun) || !store.is_active}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${activeRun || syncMutation.isPending ? 'animate-spin' : ''}`} />
                      {activeRun ? '同步进行中' : '同步并补全'}
                    </Button>
                  </div>
                ) : null}
              </div>
            </Card>
          );
        })}

        {stores.length === 0 && !storesQuery.isLoading ? (
          <EmptyState
            className="col-span-full"
            title="尚未添加任何 Lotmi 店铺"
            description="点击右上角「新增店铺」配置 Client-Id 与 API Key 后即可开始同步。"
          />
        ) : null}
      </div>

      {/* Sync Runs Table with Store Name Column */}
      <Card className="overflow-hidden">
        <div className="border-b border-border bg-muted/40 px-5 py-3 text-[13px] font-semibold text-foreground">
          最近同步任务记录
        </div>
        <DataTable
          embedded
          columns={runColumns}
          data={runsQuery.data ?? []}
          loading={runsQuery.isLoading}
          emptyText="暂无同步记录"
        />
      </Card>

      <StoreEditDrawer
        open={drawerOpen}
        editingStore={editingStore}
        canSync={canSync}
        name={name}
        clientId={clientId}
        apiKey={apiKey}
        sellerBaseUrl={sellerBaseUrl}
        perfClientId={perfClientId}
        perfSecret={perfSecret}
        contractCurrency={contractCurrency}
        marketCountry={marketCountry}
        isActive={isActive}
        saving={saveStoreMutation.isPending}
        onNameChange={setName}
        onClientIdChange={setClientId}
        onApiKeyChange={setApiKey}
        onSellerBaseUrlChange={setSellerBaseUrl}
        onPerfClientIdChange={setPerfClientId}
        onPerfSecretChange={setPerfSecret}
        onContractCurrencyChange={setContractCurrency}
        onMarketCountryChange={setMarketCountry}
        onIsActiveChange={setIsActive}
        onUploadDelivery={(sid, file) => void handleUploadDelivery(sid, file)}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          saveStoreMutation.mutate();
        }}
        onClose={() => setDrawerOpen(false)}
      />

      <RangeSyncModal
        store={rangeSyncStore}
        syncRange={syncRange}
        syncing={syncMutation.isPending}
        onRangeChange={setSyncRange}
        onConfirm={() => {
          if (!rangeSyncStore) return;
          syncMutation.mutate({
            storeId: rangeSyncStore.id,
            mode: 'range',
            date_from: syncRange[0].format('YYYY-MM-DD'),
            date_to: syncRange[1].format('YYYY-MM-DD'),
          });
          setRangeSyncStore(null);
        }}
        onClose={() => setRangeSyncStore(null)}
      />

      <FailedDaysModal
        store={failedDaysStore}
        days={failedDaysQuery.data ?? []}
        onClose={() => setFailedDaysStore(null)}
      />
    </PageLayout>
  );
}
