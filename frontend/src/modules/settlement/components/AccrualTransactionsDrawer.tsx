import { useQuery } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Select as AntSelect } from 'antd';
import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { apiClient } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { Drawer } from '@/shared/ui/Overlay';
import { Tabs } from '@/shared/ui/Tabs';
import { formatCurrency } from '@/shared/utils/cn';

type AccrualTxRow = components['schemas']['AccrualTransactionItem'];

export interface AccrualDrawerFilter {
  groupKey?: string;
  operationType?: string;
  operationName?: string;
  scope?: 'order' | 'store' | '';
}

const FEE_GROUP_OPTIONS = [
  { value: '', label: '全部扣费大类' },
  { value: 'commission', label: '平台佣金' },
  { value: 'partner_services', label: '合作伙伴服务' },
  { value: 'promotion_and_ads', label: '推广和广告' },
  { value: 'delivery_services', label: '配送服务' },
  { value: 'other_accruals', label: '其他应计项目' },
];

export function AccrualTransactionsDrawer({
  open,
  periodMonth,
  storeId,
  storeName,
  currency = 'RUB',
  initialFilter,
  onClose,
}: {
  open: boolean;
  periodMonth: string;
  storeId: string;
  storeName: string;
  currency?: string;
  initialFilter: AccrualDrawerFilter | null;
  onClose: () => void;
}) {
  const [groupKey, setGroupKey] = useState('');
  const [operationType, setOperationType] = useState('');
  const [operationName, setOperationName] = useState('');
  const [scope, setScope] = useState<'all' | 'order' | 'store'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!open) return;
    setGroupKey(initialFilter?.groupKey ?? '');
    setOperationType(initialFilter?.operationType ?? '');
    setOperationName(initialFilter?.operationName ?? '');
    setScope(initialFilter?.scope === 'order' || initialFilter?.scope === 'store' ? initialFilter.scope : 'all');
    setSearch('');
    setPage(1);
  }, [open, initialFilter]);

  const txQuery = useQuery({
    queryKey: [
      'settlement-accrual-transactions',
      periodMonth,
      storeId,
      groupKey,
      operationType,
      scope,
      search.trim(),
      page,
    ],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/settlement/accrual-transactions', {
        params: {
          query: {
            period_month: periodMonth,
            store_id: storeId || undefined,
            group_key: groupKey || undefined,
            operation_type: operationType || undefined,
            scope: scope === 'all' ? undefined : scope,
            search: search.trim() || undefined,
            page,
            page_size: 30,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  const activeGroupLabel =
    FEE_GROUP_OPTIONS.find((opt) => opt.value === groupKey)?.label ?? '全部扣费大类';
  const drawerTitle = operationName
    ? `费用流水 · ${operationName}`
    : groupKey
      ? `费用流水 · ${activeGroupLabel}`
      : '费用明细流水';

  const columns = useMemo<ColumnDef<AccrualTxRow>[]>(
    () => [
      {
        header: '应计日期',
        cell: ({ row }) => (
          <span className="font-mono-num text-xs text-muted-foreground whitespace-nowrap">
            {row.original.accrual_date}
          </span>
        ),
      },
      {
        header: '费用项目',
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[13px] font-medium text-foreground">{r.operation_type_name}</span>
                <Badge tone={r.scope === 'store' ? 'amber' : 'neutral'}>
                  {r.scope === 'store' ? '店铺级' : '订单级'}
                </Badge>
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {r.group_label}
                {!storeId ? ` · ${r.store_name}` : ''}
              </div>
            </div>
          );
        },
      },
      {
        header: '订单号 / SKU',
        cell: ({ row }) => {
          const r = row.original;
          const skuText = r.item_sku
            ? `${r.item_sku}${r.item_quantity ? ` × ${r.item_quantity}` : ''}`
            : r.order_skus && r.order_skus.length > 0
              ? r.order_skus.join(', ')
              : '';
          if (!r.posting_number && !skuText) {
            return <span className="text-xs text-muted-foreground">—</span>;
          }
          return (
            <div className="min-w-0">
              {r.posting_number ? (
                <div className="font-mono-num text-xs font-medium text-foreground">{r.posting_number}</div>
              ) : null}
              {skuText ? (
                <div className="mt-0.5 truncate font-mono-num text-xs text-muted-foreground" title={skuText}>
                  SKU {skuText}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        header: () => <div className="text-right">原币金额</div>,
        id: 'amount_original',
        cell: ({ row }) => {
          const r = row.original;
          const isPositive = Number(r.amount_original) > 0;
          return (
            <div
              className={`text-right font-mono-num text-[13px] font-semibold whitespace-nowrap ${
                isPositive ? 'text-emerald-700' : 'text-foreground'
              }`}
            >
              {formatCurrency(r.amount_original, r.currency)}
            </div>
          );
        },
      },
    ],
    [storeId],
  );

  const summary = txQuery.data;
  const displayCurrency = summary?.currency ?? currency;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={drawerTitle}
      subtitle={`${periodMonth} · ${storeName}`}
      widthClass="max-w-3xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-muted/40 px-4 py-3">
          <div>
            <div className="text-xs text-muted-foreground">当前筛选流水笔数</div>
            <div className="mt-0.5 font-mono-num text-base font-semibold text-foreground">
              {(summary?.total ?? 0).toLocaleString()} 笔
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs text-muted-foreground">筛选范围原币合计</div>
            <div
              className={`mt-0.5 font-mono-num text-base font-semibold ${
                Number(summary?.total_amount_original ?? 0) > 0 ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {formatCurrency(summary?.total_amount_original ?? '0.00', displayCurrency)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AntSelect
            value={groupKey}
            onChange={(val) => {
              setGroupKey(val || '');
              setOperationType('');
              setOperationName('');
              setPage(1);
            }}
            style={{ minWidth: 156 }}
            options={FEE_GROUP_OPTIONS}
          />

          <Tabs
            value={scope}
            onChange={(val) => {
              setScope(val);
              setPage(1);
            }}
            options={[
              { label: '全部层级', value: 'all' },
              { label: '订单级', value: 'order' },
              { label: '店铺级', value: 'store' },
            ]}
          />

          <div className="relative min-w-44 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              className="h-8 pl-8 text-xs"
              placeholder="搜订单号 / SKU…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        {operationType ? (
          <div className="flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              当前限定费用项：
              <strong className="ml-1 font-medium text-foreground">{operationName || operationType}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setOperationType('');
                setOperationName('');
                setPage(1);
              }}
              className="inline-flex items-center gap-1 font-medium text-foreground hover:underline cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              查看整组
            </button>
          </div>
        ) : null}

        <DataTable
          columns={columns}
          data={summary?.items ?? []}
          loading={txQuery.isLoading}
          emptyText="当前筛选条件下暂无平台扣费流水"
          page={page}
          pageSize={30}
          total={summary?.total ?? 0}
          onPageChange={setPage}
        />
      </div>
    </Drawer>
  );
}
