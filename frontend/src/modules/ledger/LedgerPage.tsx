import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { ChevronUp, Download, Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { useStores } from '@/shared/hooks/useStores';
import { useRememberedStore, useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { formatMoney } from '@/shared/utils/cn';
import { LedgerEditModal } from './components/LedgerEditModal';
import { LedgerEntryCard, PURCHASE_CATEGORY } from './components/LedgerEntryCard';
import { LedgerSummaryCard } from './components/LedgerSummaryCard';
import { buildLedgerColumns, LedgerFilterBar, type LedgerRow } from './components/LedgerTableParts';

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
      const resolvedDir =
        filterDirection === 'inflow' || filterDirection === 'outflow' ? filterDirection : undefined;
      const { data, error } = await apiClient.GET('/api/ledger', {
        params: {
          query: {
            store_id: filterStore || undefined,
            direction: resolvedDir,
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

  const handleOpenEdit = useCallback((r: LedgerRow) => {
    setEditingRow(r);
    setEditDate(r.business_date);
    setEditCategory(r.category);
    setEditAmount(r.amount_cny);
    setEditOrderRef(r.order_ref || '');
    setEditPlatform(r.vendor_platform || '');
    setEditPurchaseRef(r.purchase_ref || '');
    setEditNote(r.note || '');
  }, []);

  const handleReverse = useCallback(
    (id: string) => {
      reverseMutation.mutate(id);
    },
    [reverseMutation],
  );

  const columns = useMemo(
    () => buildLedgerColumns({ canWrite, onEdit: handleOpenEdit, onReverse: handleReverse }),
    [canWrite, handleOpenEdit, handleReverse],
  );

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

      <LedgerSummaryCard summary={ledgerQuery.data?.summary} total={ledgerQuery.data?.total ?? 0} />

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

      <Card className="overflow-hidden">
        <LedgerFilterBar
          q={q}
          filterStore={filterStore}
          filterDirection={filterDirection}
          filterCategory={filterCategory}
          dateFrom={dateFrom}
          dateTo={dateTo}
          hasFilters={hasFilters}
          stores={stores}
          onSetFilters={set}
        />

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
