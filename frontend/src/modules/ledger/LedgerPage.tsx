import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Popconfirm, Segmented, Select as AntSelect } from 'antd';
import dayjs from 'dayjs';
import { Download, Plus, RotateCcw, Search } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input, Select } from '@/shared/ui/Fields';
import { FilterBar, NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { formatMoney } from '@/shared/utils/cn';

type LedgerRow = components['schemas']['LedgerEntryResponse'];

const TYPE_META: Record<string, { label: string; tone: 'amber' | 'neutral' | 'emerald' | 'blue' }> = {
  operating_expense: { label: '站外运营费(入P&L)', tone: 'amber' },
  purchase_payment: { label: '采购货款(不重扣)', tone: 'neutral' },
  reserve_transfer: { label: '备用金调拨', tone: 'blue' },
  other_income: { label: '其他收入', tone: 'emerald' },
};

export function LedgerPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();

  const filterStore = get('store_id');
  const filterType = get('entry_type');
  const q = get('q');
  const page = Number(get('page', '1')) || 1;

  // Continuous entry state (retains store/date/type/category across submissions!)
  const [entryStoreId, setEntryStoreId] = useState('');
  const [businessDate, setBusinessDate] = useState(dayjs().format('YYYY-MM-DD'));
  const [direction, setDirection] = useState<'outflow' | 'inflow'>('outflow');
  const [entryType, setEntryType] = useState<'operating_expense' | 'purchase_payment' | 'reserve_transfer' | 'other_income'>('operating_expense');
  const [category, setCategory] = useState('运营杂费');
  const [amountCny, setAmountCny] = useState('');
  const [purchaseRef, setPurchaseRef] = useState('');
  const [note, setNote] = useState('');
  const [receipt, setReceipt] = useState<{ tone: 'emerald' | 'rose'; text: string } | null>(null);

  const storesQuery = useQuery({
    queryKey: ['stores-select'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 200 } } });
      if (error) throw error;
      return data.items;
    },
  });

  const ledgerQuery = useQuery({
    queryKey: ['ledger', filterStore, filterType, q, page],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/ledger', {
        params: {
          query: {
            store_id: filterStore || undefined,
            entry_type: (filterType || undefined) as any,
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
          entry_type: entryType,
          category: category.trim(),
          amount_cny: amountCny.trim(),
          purchase_ref: purchaseRef.trim() || null,
          note: note.trim() || null,
        },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (created) => {
      setReceipt({
        tone: 'emerald',
        text: `已登记：${created.business_date} · ${created.category} · ${formatMoney(created.signed_amount_cny)}（已保留日期/分类，可直接继续录入下一笔）。`,
      });
      setAmountCny('');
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
        header: '分类与账务性质',
        cell: ({ row }) => {
          const meta = TYPE_META[row.original.entry_type] ?? { label: row.original.entry_type, tone: 'neutral' as const };
          return (
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-[#18181B]">{row.original.category}</span>
                <Badge tone={meta.tone}>{meta.label}</Badge>
                {row.original.is_reversed ? <Badge tone="rose">已冲销</Badge> : null}
              </div>
              {row.original.note || row.original.purchase_ref ? (
                <div className="mt-0.5 text-[11px] text-[#8C877E]">
                  {[row.original.purchase_ref ? `采购单: ${row.original.purchase_ref}` : '', row.original.note || '']
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              ) : null}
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
      subtitle="严格区分「站外运营费用」与「采购货款 / 备用金调拨」· 仅站外运营费用计入综合经营净利，防止与 SKU 成本重复扣减"
      actions={
        <a href="/api/ledger/export.xlsx" download>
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
          <div className="text-[11px] text-[#8C877E]">站外运营费用（计入净利）</div>
          <div className="mt-1 tabular-nums text-2xl font-semibold tracking-tight text-amber-800">
            {formatMoney(s?.operating_expense_cny)}
          </div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[#8C877E]">采购货款支出（不重复扣）</div>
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
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold text-[#18181B]">快速连续记账</span>
            <Segmented
              size="small"
              value={direction}
              onChange={(v) => {
                const d = v as 'outflow' | 'inflow';
                setDirection(d);
                setEntryType(d === 'inflow' ? 'reserve_transfer' : 'operating_expense');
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
            className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6"
          >
            <Input type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} required />
            <Select value={entryStoreId} onChange={(e) => setEntryStoreId(e.target.value)}>
              <option value="">公司公账/通用</option>
              {(storesQuery.data ?? []).map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </Select>
            <Select value={entryType} onChange={(e) => setEntryType(e.target.value as any)}>
              {direction === 'outflow' ? (
                <>
                  <option value="operating_expense">站外运营费(入P&L)</option>
                  <option value="purchase_payment">采购货款(不重扣)</option>
                  <option value="reserve_transfer">备用金调拨</option>
                </>
              ) : (
                <>
                  <option value="reserve_transfer">备用金拨入</option>
                  <option value="other_income">其他营业外收入</option>
                </>
              )}
            </Select>
            <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="分类（如人工/房租/包材）" required />
            <Input
              type="number"
              step="0.01"
              min="0.01"
              value={amountCny}
              onChange={(e) => setAmountCny(e.target.value)}
              placeholder="金额 CNY"
              required
            />
            <Button type="submit" disabled={createMutation.isPending}>
              <Plus className="h-3.5 w-3.5" />
              保存并继续
            </Button>
            <Input
              className="lg:col-span-2"
              value={purchaseRef}
              onChange={(e) => setPurchaseRef(e.target.value)}
              placeholder="采购单号 / 订单号（选填）"
            />
            <Input
              className="lg:col-span-4"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="备注说明（选填）"
            />
          </form>
        </Card>
      ) : null}

      <FilterBar>
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#8C877E]" />
          <Input className="pl-8" placeholder="搜索分类 / 备注 / 单号" value={q} onChange={(e) => set({ q: e.target.value })} />
        </div>
        <AntSelect
          showSearch
          allowClear
          placeholder="全部归属"
          value={filterStore || undefined}
          onChange={(v) => set({ store_id: v || null })}
          style={{ minWidth: 160 }}
          optionFilterProp="label"
          options={(storesQuery.data ?? []).map((st) => ({ value: st.id, label: st.name }))}
        />
        <AntSelect
          allowClear
          placeholder="全部性质"
          value={filterType || undefined}
          onChange={(v) => set({ entry_type: v || null })}
          style={{ width: 170 }}
          options={[
            { value: 'operating_expense', label: '站外运营费用' },
            { value: 'purchase_payment', label: '采购货款支出' },
            { value: 'reserve_transfer', label: '备用金调拨' },
            { value: 'other_income', label: '其他收入' },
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
