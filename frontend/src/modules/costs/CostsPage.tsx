import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Select as AntSelect } from 'antd';
import { ArrowLeft, CheckCircle2, Download, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useStoreSelection } from '@/shared/hooks/useStores';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { Drawer } from '@/shared/ui/Overlay';
import { FilterBar, PageLayout } from '@/shared/ui/PageLayout';
import { Tabs } from '@/shared/ui/Tabs';
import { formatMoney } from '@/shared/utils/cn';

type SkuRow = components['schemas']['SkuCatalogItemResponse'];

export function CostsPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { get, set: updateParam } = useUrlFilters();
  const { storeId, setStoreId, storeOptions } = useStoreSelection();

  const q = get('q');
  const missingOnly = get('missing_only') === 'true';
  const page = Number(get('page', '1')) || 1;
  const deepLinkSku = get('sku');

  const [activeSku, setActiveSku] = useState<{ storeId: string; sku: string; productName?: string | null } | null>(
    null,
  );
  const [unitCost, setUnitCost] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [note, setNote] = useState('');
  const [receipt, setReceipt] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const catalogQuery = useQuery({
    queryKey: ['costs-catalog', storeId, q, missingOnly, page],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/costs/catalog', {
        params: {
          query: {
            store_id: storeId || undefined,
            q: q || undefined,
            missing_only: missingOnly,
            page,
            page_size: 30,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    if (deepLinkSku && storeId && !activeSku) {
      setActiveSku({ storeId, sku: deepLinkSku });
    }
  }, [deepLinkSku, storeId, activeSku]);

  const versionsQuery = useQuery({
    queryKey: ['cost-versions', activeSku?.storeId, activeSku?.sku],
    enabled: Boolean(activeSku),
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/costs/versions', {
        params: { query: { store_id: activeSku!.storeId, sku: activeSku!.sku } },
      });
      if (error) throw error;
      return data;
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!activeSku) throw new Error('未选择 SKU');
      const { data, error } = await apiClient.POST('/api/costs/versions', {
        body: {
          store_id: activeSku.storeId,
          sku: activeSku.sku,
          unit_cost_cny: unitCost.trim(),
          effective_from: effectiveFrom || null,
          note: note.trim() || null,
        },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      setFormError(null);
      setReceipt(
        `已保存 SKU ${data.version.sku} 成本 ¥${data.version.unit_cost_cny}（生效日 ${data.version.effective_from}），服务端已自动重算 ${data.recalculated_orders} 笔关联订单。`,
      );
      setUnitCost('');
      setNote('');
      void qc.invalidateQueries({ queryKey: ['costs-catalog'] });
      void qc.invalidateQueries({ queryKey: ['cost-versions'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) => {
      setFormError(extractErrorMessage(err, '保存成本失败'));
    },
  });

  const toggleVersionMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const { data, error } = await apiClient.PATCH('/api/costs/versions/{version_id}', {
        params: { path: { version_id: id } },
        body: { is_active: !isActive },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      setReceipt(
        `已${data.version.is_active ? '启用' : '停用'}该成本版本，服务端已自动重算 ${data.recalculated_orders} 笔关联订单。`,
      );
      void qc.invalidateQueries({ queryKey: ['costs-catalog'] });
      void qc.invalidateQueries({ queryKey: ['cost-versions'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
  });

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    saveMutation.mutate();
  };

  const openNextMissing = () => {
    const list = catalogQuery.data?.items ?? [];
    const next = list.find(
      (i) => i.has_missing_cost && !(i.store_id === activeSku?.storeId && i.sku === activeSku?.sku),
    );
    if (next) {
      setReceipt(null);
      setFormError(null);
      setUnitCost('');
      setEffectiveFrom('');
      setActiveSku({ storeId: next.store_id, sku: next.sku, productName: next.product_name });
    }
  };

  const columns = useMemo<ColumnDef<SkuRow>[]>(
    () => [
      {
        header: 'SKU / 商品',
        cell: ({ row }) => (
          <div>
            <div className="font-mono-num text-[13px] font-semibold text-foreground">{row.original.sku}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {row.original.product_name || row.original.offer_id || '—'}
            </div>
          </div>
        ),
      },
      { header: '店铺', accessorKey: 'store_name' },
      {
        header: '状态',
        cell: ({ row }) =>
          row.original.has_missing_cost ? (
            <Badge tone="amber">待完善成本</Badge>
          ) : (
            <Badge tone="emerald">已覆盖</Badge>
          ),
      },
      {
        header: () => <div className="text-right">最新单价 (CNY)</div>,
        id: 'latest_unit_cost_cny',
        cell: ({ row }) => (
          <div className="text-right font-mono-num font-medium text-foreground">
            {formatMoney(row.original.latest_unit_cost_cny)}
          </div>
        ),
      },
      {
        header: '最新生效日 / 最早发货日',
        cell: ({ row }) => (
          <div className="font-mono-num text-xs text-muted-foreground">
            {row.original.latest_effective_from || '—'} / {row.original.earliest_ship_date || '—'}
          </div>
        ),
      },
      {
        header: () => <div className="text-right">关联订单数</div>,
        id: 'order_count',
        cell: ({ row }) => (
          <div className="text-right font-mono-num text-muted-foreground">{row.original.order_count}</div>
        ),
      },
      {
        header: () => <div className="text-right">操作</div>,
        id: 'actions',
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setReceipt(null);
                setFormError(null);
                setUnitCost('');
                setEffectiveFrom('');
                setActiveSku({
                  storeId: row.original.store_id,
                  sku: row.original.sku,
                  productName: row.original.product_name,
                });
              }}
            >
              {canWrite ? '维护版本' : '查看版本'}
            </Button>
          </div>
        ),
      },
    ],
    [canWrite],
  );

  return (
    <PageLayout
      title="SKU 采购成本"
      actions={
        <a
          href={storeId ? `/api/costs/export.xlsx?store_id=${encodeURIComponent(storeId)}` : '/api/costs/export.xlsx'}
          download
        >
          <Button variant="secondary">
            <Download className="h-3.5 w-3.5" />
            导出成本 Excel
          </Button>
        </a>
      }
    >
      <FilterBar>
        <Tabs
          value={missingOnly ? 'missing' : 'all'}
          onChange={(v) => updateParam({ missing_only: v === 'missing' ? 'true' : null })}
          options={[
            { label: '全部 SKU', value: 'all' },
            { label: '仅看缺成本', value: 'missing' },
          ]}
        />

        <div className="h-5 w-px bg-border hidden sm:block" />

        <div className="relative w-60">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="搜索 SKU / Offer ID / 商品名"
            value={q}
            onChange={(e) => updateParam({ q: e.target.value })}
          />
        </div>

        <AntSelect
          showSearch
          placeholder="全部店铺"
          value={storeId}
          onChange={(v) => setStoreId(v || '')}
          style={{ minWidth: 168 }}
          optionFilterProp="label"
          options={storeOptions}
        />
      </FilterBar>

      <DataTable
        columns={columns}
        data={catalogQuery.data?.items ?? []}
        loading={catalogQuery.isLoading}
        emptyText="暂无货品成本记录"
        page={catalogQuery.data?.page ?? page}
        pageSize={catalogQuery.data?.page_size ?? 30}
        total={catalogQuery.data?.total ?? 0}
        onPageChange={(p) => updateParam({ page: String(p) })}
      />

      <Drawer
        open={Boolean(activeSku)}
        title={`成本版本 · ${activeSku?.sku ?? ''}`}
        subtitle={activeSku?.productName || undefined}
        onClose={() => {
          setActiveSku(null);
          if (deepLinkSku) updateParam({ sku: null });
        }}
      >
        <div className="space-y-5">
          {receipt ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <div className="space-y-2.5">
                  <div>{receipt}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={openNextMissing}>
                      填写下一条待完善 SKU
                    </Button>
                    {deepLinkSku ? (
                      <Button variant="secondary" size="sm" onClick={() => navigate(-1)}>
                        <ArrowLeft className="h-3.5 w-3.5" />
                        返回来源订单
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {canWrite ? (
            <form onSubmit={handleSave} className="space-y-3.5 rounded-lg border border-border bg-muted/40 p-4">
              <div className="text-[13px] font-semibold text-foreground">新增采购成本版本</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">单件采购成本 (CNY)</label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0.01"
                    placeholder="例如 28.50"
                    value={unitCost}
                    onChange={(e) => setUnitCost(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">生效日期</label>
                  <Input type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
                  <div className="mt-1 text-xs text-muted-foreground">首次录入留空将自动覆盖最早发货日</div>
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">备注（可选）</label>
                <Input placeholder="如：12月工厂调价" value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
              {formError ? <div className="text-xs text-red-600">{formError}</div> : null}
              <Button type="submit" disabled={saveMutation.isPending}>
                <Plus className="h-3.5 w-3.5" />
                {saveMutation.isPending ? '保存并重算中…' : '保存成本并重算关联订单'}
              </Button>
            </form>
          ) : null}

          <div>
            <h3 className="mb-2.5 text-[13px] font-semibold text-foreground">历史版本记录</h3>
            <div className="divide-y divide-border/70 rounded-lg border border-border bg-card">
              {(versionsQuery.data ?? []).length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-muted-foreground">暂无已录入版本</div>
              ) : (
                (versionsQuery.data ?? []).map((v) => (
                  <div key={v.id} className="flex items-center justify-between px-4 py-3 text-[13px]">
                    <div>
                      <div className="font-mono-num font-semibold text-foreground">¥{v.unit_cost_cny}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        生效日：{v.effective_from} {v.note ? `· ${v.note}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={v.is_active ? 'emerald' : 'neutral'}>{v.is_active ? '生效中' : '已停用'}</Badge>
                      {canWrite ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={toggleVersionMutation.isPending}
                          onClick={() => toggleVersionMutation.mutate({ id: v.id, isActive: v.is_active })}
                        >
                          {v.is_active ? '停用' : '启用'}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </Drawer>
    </PageLayout>
  );
}
