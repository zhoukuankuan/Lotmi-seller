import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { DatePicker, Popconfirm, Segmented, Select as AntSelect } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useRememberedStore, useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { cn, formatMoney } from '@/shared/utils/cn';

type LedgerRow = components['schemas']['LedgerEntryResponse'];
const { RangePicker } = DatePicker;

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
const QUICK_PLATFORMS = ['1688', '拼多多', '淘宝', '工厂直采'] as const;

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
  const amountRef = useRef<HTMLInputElement>(null);

  const filterStore = get('ledger_store_id');
  const filterDirection = get('direction');
  const filterCategory = get('category');
  const dateFrom = get('date_from');
  const dateTo = get('date_to');
  const q = get('q');
  const page = Number(get('page', '1')) || 1;
  const hasFilters = Boolean(filterStore || filterDirection || filterCategory || dateFrom || dateTo || q);

  // Continuous entry state (retains store/date/category across submissions)
  const [entryExpanded, setEntryExpanded] = useState(true);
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

  // Edit modal state
  const [editingRow, setEditingRow] = useState<LedgerRow | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editOrderRef, setEditOrderRef] = useState('');
  const [editPlatform, setEditPlatform] = useState('');
  const [editPurchaseRef, setEditPurchaseRef] = useState('');
  const [editNote, setEditNote] = useState('');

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

  const openEdit = (row: LedgerRow) => {
    setEditingRow(row);
    setEditDate(row.business_date);
    setEditCategory(row.category);
    setEditAmount(row.amount_cny);
    setEditOrderRef(row.order_ref || '');
    setEditPlatform(row.vendor_platform || '');
    setEditPurchaseRef(row.purchase_ref || '');
    setEditNote(row.note || '');
  };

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
        header: () => <div className="text-right">操作</div>,
        id: 'actions',
        cell: ({ row }) =>
          canWrite && !row.original.is_reversed && !row.original.reversed_entry_id ? (
            <div className="flex items-center justify-end gap-1">
              <Button variant="ghost" size="sm" onClick={() => openEdit(row.original)}>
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
      title="资金账本（运营收支）"
      subtitle="沿用标准运营收支分类 · 「采购费用」与「备用金拨入」自动排除在综合净利外（不与 SKU 成本重复扣减），其余运营支出自动计入"
      actions={
        <>
          {canWrite ? (
            <Button variant="secondary" onClick={() => setEntryExpanded((v) => !v)}>
              {entryExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {entryExpanded ? '收起记账区' : '展开快速记账'}
            </Button>
          ) : null}
          <a href={exportUrl} download>
            <Button variant="secondary">
              <Download className="h-3.5 w-3.5" />
              导出账本 Excel
            </Button>
          </a>
        </>
      }
    >
      {receipt ? <NoticeBanner tone={receipt.tone}>{receipt.text}</NoticeBanner> : null}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">备用金拨入</div>
          <div className="mt-1 tabular-nums text-2xl font-semibold tracking-tight text-emerald-700">
            {formatMoney(s?.reserve_inflow_cny)}
          </div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">日常支出</div>
          <div className="mt-1 tabular-nums text-2xl font-semibold tracking-tight text-amber-800">
            {formatMoney(s?.operating_expense_cny)}
          </div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">采购货款</div>
          <div className="mt-1 tabular-nums text-2xl font-semibold tracking-tight text-[#57534E]">
            {formatMoney(s?.purchase_payment_cny)}
          </div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">资金余额</div>
          <div className="mt-1 tabular-nums text-2xl font-semibold tracking-tight text-[#18181B]">
            {formatMoney(s?.net_balance_cny)}
          </div>
        </Card>
      </div>

      {/* Continuous Quick-Entry Card */}
      {canWrite && entryExpanded ? (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#18181B]">快速记账</span>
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

          {/* 1-Click Category Quick Pills */}
          <div className="mb-3.5 flex flex-wrap items-center gap-1.5">
            {currentCategories.map((c) => {
              const active = category === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setCategory(c);
                    setTimeout(() => amountRef.current?.focus(), 10);
                  }}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                    active
                      ? 'bg-[#18181B] text-white shadow-2xs'
                      : 'bg-[#F6F6F3] text-[#57534E] ring-1 ring-inset ring-[#E6E5E0] hover:bg-[#EFECE6] hover:text-[#18181B]',
                  )}
                >
                  {c}
                </button>
              );
            })}
          </div>

          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="space-y-3"
          >
            {/* Primary Row */}
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-12 items-end">
              <div className="lg:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-[#8C877E]">业务日期</label>
                <Input type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} required />
              </div>

              <div className="lg:col-span-3">
                <label className="mb-1 block text-[11px] font-medium text-[#8C877E]">归属店铺</label>
                <AntSelect
                  showSearch
                  allowClear
                  placeholder="选择店铺"
                  value={entryStoreId || undefined}
                  onChange={(v) => setEntryStoreId(v || '')}
                  style={{ width: '100%' }}
                  optionFilterProp="label"
                  options={(storesQuery.data ?? []).map((st) => ({ value: st.id, label: st.name }))}
                />
              </div>

              <div className="lg:col-span-4">
                <label className="mb-1 block text-[11px] font-medium text-[#8C877E]">金额（人民币 CNY）</label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono-num text-sm font-semibold text-[#8C877E]">
                    ¥
                  </span>
                  <input
                    ref={amountRef}
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={amountCny}
                    onChange={(e) => setAmountCny(e.target.value)}
                    placeholder="0.00"
                    required
                    className="h-[34px] w-full rounded-[7px] border border-[#D6D3CD] bg-white pl-7 pr-3 text-right font-mono-num text-sm font-semibold text-[#18181B] placeholder:text-[#A8A29E] focus:border-[#18181B] focus:outline-none focus:ring-2 focus:ring-zinc-900/10"
                  />
                </div>
              </div>

              <div className="lg:col-span-3">
                <Button type="submit" className="w-full" disabled={createMutation.isPending}>
                  <Plus className="h-3.5 w-3.5" />
                  {createMutation.isPending ? '保存中…' : '保存并继续 (Enter)'}
                </Button>
              </div>
            </div>

            {/* Secondary Row: Purchase fields or Note */}
            {isPurchase ? (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-12 items-end rounded-[8px] bg-[#FAF9F6] p-2.5 ring-1 ring-[#EFECE6]">
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-[11px] font-medium text-[#8C877E]">Lotmi 订单号（选填）</label>
                  <Input value={orderRef} onChange={(e) => setOrderRef(e.target.value)} placeholder="如 12345-0001-1" />
                </div>
                <div className="lg:col-span-3">
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[11px] font-medium text-[#8C877E]">采购平台</label>
                    <div className="flex items-center gap-1">
                      {QUICK_PLATFORMS.map((pf) => (
                        <button
                          key={pf}
                          type="button"
                          onClick={() => setVendorPlatform(pf)}
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] transition-colors cursor-pointer',
                            vendorPlatform === pf
                              ? 'bg-[#18181B] text-white'
                              : 'bg-white text-[#57534E] ring-1 ring-[#E6E5E0] hover:bg-[#EFECE6]',
                          )}
                        >
                          {pf}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Input
                    value={vendorPlatform}
                    onChange={(e) => setVendorPlatform(e.target.value)}
                    placeholder="点上方快捷填入或手填"
                  />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-[11px] font-medium text-[#8C877E]">采购单号（选填）</label>
                  <Input value={purchaseRef} onChange={(e) => setPurchaseRef(e.target.value)} placeholder="采购平台单号" />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-[11px] font-medium text-[#8C877E]">备注说明（选填）</label>
                  <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="补充说明" />
                </div>
              </div>
            ) : (
              <div>
                <Input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="备注：用途、经办事项或补充说明（选填）"
                />
              </div>
            )}
          </form>
        </Card>
      ) : null}

      {/* Unified Filter Toolbar + Ledger Table Card */}
      <div className="rounded-[10px] border border-[#E6E5E0] bg-white shadow-[0_1px_2px_rgba(24,24,27,0.03)] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E5E0] bg-[#FAF9F6]/60 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-48">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#8C877E]" />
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
              style={{ width: 140 }}
              optionFilterProp="label"
              options={[
                { value: '', label: '全部店铺' },
                ...(storesQuery.data ?? []).map((st) => ({ value: st.id, label: st.name })),
              ]}
            />
            <AntSelect
              placeholder="全部方向"
              value={filterDirection}
              onChange={(v) => set({ direction: v || null })}
              style={{ width: 108 }}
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
              style={{ width: 140 }}
              optionFilterProp="label"
              options={[
                { value: '', label: '全部分类' },
                { label: '支出分类', options: EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c })) },
                { label: '收入分类', options: INCOME_CATEGORIES.map((c) => ({ value: c, label: c })) },
              ]}
            />
            <RangePicker
              value={rangeVal}
              style={{ width: 220 }}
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
              清除筛选
            </Button>
          ) : null}
        </div>

        <div className="[&>div]:rounded-none [&>div]:border-0 [&>div]:shadow-none">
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
        </div>
      </div>

      {/* Edit / Correct Entry Modal */}
      <Modal
        open={Boolean(editingRow)}
        title="修改记录"
        subtitle={editingRow ? `原记录：${editingRow.business_date} · ${editingRow.category} · ¥${editingRow.amount_cny}` : undefined}
        onClose={() => setEditingRow(null)}
        widthClass="max-w-md"
      >
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            updateMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#57534E]">业务日期</label>
              <Input type="date" value={editDate} onChange={(e) => setEditDate(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#57534E]">金额 (CNY)</label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
                required
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#57534E]">收支分类</label>
            <AntSelect
              value={editCategory}
              onChange={(v) => setEditCategory(v)}
              style={{ width: '100%' }}
              options={(editingRow?.direction === 'inflow' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map((c) => ({
                value: c,
                label: c,
              }))}
            />
          </div>
          {editCategory === PURCHASE_CATEGORY ? (
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#57534E]">订单号</label>
                <Input value={editOrderRef} onChange={(e) => setEditOrderRef(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#57534E]">采购平台</label>
                <Input value={editPlatform} onChange={(e) => setEditPlatform(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#57534E]">采购单号</label>
                <Input value={editPurchaseRef} onChange={(e) => setEditPurchaseRef(e.target.value)} />
              </div>
            </div>
          ) : null}
          <div>
            <label className="mb-1 block text-xs font-medium text-[#57534E]">备注</label>
            <Input placeholder="选填" value={editNote} onChange={(e) => setEditNote(e.target.value)} />
          </div>
          <Button type="submit" className="w-full" disabled={updateMutation.isPending}>
            {updateMutation.isPending ? '保存中…' : '保存更正'}
          </Button>
        </form>
      </Modal>
    </PageLayout>
  );
}
