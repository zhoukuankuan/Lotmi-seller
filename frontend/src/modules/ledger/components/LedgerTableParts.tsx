import { type ColumnDef } from '@tanstack/react-table';
import { DatePicker, Popconfirm, Select as AntSelect } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { Pencil, RotateCcw, Search, X } from 'lucide-react';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Fields';
import { Tabs } from '@/shared/ui/Tabs';
import { cn, formatMoney } from '@/shared/utils/cn';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from './LedgerEntryCard';

export type LedgerRow = components['schemas']['LedgerEntryResponse'];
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
  operating_expense: { label: '运营支出', tone: 'amber' },
  purchase_payment: { label: '采购货款', tone: 'neutral' },
  reserve_transfer: { label: '备用金', tone: 'blue' },
  other_income: { label: '其他收入', tone: 'emerald' },
};

const CREATOR_LABELS: Record<string, string> = {
  legacy_import: '历史导入',
  system: '系统',
};

function formatCreator(raw: string): string {
  return CREATOR_LABELS[raw] ?? raw;
}

export function buildLedgerColumns({
  canWrite,
  onEdit,
  onReverse,
}: {
  canWrite: boolean;
  onEdit: (row: LedgerRow) => void;
  onReverse: (id: string) => void;
}): ColumnDef<LedgerRow>[] {
  return [
    {
      header: '业务日期',
      cell: ({ row }) => (
        <div className="whitespace-nowrap">
          <div className="font-mono-num text-[13px] font-medium text-foreground">
            {row.original.business_date}
          </div>
          <div className="text-xs text-muted-foreground">{formatCreator(row.original.created_by)}</div>
        </div>
      ),
    },
    {
      header: '店铺 / 归属',
      cell: ({ row }) => (
        <div className="whitespace-nowrap">
          {row.original.store_id && row.original.store_name && row.original.store_name !== '—' ? (
            <span className="font-medium text-foreground">{row.original.store_name}</span>
          ) : (
            <Badge tone="neutral">公共资金</Badge>
          )}
        </div>
      ),
    },
    {
      header: '收支分类与凭证信息',
      cell: ({ row }) => {
        const r = row.original;
        const meta = TYPE_META[r.entry_type] ?? { label: r.entry_type, tone: 'neutral' as const };
        const isMuted = r.is_reversed || Boolean(r.reversed_entry_id);
        return (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  'font-medium',
                  r.is_reversed ? 'line-through text-muted-foreground' : 'text-foreground',
                )}
              >
                {r.category}
              </span>
              <Badge tone={meta.tone}>{meta.label}</Badge>
              {r.is_reversed ? <Badge tone="rose">已冲销</Badge> : null}
              {r.reversed_entry_id ? <Badge tone="neutral">冲销凭证</Badge> : null}
            </div>
            {r.order_ref || r.vendor_platform || r.purchase_ref || r.note ? (
              <div
                className={cn(
                  'flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs',
                  isMuted ? 'text-muted-foreground/80' : 'text-muted-foreground',
                )}
              >
                {r.order_ref ? <span className="font-mono-num">订单 {r.order_ref}</span> : null}
                {r.vendor_platform ? <span>平台 {r.vendor_platform}</span> : null}
                {r.purchase_ref ? <span className="font-mono-num">采购单 {r.purchase_ref}</span> : null}
                {r.note ? <span>{r.note}</span> : null}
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
        const r = row.original;
        const isIn = r.direction === 'inflow';
        const isMuted = r.is_reversed || Boolean(r.reversed_entry_id);
        return (
          <div
            className={cn(
              'whitespace-nowrap text-right font-mono-num text-[13px] font-semibold',
              r.is_reversed
                ? 'line-through text-muted-foreground'
                : isMuted
                  ? 'text-muted-foreground'
                  : isIn
                    ? 'text-emerald-700'
                    : 'text-foreground',
            )}
          >
            {isIn ? '+' : ''}
            {formatMoney(r.signed_amount_cny)}
          </div>
        );
      },
    },
    {
      header: () => <div className="text-right">操作</div>,
      id: 'actions',
      cell: ({ row }) => {
        const r = row.original;
        if (!canWrite) return null;
        if (r.is_reversed || r.reversed_entry_id) {
          return <div className="whitespace-nowrap text-right text-xs text-muted-foreground">已锁定</div>;
        }
        return (
          <div className="flex items-center justify-end gap-1 whitespace-nowrap">
            <Button variant="ghost" size="sm" onClick={() => onEdit(r)} className="shrink-0 whitespace-nowrap">
              <Pencil className="h-3.5 w-3.5 shrink-0" />
              编辑
            </Button>
            <Popconfirm
              title="确认冲销这笔流水？"
              description="冲销不会物理删除原记录，而是生成一笔等额反向审计凭证。"
              onConfirm={() => onReverse(r.id)}
            >
              <Button variant="ghost" size="sm" className="shrink-0 whitespace-nowrap">
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                冲销
              </Button>
            </Popconfirm>
          </div>
        );
      },
    },
  ];
}

export function LedgerFilterBar({
  q,
  filterStore,
  filterDirection,
  filterCategory,
  dateFrom,
  dateTo,
  hasFilters,
  stores,
  onSetFilters,
}: {
  q: string;
  filterStore: string;
  filterDirection: string;
  filterCategory: string;
  dateFrom: string;
  dateTo: string;
  hasFilters: boolean;
  stores: Array<{ id: string; name: string }>;
  onSetFilters: (patch: Record<string, string | null>) => void;
}) {
  const rangeVal: [Dayjs, Dayjs] | null = dateFrom && dateTo ? [dayjs(dateFrom), dayjs(dateTo)] : null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs
          value={filterDirection === 'inflow' || filterDirection === 'outflow' ? filterDirection : 'all'}
          onChange={(v) => onSetFilters({ direction: v === 'all' ? null : v })}
          options={[
            { label: '全部', value: 'all' },
            { label: '支出', value: 'outflow' },
            { label: '收入', value: 'inflow' },
          ]}
        />
        <div className="relative w-44">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="搜分类 / 备注 / 单号"
            value={q}
            onChange={(e) => onSetFilters({ q: e.target.value })}
          />
        </div>
        <AntSelect
          showSearch
          placeholder="全部店铺"
          value={filterStore}
          onChange={(v) => onSetFilters({ ledger_store_id: v || null })}
          style={{ width: 140 }}
          optionFilterProp="label"
          options={[{ value: '', label: '全部店铺' }, ...stores.map((st) => ({ value: st.id, label: st.name }))]}
        />
        <AntSelect
          showSearch
          placeholder="全部分类"
          value={filterCategory}
          onChange={(v) => onSetFilters({ category: v || null })}
          style={{ width: 140 }}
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
            if (!vals || !vals[0] || !vals[1]) onSetFilters({ date_from: null, date_to: null });
            else onSetFilters({ date_from: vals[0].format('YYYY-MM-DD'), date_to: vals[1].format('YYYY-MM-DD') });
          }}
        />
      </div>

      {hasFilters ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            onSetFilters({ ledger_store_id: null, direction: null, category: null, date_from: null, date_to: null, q: null })
          }
        >
          <X className="h-3.5 w-3.5" />
          重置
        </Button>
      ) : null}
    </div>
  );
}
