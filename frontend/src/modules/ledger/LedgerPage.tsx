import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { DatePicker, Popconfirm, Select as AntSelect } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { ChevronUp, Download, Pencil, Plus, RotateCcw, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useStores } from '@/shared/hooks/useStores';
import { useRememberedStore, useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card, StatCard } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { formatMoney } from '@/shared/utils/cn';
import { LedgerEditModal } from './components/LedgerEditModal';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  LedgerEntryCard,
  PURCHASE_CATEGORY,
} from './components/LedgerEntryCard';

type LedgerRow = components['schemas']['LedgerEntryResponse'];
const { RangePicker } = DatePicker;

const DATE_PRESETS: { label: string; value: [Dayjs, Dayjs] }[] = [
  { label: '近 7 天', value: [dayjs().subtract(6, 'day'), dayjs()] },
  { label: '近 30 天', value: [dayjs().subtract(29, 'day'), dayjs()] },
  { label: '本月', value: [dayjs().startOf('month'), dayjs()] },
  {
    label: '上月',
    value: [
      dayjs().subtract(1, 'month').startOf('month'),
      dayjs().subtract(1, 'month').endOf('month'),
    ],
  },
];

const TYPE_META: Record<string, { label: string; tone: 'amber' | 'neutral' | 'emerald' | 'blue' }> = {
  operating_expense: { label: '运营支出(入P&L)', tone: 'amber' },
  purchase_payment: { label: '采购货款(不重扣)', tone: 'neutral' },
  reserve_transfer: { label: '备用金', tone: 'blue' },
  other_income: { label: '其他收入', tone: 'emerald' },
};

