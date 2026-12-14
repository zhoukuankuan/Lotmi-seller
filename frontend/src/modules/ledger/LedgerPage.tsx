import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Popconfirm, Segmented, Select as AntSelect } from 'antd';
import dayjs from 'dayjs';
import { Download, Plus, RotateCcw, Search } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useRememberedStore, useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { FilterBar, NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { formatMoney } from '@/shared/utils/cn';

type LedgerRow = components['schemas']['LedgerEntryResponse'];

const PURCHASE_CATEGORY = '采购费用';
const INCOME_CATEGORIES = ['备用金拨入', '报销到账', '退款返还', '其他收入'] as const;
const EXPENSE_CATEGORIES = [
  PURCHASE_CATEGORY,
  '物流运费',
  '广告充值',
  '包装耗材',
  '售后退款',
  '样品与选品',
  '运营服务费',
  '日常杂费',
  '其他支出',
] as const;

const TYPE_META: Record<string, { label: string; tone: 'amber' | 'neutral' | 'emerald' | 'blue' }> = {
  operating_expense: { label: '运营支出(入P&L)', tone: 'amber' },
  purchase_payment: { label: '采购货款(不重扣)', tone: 'neutral' },
  reserve_transfer: { label: '备用金', tone: 'blue' },
  other_income: { label: '其他收入', tone: 'emerald' },
};

export function LedgerPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();

  const filterStore = get('store_id');
  const filterDirection = get('direction');
  const filterCategory = get('category');
  const q = get('q');
  const page = Number(get('page', '1')) || 1;

  // Continuous entry state (retains store/date/category across submissions)
  const [entryStoreId, setEntryStoreId] = useState('');
  const [businessDate, setBusinessDate] = useState(dayjs().format('YYYY-MM-DD'));
  const [direction, setDirection] = useState<'outflow' | 'inflow'>('outflow');
  const [category, setCategory] = useState<string>(PURCHASE_CATEGORY);
  const [amountCny, setAmountCny] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [vendorPlatform, setVendorPlatform] = useState('');
  const [purchaseRef, setPurchaseRef] = useState('');
  const [note, setNote] = useState('');
  const [receipt, setReceipt] = useState<{ tone: 'emerald' | 'rose'; text: string } | null>(null);

  const isPurchase = direction === 'outflow' && category === PURCHASE_CATEGORY;
  const currentCategories = direction === 'inflow' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  const storesQuery = useQuery({
    queryKey: ['stores-select'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 200 } } });
      if (error) throw error;
      return data.items;
    },
  });

  const { storeId: rememberedStoreId } = useRememberedStore(storesQuery.data);

  useEffect(() => {
    if (entryStoreId) return;
    const defaultId = rememberedStoreId || storesQuery.data?.[0]?.id || '';
    if (defaultId) setEntryStoreId(defaultId);
  }, [entryStoreId, rememberedStoreId, storesQuery.data]);

  const ledgerQuery = useQuery({
    queryKey: ['ledger', filterStore, filterDirection, filterCategory, q, page],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/ledger', {
        params: {
          query: {
            store_id: filterStore || undefined,
            direction: (filterDirection || undefined) as any,
            category: filterCategory || undefined,
            q: q || undefined,
            page,
            page_size: 30,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST('/api/ledger', {
        body: {
          store_id: direction === 'outflow' ? entryStoreId || null : null,
          business_date: businessDate,
          direction,
          category,
          amount_cny: amountCny.trim(),
          order_ref: isPurchase ? orderRef.trim() || null : null,
          vendor_platform: isPurchase ? vendorPlatform.trim() || null : null,
          purchase_ref: isPurchase ? purchaseRef.trim() || null : null,
          note: note.trim() || null,
        },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (created) => {
      setReceipt({
        tone: 'emerald',
        text: `已登记：${created.business_date} · ${created.category} · ${formatMoney(created.signed_amount_cny)}（已保留日期/店铺/分类，可直接继续录入下一笔）。`,
      });
      setAmountCny('');
      setOrderRef('');
      setPurchaseRef('');
      setNote('');
      void qc.invalidateQueries({ queryKey: ['ledger'] });
      void qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
    },
    onError: (err) => setReceipt({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const reverseMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await apiClient.POST('/api/ledger/{entry_id}/reverse', {
        params: { path: { entry_id: id } },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setReceipt({ tone: 'emerald', text: '已生成审计冲销凭证，原流水保留追溯。' });
      void qc.invalidateQueries({ queryKey: ['ledger'] });
      void qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
    },
    onError: (err) => setReceipt({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const exportUrl = useMemo(() => {
    const sp = new URLSearchParams();
    if (filterStore) sp.set('store_id', filterStore);
    if (filterDirection) sp.set('direction', filterDirection);
    if (filterCategory) sp.set('category', filterCategory);
    if (q) sp.set('q', q);
    const qs = sp.toString();
    return qs ? `/api/ledger/export.xlsx?${qs}` : '/api/ledger/export.xlsx';
  }, [filterStore, filterDirection, filterCategory, q]);

  const columns = useMemo<ColumnDef<LedgerRow>[]>(
    () => [
      {
        header: '业务日期',
        cell: ({ row }) => (
          <div>
            <div className="font-mono-num text-xs font-medium text-[#18181B]">{row.original.business_date}</div>
            <div className="text-[11px] text-[#8C877E]">{row.original.created_by}</div>
          </div>
        ),
      },
      { header: '店铺 / 归属', accessorKey: 'store_name' },
      {
        header: '收支分类与凭证信息',
        cell: ({ row }) => {
          const r = row.original;
          const meta = TYPE_META[r.entry_type] ?? { label: r.entry_type, tone: 'neutral' as const };
          const extras = [
            r.order_ref ? `订单: ${r.order_ref}` : '',
            r.vendor_platform ? `平台: ${r.vendor_platform}` : '',
            r.purchase_ref ? `采购单: ${r.purchase_ref}` : '',
            r.note || '',
          ].filter(Boolean);
          return (
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-[#18181B]">{r.category}</span>
                <Badge tone={meta.tone}>{meta.label}</Badge>
                {r.is_reversed ? <Badge tone="rose">已冲销</Badge> : null}
              </div>
              {extras.length > 0 ? <div className="mt-0.5 text-[11px] text-[#8C877E]">{extras.join(' · ')}</div> : null}
            </div>
          );
        },
      },
      {
        header: () => <div className="text-right">金额 (CNY)</div>,
        id: 'amt',
        cell: ({ row }) => {
          const isIn = row.original.direction === 'inflow';
          return (
            <div className={`text-right font-mono-num font-semibold ${isIn ? 'text-emerald-700' : 'text-[#18181B]'}`}>
              {isIn ? '+' : ''}
              {formatMoney(row.original.signed_amount_cny)}
            </div>
          );
        },
      },
      {
        header: '操作',
        cell: ({ row }) =>
          canWrite && !row.original.is_reversed && !row.original.reversed_entry_id ? (
            <Popconfirm
              title="确认冲销这笔流水？"
              description="冲销不会物理删除原记录，而是生成一笔等额反向审计凭证。"
              onConfirm={() => reverseMutation.mutate(row.original.id)}
            >
              <Button variant="ghost" size="sm">
                <RotateCcw className="h-3.5 w-3.5" />
                冲销
              </Button>
            </Popconfirm>
          ) : null,
      },
    ],
    [canWrite, reverseMutation],
  );

  const s = ledgerQuery.data?.summary;

  return (
    <PageLayout
      title="资金账本（运营收支）"
      subtitle="沿用标准运营收支分类 · 「采购费用」与「备用金拨入」自动排除在综合净利外（不与 SKU 成本重复扣减），其余运营支出自动计入"
      actions={
        <a href={exportUrl} download>
          <Button variant="secondary">
            <Download className="h-3.5 w-3.5" />
            导出账本 Excel
          </Button>
        </a>
      }
    >
      {receipt ? <NoticeBanner tone={receipt.tone}>{receipt.text}</NoticeBanner> : null}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">当前累计资金净余额</div>
          <div className="mt-1 tabular-nums text-2xl font-semibold tracking-tight text-[#18181B]">
            {formatMoney(s?.net_balance_cny)}
          </div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">站外运营支出（计入净利）</div>
          <div className="mt-1 tabular-nums text-2xl font-semibold tracking-tight text-amber-800">
            {formatMoney(s?.operating_expense_cny)}
          </div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">采购费用（不重复扣减）</div>
          <div className="mt-1 tabular-nums text-2xl font-semibold tracking-tight text-[#57534E]">
            {formatMoney(s?.purchase_payment_cny)}
          </div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">备用金拨入</div>
          <div className="mt-1 tabular-nums text-2xl font-semibold tracking-tight text-emerald-700">
            {formatMoney(s?.reserve_inflow_cny)}
          </div>
        </Card>
      </div>

      {/* Continuous Quick-Entry Card */}
      {canWrite ? (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[#18181B]">快速连续记账</span>
              <span className="text-[11px] text-[#8C877E]">
                {direction === 'outflow'
                  ? isPurchase
                    ? '采购费用可填写订单号、采购平台与采购单号'
                    : '运营支出自动计入站外运营费用'
                  : '收入/备用金默认归属公司资金账户'}
              </span>
            </div>
            <Segmented
              size="small"
              value={direction}
              onChange={(v) => {
                const d = v as 'outflow' | 'inflow';
                setDirection(d);
                setCategory(d === 'inflow' ? INCOME_CATEGORIES[0] : EXPENSE_CATEGORIES[0]);
              }}
              options={[
                { label: '记一笔支出', value: 'outflow' },
                { label: '记一笔收入/拨入', value: 'inflow' },
              ]}
            />
          </div>
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-12"
          >
            <div className="lg:col-span-2">
              <Input type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} required />
            </div>
            {direction === 'outflow' ? (
              <div className="lg:col-span-2">
                <AntSelect
                  showSearch
                  allowClear
                  placeholder="归属店铺（可选）"
                  value={entryStoreId || undefined}
                  onChange={(v) => setEntryStoreId(v || '')}
                  style={{ width: '100%' }}
                  optionFilterProp="label"
                  options={(storesQuery.data ?? []).map((st) => ({ value: st.id, label: st.name }))}
                />
              </div>
            ) : null}
            <div className={direction === 'outflow' ? 'lg:col-span-3' : 'lg:col-span-4'}>
              <AntSelect
                value={category}
                onChange={(v) => setCategory(v)}
                style={{ width: '100%' }}
                options={currentCategories.map((c) => ({ value: c, label: c }))}
              />
            </div>
            <div className={direction === 'outflow' ? 'lg:col-span-3' : 'lg:col-span-4'}>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={amountCny}
                onChange={(e) => setAmountCny(e.target.value)}
                placeholder="金额（人民币 CNY）"
                required
              />
            </div>
            <div className="lg:col-span-2">
              <Button type="submit" className="w-full" disabled={createMutation.isPending}>
                <Plus className="h-3.5 w-3.5" />
                保存并继续
              </Button>
            </div>

            {isPurchase ? (
              <>
                <div className="lg:col-span-3">
                  <Input
                    value={orderRef}
                    onChange={(e) => setOrderRef(e.target.value)}
                    placeholder="Lotmi 订单号（选填）"
                  />
                </div>
                <div className="lg:col-span-2">
                  <Input
                    value={vendorPlatform}
                    onChange={(e) => setVendorPlatform(e.target.value)}
                    placeholder="采购平台（如 1688、拼多多）"
                  />
                </div>
                <div className="lg:col-span-3">
                  <Input
                    value={purchaseRef}
                    onChange={(e) => setPurchaseRef(e.target.value)}
                    placeholder="采购单号（选填）"
                  />
                </div>
                <div className="lg:col-span-4">
                  <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="备注说明（选填）" />
                </div>
              </>
            ) : (
              <div className="lg:col-span-12">
                <Input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="用途、经办事项或补充说明（选填）"
                />
              </div>
            )}
          </form>
        </Card>
      ) : null}

      <FilterBar>
        <div className="relative w-52">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#8C877E]" />
          <Input
            className="pl-8"
            placeholder="搜索分类 / 备注 / 订单或采购单号"
            value={q}
            onChange={(e) => set({ q: e.target.value })}
          />
        </div>
        <AntSelect
          showSearch
          allowClear
          placeholder="全部归属店铺"
          value={filterStore || undefined}
          onChange={(v) => set({ store_id: v || null })}
          style={{ width: 150 }}
          optionFilterProp="label"
          options={(storesQuery.data ?? []).map((st) => ({ value: st.id, label: st.name }))}
        />
        <AntSelect
          allowClear
          placeholder="全部方向"
          value={filterDirection || undefined}
          onChange={(v) => set({ direction: v || null })}
          style={{ width: 112 }}
          options={[
            { value: 'outflow', label: '支出' },
            { value: 'inflow', label: '收入/拨入' },
          ]}
        />
        <AntSelect
          showSearch
          allowClear
          placeholder="按收支分类筛选"
          value={filterCategory || undefined}
          onChange={(v) => set({ category: v || null })}
          style={{ width: 160 }}
          optionFilterProp="label"
          options={[
            {
              label: '支出分类',
              options: EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c })),
            },
            {
              label: '收入分类',
              options: INCOME_CATEGORIES.map((c) => ({ value: c, label: c })),
            },
          ]}
        />
      </FilterBar>

      <DataTable
        columns={columns}
        data={ledgerQuery.data?.items ?? []}
        loading={ledgerQuery.isLoading}
        emptyText="暂无资金流水记录。"
        page={ledgerQuery.data?.page ?? page}
        pageSize={ledgerQuery.data?.page_size ?? 30}
        total={ledgerQuery.data?.total ?? 0}
        onPageChange={(p) => set({ page: String(p) })}
      />
    </PageLayout>
  );
}
