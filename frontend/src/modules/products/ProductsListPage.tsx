import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Select as AntSelect } from 'antd';
import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useStoreSelection } from '@/shared/hooks/useStores';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { StatCard } from '@/shared/ui/Card';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { FilterBar, NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { cn, formatCurrency, formatMoney } from '@/shared/utils/cn';
import { PriceIndexCell } from './components/PriceIndexCell';
import { ProductProfitDetailDrawer } from './components/ProductProfitDetailDrawer';
import { VatOverrideModal } from './components/VatOverrideModal';

type StoreProductItem = components['schemas']['StoreProductItem'];

const STATUS_OPTIONS = [
  { value: 'ALL', label: '全部状态' },
  { value: 'selling', label: '在售中' },
  { value: 'ready', label: '待上架/无库存' },
  { value: 'disabled', label: '已停售' },
  { value: 'error', label: '审核/错误' },
  { value: 'archived', label: '已归档' },
];

const INDEX_OPTIONS = [
  { value: 'ALL', label: '全部价格指数' },
  { value: 'GREEN', label: '绿标（有优势）' },
  { value: 'YELLOW', label: '黄标（中等）' },
  { value: 'RED', label: '红标（偏高）' },
  { value: 'WITHOUT_INDEX', label: '无指数' },
];

export function ProductsListPage() {
  const { permissions } = useAuth();
  const canWrite = permissions.canUsePricing;
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();
  const { storeId } = useStoreSelection();

  const statusFilter = get('status', 'ALL');
  const indexFilter = get('price_index', 'ALL');
  const profitFilter = get('profit_filter', 'all');
  const q = get('q');
  const page = Math.max(1, Number(get('page', '1')) || 1);
  const pageSize = 30;

  const [kwInput, setKwInput] = useState(q);
  const [includeVatOverride, setIncludeVatOverride] = useState<boolean | null>(null);
  const [vatModalItem, setVatModalItem] = useState<StoreProductItem | null>(null);
  const [detailItem, setDetailItem] = useState<StoreProductItem | null>(null);
  const [notice, setNotice] = useState<{ tone: 'emerald' | 'rose'; text: string } | null>(null);

  const listQuery = useQuery({
    queryKey: ['store-products', storeId, statusFilter, indexFilter, profitFilter, q, includeVatOverride, page],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/products', {
        params: {
          query: {
            store_id: storeId || undefined,
            status: statusFilter !== 'ALL' ? statusFilter : undefined,
            price_index: indexFilter !== 'ALL' ? indexFilter : undefined,
            profit_filter: profitFilter,
            include_import_vat: includeVatOverride ?? undefined,
            q: q || undefined,
            page,
            page_size: pageSize,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  const syncMutation = useMutation({
    mutationFn: async () => {
      if (!storeId) throw new Error('请先选择具体店铺再同步在售商品');
      const { data, error } = await apiClient.POST('/api/products/sync', {
        body: { store_id: storeId },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['store-products'] });
      qc.invalidateQueries({ queryKey: ['promo-guard'] });
      setNotice({
        tone: 'emerald',
        text: `同步完成：已更新 ${data.synced_count} 个在售商品（核查 ${data.actions_checked} 个促销活动）`,
      });
    },
    onError: (err) => {
      setNotice({ tone: 'rose', text: extractErrorMessage(err, '同步在售商品失败') });
    },
  });

  const columns = useMemo<ColumnDef<StoreProductItem>[]>(
    () => [
      {
        id: 'product',
        header: '商品信息 / SKU',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="flex items-center gap-3 min-w-[260px] max-w-[360px]">
              {item.primary_image ? (
                <img
                  src={item.primary_image}
                  alt={item.offer_id}
                  className="w-11 aspect-[3/4] shrink-0 rounded-md border border-border object-cover bg-muted"
                />
              ) : (
                <div className="flex w-11 aspect-[3/4] shrink-0 items-center justify-center rounded-md border border-border bg-muted text-xs text-muted-foreground">
                  无图
                </div>
              )}
              <div className="min-w-0 space-y-1">
                <div className="truncate font-medium text-foreground" title={item.name}>
                  {item.name}
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground font-mono-num">
                  <span>货号 {item.offer_id}</span>
                  {item.sku ? <span>SKU {item.sku}</span> : null}
                </div>
              </div>
            </div>
          );
        },
      },
      {
        id: 'price',
        header: () => <div className="text-right">售价 / 活动价</div>,
        cell: ({ row }) => {
          const item = row.original;
          const hasPromoPrice =
            item.marketing_seller_price &&
            Number(item.marketing_seller_price) > 0 &&
            item.marketing_seller_price !== item.price;
          return (
            <div className="text-right font-mono-num whitespace-nowrap">
              <div className="font-medium text-foreground">
                {formatCurrency(item.price, item.currency_code)}
              </div>
              {hasPromoPrice ? (
                <div className="mt-0.5 text-xs text-amber-700">
                  活动 {formatCurrency(item.marketing_seller_price, item.currency_code)}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'index',
        header: '价格指数',
        cell: ({ row }) => <PriceIndexCell item={row.original} />,
      },
      {
        id: 'cost',
        header: () => <div className="text-right">采购成本</div>,
        cell: ({ row }) => {
          const item = row.original;
          if (item.missing_cost) {
            return (
              <div className="text-right">
                <Link
                  to={`/costs?missing_only=true&store_id=${item.store_id}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:underline"
                >
                  缺成本
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            );
          }
          return (
            <div className="text-right font-mono-num text-foreground">
              {formatMoney(item.unit_cost_cny)}
            </div>
          );
        },
      },
      {
        id: 'floor',
        header: () => <div className="text-right">保本底价</div>,
        cell: ({ row }) => {
          const item = row.original;
          if (!item.break_even_price) {
            return <div className="text-right font-mono-num text-xs text-muted-foreground">—</div>;
          }
          return (
            <div className="text-right font-mono-num text-xs">
              <button
                type="button"
                onClick={() => setDetailItem(item)}
                className="text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground cursor-pointer"
                title="点击查看保本底价与毛利计算过程"
              >
                {formatCurrency(item.break_even_price, item.currency_code)}
              </button>
            </div>
          );
        },
      },
      {
        id: 'profit',
        header: () => <div className="text-right">预估毛利</div>,
        cell: ({ row }) => {
          const item = row.original;
          if (item.estimated_net_profit_cny === null) {
            return <div className="text-right text-xs text-muted-foreground">—</div>;
          }
          return (
            <div className="text-right font-mono-num whitespace-nowrap">
              <button
                type="button"
                onClick={() => setDetailItem(item)}
                className={cn(
                  'font-semibold underline decoration-border underline-offset-4 transition-opacity hover:opacity-80 cursor-pointer',
                  item.is_loss ? 'text-red-600' : 'text-emerald-700',
                )}
                title="点击查看详细计算过程"
              >
                {formatMoney(item.estimated_net_profit_cny)}
              </button>
              <div className="mt-0.5 flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
                <span>{item.estimated_margin_pct}%</span>
                {canWrite ? (
                  <button
                    type="button"
                    onClick={() => setVatModalItem(item)}
                    className="rounded border border-border px-1.5 py-0.5 text-xs hover:bg-muted cursor-pointer"
                    title="点击修改该商品进口 VAT 税率"
                  >
                    {item.import_vat_pct_override !== null
                      ? `VAT ${item.import_vat_pct_override}%*`
                      : item.include_import_vat
                        ? `VAT ${item.effective_import_vat_pct}%`
                        : '免VAT'}
                  </button>
                ) : null}
              </div>
            </div>
          );
        },
      },
      {
        id: 'stock',
        header: () => <div className="text-right">库存 / 活动</div>,
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="text-right font-mono-num text-xs whitespace-nowrap">
              <div className="text-foreground">
                可用 {item.stock_present}
                {item.stock_reserved > 0 ? ` / 预留 ${item.stock_reserved}` : ''}
              </div>
              {item.in_actions_count > 0 ? (
                <div className={item.is_promo_risk ? 'mt-0.5 font-medium text-red-600' : 'mt-0.5 text-amber-700'}>
                  {item.in_actions_count} 个活动中{item.is_promo_risk ? '（超底价）' : ''}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'triage',
        header: () => <div className="text-right">处理建议</div>,
        cell: ({ row }) => {
          const item = row.original;
          const pillCls = 'w-[88px] justify-center';
          return (
            <div className="flex flex-col items-end gap-1.5 whitespace-nowrap">
              {item.missing_cost ? (
                <Link to={`/costs?missing_only=true&store_id=${item.store_id}`}>
                  <Badge tone="amber" className={`${pillCls} cursor-pointer transition-opacity hover:opacity-80`}>
                    补录成本
                    <ArrowUpRight className="h-3 w-3" />
                  </Badge>
                </Link>
              ) : null}
              {item.is_promo_risk ? (
                <Badge tone="rose" className={pillCls}>
                  活动亏本
                </Badge>
              ) : null}
              {!item.missing_cost && !item.is_promo_risk && (item.is_loss || item.price_index_color === 'RED') ? (
                <Badge tone="rose" className={pillCls}>
                  {item.is_loss ? '预计亏损' : '不利'}
                </Badge>
              ) : null}
              {!item.missing_cost && !item.is_promo_risk && !item.is_loss && item.price_index_color === 'YELLOW' ? (
                <Badge tone="amber" className={pillCls}>
                  中等
                </Badge>
              ) : null}
              {!item.missing_cost &&
              !item.is_promo_risk &&
              !item.is_loss &&
              item.price_index_color !== 'RED' &&
              item.price_index_color !== 'YELLOW' ? (
                <Badge tone="emerald" className={pillCls}>
                  有利
                </Badge>
              ) : null}
            </div>
          );
        },
      },
    ],
    [canWrite],
  );

  const summary = listQuery.data;

  return (
    <PageLayout
      title="在售 SKU 列表"
      actions={
        canWrite ? (
          <Button
            disabled={!storeId || syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
            {syncMutation.isPending ? '正在同步 Ozon 商品…' : '同步在售商品与价格'}
          </Button>
        ) : undefined
      }
    >
      {notice ? (
        <NoticeBanner tone={notice.tone}>
          <div className="flex items-center justify-between gap-2">
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-xs underline cursor-pointer">
              关闭
            </button>
          </div>
        </NoticeBanner>
      ) : null}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="当前视图商品数"
          value={<span className="tabular-nums">{summary?.total ?? 0}</span>}
          subtext="点击恢复查看全部"
          onClick={() => set({ profit_filter: null })}
        />
        <StatCard
          label="预计亏损 SKU"
          value={<span className="tabular-nums">{summary?.loss_count ?? 0}</span>}
          tone={(summary?.loss_count ?? 0) > 0 ? 'rose' : 'neutral'}
          subtext="点击筛选亏损商品"
          onClick={() => set({ profit_filter: 'loss' })}
        />
        <StatCard
          label="活动超底价风险"
          value={<span className="tabular-nums">{summary?.promo_risk_count ?? 0}</span>}
          tone={(summary?.promo_risk_count ?? 0) > 0 ? 'amber' : 'neutral'}
          subtext="点击筛选超底价活动商品"
          onClick={() => set({ profit_filter: 'promo_risk' })}
        />
        <StatCard
          label="缺采购成本 SKU"
          value={<span className="tabular-nums">{summary?.missing_cost_count ?? 0}</span>}
          tone={(summary?.missing_cost_count ?? 0) > 0 ? 'amber' : 'neutral'}
          subtext="缺成本不伪造 0，点击筛选"
          onClick={() => set({ profit_filter: 'missing_cost' })}
        />
      </div>

      <FilterBar>
        <AntSelect
          value={statusFilter}
          onChange={(val) => set({ status: val === 'ALL' ? null : val })}
          options={STATUS_OPTIONS}
          className="w-36"
        />
        <AntSelect
          value={indexFilter}
          onChange={(val) => set({ price_index: val === 'ALL' ? null : val })}
          options={INDEX_OPTIONS}
          className="w-40"
        />
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={kwInput}
            onChange={(e) => setKwInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') set({ q: kwInput.trim() || null });
            }}
            placeholder="搜索货号、SKU 或商品名称，回车查询"
            className="pl-8"
          />
        </div>
        <Button variant="secondary" onClick={() => set({ q: kwInput.trim() || null })}>
          筛选
        </Button>
        <label className="ml-auto flex h-9 items-center gap-2 rounded-md border border-input bg-background px-3 text-xs text-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeVatOverride ?? listQuery.data?.effective_include_import_vat ?? false}
            onChange={(e) => setIncludeVatOverride(e.target.checked)}
            className="h-3.5 w-3.5 accent-zinc-900"
          />
          <span>2027 新税预演 (22% VAT)</span>
        </label>
      </FilterBar>

      <DataTable
        columns={columns}
        data={summary?.items ?? []}
        loading={listQuery.isFetching}
        emptyText={
          storeId
            ? '暂无已同步商品，点击右上角「同步在售商品与价格」即可从 Ozon 拉取在售主档'
            : '请先选择店铺或同步商品主档'
        }
        page={page}
        pageSize={pageSize}
        total={summary?.total ?? 0}
        onPageChange={(next) => set({ page: String(next) })}
      />

      <VatOverrideModal
        open={Boolean(vatModalItem)}
        product={vatModalItem}
        onClose={() => setVatModalItem(null)}
        onSaved={(msg) => setNotice({ tone: 'emerald', text: msg })}
      />
      <ProductProfitDetailDrawer
        product={detailItem}
        onClose={() => setDetailItem(null)}
      />
    </PageLayout>
  );
}