export function LedgerPage() {
  const { user, permissions } = useAuth();
  const canWrite = permissions.canMutateLedger;
  const requireStore = user?.scope_all_stores === false;
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();
  const amountRef = useRef<HTMLInputElement>(null);

  const filterStore = get('ledger_store_id');
  const filterDirection = get('direction');
  const filterCategory = get('category');
  const dateFrom = get('date_from');
  const dateTo = get('date_to');
  const q = get('q');
  const page = Number(get('page', '1')) || 1;
  const hasFilters = Boolean(filterStore || filterDirection || filterCategory || dateFrom || dateTo || q);

  const [entryExpanded, setEntryExpanded] = useState(false);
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

  const [editingRow, setEditingRow] = useState<LedgerRow | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editOrderRef, setEditOrderRef] = useState('');
  const [editPlatform, setEditPlatform] = useState('');
  const [editPurchaseRef, setEditPurchaseRef] = useState('');
  const [editNote, setEditNote] = useState('');

  const storesQuery = useStores();
  const stores = useMemo(() => storesQuery.data ?? [], [storesQuery.data]);
  const { storeId: rememberedStoreId } = useRememberedStore(
    storesQuery.data,
    user?.id,
    user?.default_store_id,
  );

  useEffect(() => {
    if (entryStoreId) return;
    const defaultId = rememberedStoreId || stores[0]?.id || '';
    if (defaultId) setEntryStoreId(defaultId);
  }, [entryStoreId, rememberedStoreId, stores]);

  const ledgerQuery = useQuery({
    queryKey: ['ledger', filterStore, filterDirection, filterCategory, dateFrom, dateTo, q, page],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/ledger', {
        params: {
          query: {
            store_id: filterStore || undefined,
            direction: (filterDirection || undefined) as any,
            category: filterCategory || undefined,
            date_from: dateFrom || undefined,
            date_to: dateTo || undefined,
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

  const isPurchase = direction === 'outflow' && category === PURCHASE_CATEGORY;

  const createMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST('/api/ledger', {
        body: {
          store_id: entryStoreId || null,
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
        text: `已登记：${created.business_date} · ${created.category} · ${formatMoney(created.signed_amount_cny)}（已保留日期/店铺/分类，光标已回到金额框可直接继续录入）。`,
      });
      setAmountCny('');
      setOrderRef('');
      setPurchaseRef('');
      setNote('');
      void qc.invalidateQueries({ queryKey: ['ledger'] });
      void qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
      setTimeout(() => amountRef.current?.focus(), 20);
    },
    onError: (err) => setReceipt({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!editingRow) return;
      const { error } = await apiClient.PATCH('/api/ledger/{entry_id}', {
        params: { path: { entry_id: editingRow.id } },
        body: {
          business_date: editDate,
          category: editCategory,
          amount_cny: editAmount.trim(),
          order_ref: editOrderRef.trim() || null,
          vendor_platform: editPlatform.trim() || null,
          purchase_ref: editPurchaseRef.trim() || null,
          note: editNote.trim() || null,
        },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setEditingRow(null);
      setReceipt({ tone: 'emerald', text: '流水更正已保存并写入审计日志。' });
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
    if (dateFrom) sp.set('date_from', dateFrom);
    if (dateTo) sp.set('date_to', dateTo);
    if (q) sp.set('q', q);
    const qs = sp.toString();
    return qs ? `/api/ledger/export.xlsx?${qs}` : '/api/ledger/export.xlsx';
  }, [filterStore, filterDirection, filterCategory, dateFrom, dateTo, q]);

  const columns = useMemo<ColumnDef<LedgerRow>[]>(
    () => [
      {
        header: '业务日期',
        cell: ({ row }) => (
          <div>
            <div className="font-mono-num text-[13px] font-medium text-foreground">{row.original.business_date}</div>
            <div className="text-xs text-muted-foreground">{row.original.created_by}</div>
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
                <span className="font-medium text-foreground">{r.category}</span>
                <Badge tone={meta.tone}>{meta.label}</Badge>
                {r.is_reversed ? <Badge tone="rose">已冲销</Badge> : null}
              </div>
              {extras.length > 0 ? <div className="mt-0.5 text-xs text-muted-foreground">{extras.join(' · ')}</div> : null}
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
            <div className={`text-right font-mono-num font-semibold ${isIn ? 'text-emerald-700' : 'text-foreground'}`}>
              {isIn ? '+' : ''}
              {formatMoney(row.original.signed_amount_cny)}
            </div>
          );
        },
      },
      {
        header: () => <div className="text-right">操作</div>,
        id: 'actions',
        cell: ({ row }) =>
          canWrite && !row.original.is_reversed && !row.original.reversed_entry_id ? (
            <div className="flex items-center justify-end gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const r = row.original;
                  setEditingRow(r);
                  setEditDate(r.business_date);
                  setEditCategory(r.category);
                  setEditAmount(r.amount_cny);
                  setEditOrderRef(r.order_ref || '');
                  setEditPlatform(r.vendor_platform || '');
                  setEditPurchaseRef(r.purchase_ref || '');
                  setEditNote(r.note || '');
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                编辑
              </Button>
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
            </div>
          ) : null,
      },
    ],
    [canWrite, reverseMutation],
  );

  const s = ledgerQuery.data?.summary;
  const rangeVal: [Dayjs, Dayjs] | null = dateFrom && dateTo ? [dayjs(dateFrom), dayjs(dateTo)] : null;

  return (
    <PageLayout
      title="资金账本"
      actions={
        <>
          <a href={exportUrl} download>
            <Button variant="secondary">
              <Download className="h-3.5 w-3.5" />
              导出账本 Excel
            </Button>
          </a>
          {canWrite ? (
            <Button
              variant={entryExpanded ? 'secondary' : 'primary'}
              onClick={() => {
                setEntryExpanded((v) => !v);
                if (!entryExpanded) setTimeout(() => amountRef.current?.focus(), 30);
              }}
            >
              {entryExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {entryExpanded ? '收起记账区' : '快速记账'}
            </Button>
          ) : null}
        </>
      }
    >
      {receipt ? <NoticeBanner tone={receipt.tone}>{receipt.text}</NoticeBanner> : null}

      {/* Layer 1: Balance First */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="资金余额" value={formatMoney(s?.net_balance_cny)} prominent />
        <StatCard label="备用金拨入" value={formatMoney(s?.reserve_inflow_cny)} tone="emerald" />
        <StatCard label="日常支出" value={formatMoney(s?.operating_expense_cny)} tone="amber" />
        <StatCard label="采购货款" value={formatMoney(s?.purchase_payment_cny)} />
      </div>

      {canWrite && entryExpanded ? (
        <LedgerEntryCard
          amountRef={amountRef}
          stores={stores}
          requireStore={requireStore}
          businessDate={businessDate}
          entryStoreId={entryStoreId}
          direction={direction}
          category={category}
          amountCny={amountCny}
          orderRef={orderRef}
          vendorPlatform={vendorPlatform}
          purchaseRef={purchaseRef}
          note={note}
          submitting={createMutation.isPending}
          onBusinessDateChange={setBusinessDate}
          onStoreChange={setEntryStoreId}
          onDirectionChange={setDirection}
          onCategoryChange={setCategory}
          onAmountChange={setAmountCny}
          onOrderRefChange={setOrderRef}
          onVendorPlatformChange={setVendorPlatform}
          onPurchaseRefChange={setPurchaseRef}
          onNoteChange={setNote}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        />
      ) : null}

      {/* Layer 2 & 3: Unified Toolbar + Embedded Table */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-48">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="搜分类 / 备注 / 单号"
                value={q}
                onChange={(e) => set({ q: e.target.value })}
              />
            </div>
            <AntSelect
              showSearch
              placeholder="全部店铺"
              value={filterStore}
              onChange={(v) => set({ ledger_store_id: v || null })}
              style={{ width: 144 }}
              optionFilterProp="label"
              options={[{ value: '', label: '全部店铺' }, ...stores.map((st) => ({ value: st.id, label: st.name }))]}
            />
            <AntSelect
              placeholder="全部方向"
              value={filterDirection}
              onChange={(v) => set({ direction: v || null })}
              style={{ width: 112 }}
              options={[
                { value: '', label: '全部方向' },
                { value: 'outflow', label: '支出' },
                { value: 'inflow', label: '收入/拨入' },
              ]}
            />
            <AntSelect
              showSearch
              placeholder="全部分类"
              value={filterCategory}
              onChange={(v) => set({ category: v || null })}
              style={{ width: 144 }}
              optionFilterProp="label"
              options={[
                { value: '', label: '全部分类' },
                { label: '支出分类', options: EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c })) },
                { label: '收入分类', options: INCOME_CATEGORIES.map((c) => ({ value: c, label: c })) },
              ]}
            />
            <RangePicker
              presets={DATE_PRESETS}
              value={rangeVal}
              style={{ width: 224 }}
              placeholder={['开始日期', '结束日期']}
              onChange={(vals) => {
                if (!vals || !vals[0] || !vals[1]) set({ date_from: null, date_to: null });
                else set({ date_from: vals[0].format('YYYY-MM-DD'), date_to: vals[1].format('YYYY-MM-DD') });
              }}
            />
          </div>

          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                set({ ledger_store_id: null, direction: null, category: null, date_from: null, date_to: null, q: null })
              }
            >
              <X className="h-3.5 w-3.5" />
              重置
            </Button>
          ) : null}
        </div>

        <DataTable
          embedded
          columns={columns}
          data={ledgerQuery.data?.items ?? []}
          loading={ledgerQuery.isLoading}
          emptyText="暂无资金流水记录。"
          page={ledgerQuery.data?.page ?? page}
          pageSize={ledgerQuery.data?.page_size ?? 30}
          total={ledgerQuery.data?.total ?? 0}
          onPageChange={(p) => set({ page: String(p) })}
        />
      </Card>

      <LedgerEditModal
        row={editingRow}
        date={editDate}
        category={editCategory}
        amount={editAmount}
        orderRef={editOrderRef}
        platform={editPlatform}
        purchaseRef={editPurchaseRef}
        note={editNote}
        submitting={updateMutation.isPending}
        onDateChange={setEditDate}
        onCategoryChange={setEditCategory}
        onAmountChange={setEditAmount}
        onOrderRefChange={setEditOrderRef}
        onPlatformChange={setEditPlatform}
        onPurchaseRefChange={setEditPurchaseRef}
        onNoteChange={setEditNote}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          updateMutation.mutate();
        }}
        onClose={() => setEditingRow(null)}
      />
    </PageLayout>
  );
}
