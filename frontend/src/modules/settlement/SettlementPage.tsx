import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatePicker, Pagination, Popconfirm, Segmented, Select as AntSelect } from 'antd';
import dayjs from 'dayjs';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  Download,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Unlock,
  Upload,
} from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { useRememberedStore, useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Input, Select } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { FilterBar, NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { cn, formatCurrency, formatMoney } from '@/shared/utils/cn';

type StepKey = '1' | '2' | '3' | '4';

export function SettlementPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();

  const periodMonth = get('month', dayjs().format('YYYY-MM'));
  const rawStepParam = get('step', '');
  const legacyTabParam = get('tab', '');

  const [notice, setNotice] = useState<{ tone: 'emerald' | 'rose' | 'neutral'; text: string } | null>(null);
  const [payoutModal, setPayoutModal] = useState(false);
  const [payoutDate, setPayoutDate] = useState(dayjs().format('YYYY-MM-DD'));
  const [payoutCurr, setPayoutCurr] = useState('RUB');
  const [payoutOrig, setPayoutOrig] = useState('');
  const [payoutCny, setPayoutCny] = useState('');
  const [payoutStoreId, setPayoutStoreId] = useState('');
  const [payoutSettleMonth, setPayoutSettleMonth] = useState('');

  const [confirmModal, setConfirmModal] = useState<{
    id: string;
    amountOriginal: string;
    currency: string;
    settlementMonth: string;
  } | null>(null);
  const [confirmCnyVal, setConfirmCnyVal] = useState('');
  const [confirmSettleMonth, setConfirmSettleMonth] = useState('');

  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const [showAdvancedRef, setShowAdvancedRef] = useState(false);
  const [cogsSearch, setCogsSearch] = useState('');
  const [cogsStatus, setCogsStatus] = useState<'all' | 'pending_cost' | 'locked'>('all');
  const [cogsPage, setCogsPage] = useState(1);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const storesQuery = useQuery({
    queryKey: ['stores-select'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 200 } } });
      if (error) throw error;
      return data.items;
    },
  });

  const { storeId, setStoreId } = useRememberedStore(storesQuery.data);

  const monthlyQuery = useQuery({
    queryKey: ['settlement-monthly', periodMonth, storeId],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/settlement/monthly', {
        params: { query: { period_month: periodMonth, store_id: storeId || undefined } },
      });
      if (error) throw error;
      return data;
    },
  });

  const payoutsQuery = useQuery({
    queryKey: ['settlement-payouts', periodMonth, storeId],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/settlement/payouts', {
        params: { query: { period_month: periodMonth, store_id: storeId || undefined } },
      });
      if (error) throw error;
      return data;
    },
  });

  const cogsQuery = useQuery({
    queryKey: ['settlement-cogs', periodMonth, storeId, cogsSearch, cogsStatus, cogsPage],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/settlement/cogs', {
        params: {
          query: {
            period_month: periodMonth,
            store_id: storeId || undefined,
            search: cogsSearch.trim() || undefined,
            status: cogsStatus === 'all' ? undefined : cogsStatus,
            page: cogsPage,
            page_size: 20,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  const platformSyncMutation = useMutation({
    mutationFn: async () => {
      if (!storeId) throw new Error('请先选择具体店铺再同步结算数据');
      const { data, error } = await apiClient.POST('/api/settlement/sync', {
        body: { store_id: storeId, period_month: periodMonth },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (res) => {
      const warnSuffix = res.warnings?.length ? `（提示：${res.warnings.join('；')}）` : '';
      setNotice({
        tone: res.warnings?.length ? 'neutral' : 'emerald',
        text: `平台结算同步完成：现金流账单 ${res.statements_synced} 期，划款 ${res.payouts_synced} 笔，正式月报 ${res.realization_lines_synced} 行${warnSuffix}`,
      });
      void qc.invalidateQueries({ queryKey: ['settlement-monthly'] });
      void qc.invalidateQueries({ queryKey: ['settlement-payouts'] });
    },
    onError: (err) => setNotice({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const cogsSyncMutation = useMutation({
    mutationFn: async () => {
      if (!storeId) throw new Error('请先选择具体店铺再生成 COGS 凭证');
      const { data, error } = await apiClient.POST('/api/settlement/cogs/sync', {
        body: { store_id: storeId, period_month: periodMonth },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (res: { created?: number; updated?: number; skipped_locked?: number }) => {
      setNotice({
        tone: res.skipped_locked ? 'rose' : 'emerald',
        text: res.skipped_locked
          ? '该月份已关账锁定，禁止改写历史 COGS 凭证。'
          : `COGS 凭证已刷新：新增 ${res.created ?? 0} 条，更新 ${res.updated ?? 0} 条。`,
      });
      void qc.invalidateQueries({ queryKey: ['settlement-monthly'] });
      void qc.invalidateQueries({ queryKey: ['settlement-cogs'] });
    },
    onError: (err) => setNotice({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const lockMutation = useMutation({
    mutationFn: async (locking: boolean) => {
      if (!storeId) throw new Error('请先选择具体店铺执行关账/反结账');
      const path = locking ? '/api/settlement/lock' : '/api/settlement/unlock';
      const { data, error } = await apiClient.POST(path, {
        body: { store_id: storeId, period_month: periodMonth },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (res) => {
      setNotice({
        tone: 'emerald',
        text: res.is_locked ? `${periodMonth} 已关账封存。` : `${periodMonth} 已由管理员反结账解锁。`,
      });
      void qc.invalidateQueries({ queryKey: ['settlement-monthly'] });
    },
    onError: (err) => setNotice({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const createPayoutMutation = useMutation({
    mutationFn: async () => {
      const sid = payoutStoreId || storeId;
      if (!sid) throw new Error('请选择回款所属店铺');
      const { error } = await apiClient.POST('/api/settlement/payouts', {
        body: {
          store_id: sid,
          payout_date: payoutDate,
          settlement_month: payoutSettleMonth || payoutDate.slice(0, 7),
          currency: payoutCurr,
          amount_original: payoutOrig.trim(),
          confirmed_cny: payoutCny.trim() || null,
          idempotency_key: `ui-${sid}-${payoutDate}-${payoutOrig.trim()}-${Date.now()}`,
        },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setPayoutModal(false);
      setPayoutOrig('');
      setPayoutCny('');
      setPayoutSettleMonth('');
      setNotice({ tone: 'emerald', text: '回款记录已登记，期间加权实付汇率已自动刷新。' });
      void qc.invalidateQueries({ queryKey: ['settlement-payouts'] });
      void qc.invalidateQueries({ queryKey: ['settlement-monthly'] });
    },
    onError: (err) => setNotice({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const confirmPayoutMutation = useMutation({
    mutationFn: async () => {
      if (!confirmModal) return;
      const { error } = await apiClient.PATCH('/api/settlement/payouts/{payout_id}', {
        params: { path: { payout_id: confirmModal.id } },
        body: {
          confirmed_cny: confirmCnyVal.trim() || null,
          settlement_month: confirmSettleMonth || undefined,
        },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setConfirmModal(null);
      setConfirmCnyVal('');
      setConfirmSettleMonth('');
      setNotice({ tone: 'emerald', text: '回款到账 CNY 与归属账期已更新，加权实付汇率已刷新。' });
      void qc.invalidateQueries({ queryKey: ['settlement-payouts'] });
      void qc.invalidateQueries({ queryKey: ['settlement-monthly'] });
    },
    onError: (err) => setNotice({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const importXlsxMutation = useMutation({
    mutationFn: async (file: File) => {
      const targetStoreId = storeId || storesQuery.data?.[0]?.id;
      if (!targetStoreId) throw new Error('请先选择具体店铺再导入付款表');
      const fd = new FormData();
      fd.append('store_id', targetStoreId);
      fd.append('file', file);
      const resp = await fetch('/api/settlement/payouts/import-xlsx', {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw json;
      return json as {
        total_paid_rows: number;
        matched_count: number;
        updated_count: number;
        unmatched_items: string[];
      };
    },
    onSuccess: (res) => {
      const unm = res.unmatched_items?.length
        ? `；另有 ${res.unmatched_items.length} 笔日期在本店尚无划款原币记录（${res.unmatched_items.slice(0, 3).join('、')}${res.unmatched_items.length > 3 ? ' 等' : ''}）`
        : '';
      setNotice({
        tone: res.matched_count > 0 ? 'emerald' : 'neutral',
        text: `已解析 ${res.total_paid_rows} 笔已付款记录：匹配 ${res.matched_count} 笔，更新 CNY ${res.updated_count} 笔${unm}`,
      });
      void qc.invalidateQueries({ queryKey: ['settlement-payouts'] });
      void qc.invalidateQueries({ queryKey: ['settlement-monthly'] });
    },
    onError: (err) => setNotice({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const m = monthlyQuery.data;
  const payouts = payoutsQuery.data ?? [];
  const exportUrl = `/api/settlement/export.xlsx?period_month=${encodeURIComponent(periodMonth)}${storeId ? `&store_id=${encodeURIComponent(storeId)}` : ''}`;

  // Compute completion signals for the 4-step workflow
  const hasAccrualData =
    Number(m?.platform_accrual?.net_total ?? 0) !== 0 ||
    Number(m?.platform_accrual?.sales_and_returns ?? 0) !== 0 ||
    Number(m?.platform_accrual?.total_fees ?? 0) !== 0;
  const pendingPayoutCount = payouts.filter((p) => !p.confirmed_cny).length;
  const confirmedPayoutCount = payouts.filter((p) => Boolean(p.confirmed_cny)).length;
  const payoutsReady = payouts.length > 0 && pendingPayoutCount === 0 && !m?.is_estimated_rate;
  const cogsReady = Boolean(m) && (m?.pending_cost_entries ?? 0) === 0 && ((m?.total_cogs_entries ?? 0) > 0 || !hasAccrualData);

  const autoStep: StepKey = (() => {
    if (m?.is_locked) return '4';
    if (!hasAccrualData) return '1';
    if (!payoutsReady) return '2';
    if ((m?.pending_cost_entries ?? 0) > 0) return '3';
    return '4';
  })();

  const activeStep: StepKey =
    rawStepParam === '1' || rawStepParam === '2' || rawStepParam === '3' || rawStepParam === '4'
      ? rawStepParam
      : legacyTabParam === 'payouts'
        ? '2'
        : autoStep;

  const goToStep = (nextStep: StepKey) => {
    set({ step: nextStep, tab: '' });
  };

  const stepCards: Array<{
    key: StepKey;
    title: string;
    tone: 'emerald' | 'amber' | 'neutral';
    badgeText: string;
    summary: string;
  }> = [
    {
      key: '1',
      title: '1. 平台账单',
      tone: hasAccrualData ? 'emerald' : 'amber',
      badgeText: hasAccrualData ? '已拉取' : '待同步',
      summary: hasAccrualData && m?.platform_accrual
        ? formatCurrency(m.platform_accrual.net_total, m.platform_accrual.currency)
        : '待同步',
    },
    {
      key: '2',
      title: '2. 实际回款',
      tone: payoutsReady ? 'emerald' : 'amber',
      badgeText: payoutsReady ? '已确认' : pendingPayoutCount > 0 ? `待填 ${pendingPayoutCount} 笔` : '待导入',
      summary: payouts.length > 0
        ? `已确认 ${confirmedPayoutCount}/${payouts.length} 笔 · ${m?.fx_rate_used ? `1:${m.fx_rate_used}` : '缺汇率'}`
        : '待导入',
    },
    {
      key: '3',
      title: '3. 货品成本',
      tone: (m?.pending_cost_entries ?? 0) > 0 ? 'amber' : cogsReady ? 'emerald' : 'neutral',
      badgeText: (m?.pending_cost_entries ?? 0) > 0 ? `缺 ${m?.pending_cost_entries} 条` : cogsReady ? '通过' : '待刷新',
      summary: `覆盖 ${m?.sales_coverage_pct ?? '100.0'}% · ${m?.total_cogs_entries ?? 0} 条`,
    },
    {
      key: '4',
      title: '4. 核对关账',
      tone: m?.is_locked ? 'emerald' : 'neutral',
      badgeText: m?.is_locked ? '已关账' : '待关账',
      summary: m?.is_locked ? '已关账' : `净利 ${formatMoney(m?.settlement_net_profit_cny)}`,
    },
  ];

  const closeRisks: string[] = [];
  if (m && m.pending_cost_entries > 0) {
    closeRisks.push(`尚有 ${m.pending_cost_entries} 条 COGS 缺成本`);
  }
  if (m?.is_estimated_rate) {
    closeRisks.push('当前仍使用暂估参考汇率（尚未确认本月实付回款）');
  }

  return (
    <PageLayout
      title="平台结算"
      actions={
        <a href={exportUrl} download>
          <Button variant="secondary">
            <Download className="h-3.5 w-3.5" />
            导出 Excel
          </Button>
        </a>
      }
    >
      {notice ? <NoticeBanner tone={notice.tone}>{notice.text}</NoticeBanner> : null}

      <FilterBar>
        <div className="flex flex-wrap items-center gap-2.5">
          <DatePicker
            picker="month"
            allowClear={false}
            value={dayjs(periodMonth, 'YYYY-MM')}
            onChange={(d) => {
              if (d) set({ month: d.format('YYYY-MM'), step: '', tab: '' });
            }}
          />
          <AntSelect
            showSearch
            placeholder="全部店铺"
            value={storeId}
            onChange={(v) => setStoreId(v || '')}
            style={{ minWidth: 180 }}
            optionFilterProp="label"
            options={[
              { value: '', label: '全部店铺' },
              ...(storesQuery.data ?? []).map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </div>
      </FilterBar>

      {/* Settlement Executive Ribbon */}
      <Card className="p-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-[#8C877E]">本月净利润 (CNY)</span>
              {m?.is_locked ? <Badge tone="emerald">已关账</Badge> : <Badge tone="neutral">未关账</Badge>}
              <Badge tone={m && m.pending_cost_entries > 0 ? 'amber' : 'emerald'}>
                {m && m.pending_cost_entries > 0 ? `缺 ${m.pending_cost_entries} 条成本` : '成本已全覆盖'}
              </Badge>
              <Badge tone={m?.is_estimated_rate ? 'amber' : 'emerald'}>
                {m?.fx_rate_source === 'weighted_payout'
                  ? `实付汇率 1:${m.fx_rate_used}`
                  : m?.fx_rate_used
                    ? `暂估汇率 1:${m.fx_rate_used}`
                    : '缺汇率'}
              </Badge>
            </div>
            <div className="mt-2 flex items-baseline gap-4">
              <span className="tabular-nums text-[30px] font-semibold tracking-tight leading-none text-[#18181B]">
                {formatMoney(m?.settlement_net_profit_cny)}
              </span>
              {m && m.pending_cost_entries > 0 ? (
                <button
                  type="button"
                  onClick={() => navigate(`/costs?missing_only=true${storeId ? `&store_id=${storeId}` : ''}`)}
                  className="text-xs font-medium text-amber-700 underline underline-offset-2 cursor-pointer"
                >
                  补录缺失成本 →
                </button>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-5 sm:grid-cols-4 border-t border-[#EFECE6] pt-4 lg:border-t-0 lg:pt-0">
            <div className="lg:text-right">
              <div className="whitespace-nowrap text-[11px] text-[#8C877E]">平台应结</div>
              <div className="mt-1 font-mono-num text-sm font-semibold text-[#18181B]">
                {formatMoney(m?.net_accrual_cny)}
              </div>
            </div>
            <div className="lg:text-right">
              <div className="whitespace-nowrap text-[11px] text-[#8C877E]">货品成本</div>
              <div className="mt-1 font-mono-num text-sm font-semibold text-[#57534E]">
                {formatMoney(m?.accounted_cogs_cny)}
              </div>
            </div>
            <div className="lg:text-right">
              <div className="whitespace-nowrap text-[11px] text-[#8C877E]">实到回款</div>
              <div className="mt-1 font-mono-num text-sm font-semibold text-emerald-700">
                {formatMoney(m?.confirmed_payout_cny)}
              </div>
            </div>
            <div className="lg:text-right">
              <div className="whitespace-nowrap text-[11px] text-[#8C877E]">回款差额</div>
              <div className="mt-1 font-mono-num text-sm font-semibold text-[#57534E]">
                {formatMoney(m?.fx_payout_diff_cny)}
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* Interactive 4-Step Linear Stepper */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {stepCards.map((sc) => {
          const isActive = activeStep === sc.key;
          return (
            <button
              key={sc.key}
              type="button"
              onClick={() => goToStep(sc.key)}
              className={cn(
                'flex flex-col justify-between rounded-[10px] border p-3.5 text-left transition-all cursor-pointer',
                isActive
                  ? 'border-[#18181B] bg-white shadow-[0_2px_8px_rgba(24,24,27,0.06)] ring-1 ring-[#18181B]/10'
                  : 'border-[#E6E5E0] bg-[#FAF9F6] hover:bg-white hover:border-[#D6D3CD]',
              )}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className={cn('text-xs font-semibold', isActive ? 'text-[#18181B]' : 'text-[#57534E]')}>
                  {sc.title}
                </span>
                <Badge tone={sc.tone}>{sc.badgeText}</Badge>
              </div>
              <div className="mt-2 font-mono-num text-[12px] font-medium text-[#18181B] truncate w-full">
                {sc.summary}
              </div>
            </button>
          );
        })}
      </div>

      {/* Step 1: Platform Original Currency Accruals */}
      {activeStep === '1' ? (
        <div className="space-y-4">
          {m?.platform_accrual ? (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE6] bg-[#FAF9F6] px-5 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#18181B]">平台账单明细</span>
                  <Badge tone="neutral">{m.platform_accrual.currency}</Badge>
                </div>
                {canWrite && storeId ? (
                  <Button size="sm" onClick={() => platformSyncMutation.mutate()} disabled={platformSyncMutation.isPending}>
                    <CloudDownload className={`h-3.5 w-3.5 ${platformSyncMutation.isPending ? 'animate-pulse' : ''}`} />
                    {platformSyncMutation.isPending ? '同步中...' : '同步数据'}
                  </Button>
                ) : null}
              </div>
              <div className="grid grid-cols-1 divide-y divide-[#EFECE6] md:grid-cols-3 md:divide-x md:divide-y-0">
                <div className="p-5">
                  <div className="text-[11px] font-medium text-[#8C877E]">销售额</div>
                  <div className="mt-1.5 font-mono-num text-xl font-semibold tracking-tight text-[#18181B]">
                    {formatCurrency(m.platform_accrual.sales_and_returns, m.platform_accrual.currency)}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono-num text-[#8C877E]">
                    <span>
                      正向销售 {formatCurrency(m.platform_accrual.positive_sales, m.platform_accrual.currency)}
                    </span>
                    {Number(m.platform_accrual.return_deductions) !== 0 ? (
                      <span className="text-rose-700">
                        退货扣减 {formatCurrency(m.platform_accrual.return_deductions, m.platform_accrual.currency)}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-[11px] font-medium text-[#8C877E]">平台扣费</div>
                  <div className="mt-1.5 font-mono-num text-xl font-semibold tracking-tight text-amber-800">
                    {formatCurrency(m.platform_accrual.total_fees, m.platform_accrual.currency)}
                  </div>
                  <div className="mt-2.5 space-y-1">
                    {m.platform_accrual.fee_groups.map((fg) => {
                      const isExp = expandedGroup === fg.key;
                      const groupItems = (m.accrual_drilldown ?? []).filter((d) => d.group_key === fg.key);
                      return (
                        <div key={fg.key} className="rounded border border-transparent hover:border-[#EFECE6]">
                          <button
                            type="button"
                            onClick={() => setExpandedGroup(isExp ? null : fg.key)}
                            className="flex w-full items-center justify-between px-1 py-0.5 text-[11px] cursor-pointer"
                          >
                            <span className="flex items-center gap-1 text-[#57534E]">
                              {isExp ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                              {fg.label}
                            </span>
                            <span className="font-mono-num font-medium text-[#18181B]">
                              {formatCurrency(fg.amount_original, m.platform_accrual.currency)}
                            </span>
                          </button>
                          {isExp && groupItems.length > 0 ? (
                            <div className="mt-1 space-y-1 border-t border-[#EFECE6] bg-[#FAF9F6] px-2 py-1.5 text-[11px]">
                              {groupItems.map((it) => (
                                <div key={`${it.operation_type}-${it.scope}`} className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 truncate">
                                    <Badge tone={it.scope === 'store' ? 'amber' : 'neutral'}>
                                      {it.scope === 'store' ? '店铺级' : '订单级'}
                                    </Badge>
                                    <span className="truncate text-[#57534E]" title={it.operation_type_name}>
                                      {it.operation_type_name}
                                    </span>
                                    <span className="text-[10px] text-[#8C877E]">({it.tx_count})</span>
                                  </div>
                                  <span className="font-mono-num shrink-0 font-medium text-[#18181B]">
                                    {formatCurrency(it.amount_original, m.platform_accrual.currency)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : isExp ? (
                            <div className="px-2 py-1 text-[10px] text-[#8C877E]">该分项本月暂无明细流水</div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="p-5 flex flex-col justify-between bg-[#FDFCFA]">
                  <div>
                    <div className="text-[11px] font-medium text-[#8C877E]">平台应结</div>
                    <div className="mt-1.5 font-mono-num text-2xl font-semibold tracking-tight text-emerald-700">
                      {formatCurrency(m.platform_accrual.net_total, m.platform_accrual.currency)}
                    </div>
                  </div>
                  <div className="mt-3 border-t border-[#EFECE6] pt-2.5 text-[11px] text-[#8C877E] space-y-0.5">
                    <div className="flex items-center justify-between">
                      <span>折合人民币（{m.is_estimated_rate ? '暂估' : '实付'}）</span>
                      <span className="font-mono-num font-medium text-[#18181B]">{formatMoney(m.net_accrual_cny)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>汇率</span>
                      <span className="font-mono-num">{m.fx_rate_used ? `1:${m.fx_rate_used}` : '—'}</span>
                    </div>
                  </div>
                </div>
              </div>
            </Card>
          ) : null}

          <div className="flex justify-end">
            <Button variant="secondary" onClick={() => goToStep('2')}>
              下一步
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* Step 2: Import Payouts & Set Weighted FX Rate */}
      {activeStep === '2' ? (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE6] bg-[#FAF9F6] px-4 py-2.5">
              <span className="text-xs font-semibold text-[#18181B]">
                本月回款（{payouts.length} 笔）
              </span>
              {canWrite && storeId ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) importXlsxMutation.mutate(f);
                    }}
                  />
                  <Button size="sm" disabled={importXlsxMutation.isPending} onClick={() => fileInputRef.current?.click()}>
                    <Upload className="h-3.5 w-3.5" />
                    {importXlsxMutation.isPending ? '导入中...' : '导入付款表'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setPayoutStoreId(storeId || storesQuery.data?.[0]?.id || '');
                      setPayoutSettleMonth(periodMonth);
                      setPayoutModal(true);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    手工录入
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="divide-y divide-[#EFECE6]">
              {payouts.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-[#8C877E]">暂无回款记录</div>
              ) : (
                payouts.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num font-semibold text-[#18181B]">{p.payout_date}</span>
                        <span className="font-medium text-[#57534E]">{p.store_name}</span>
                        {p.settlement_month && p.settlement_month !== p.payout_date.slice(0, 7) ? (
                          <Badge tone="amber">归属 {p.settlement_month}</Badge>
                        ) : (
                          <Badge tone="neutral">归属 {p.settlement_month || p.payout_date.slice(0, 7)}</Badge>
                        )}
                        <Badge tone={p.confirmed_cny ? 'emerald' : 'amber'}>
                          {p.confirmed_cny ? '已确认到账' : '待填 CNY'}
                        </Badge>
                      </div>
                      <div className="mt-0.5 font-mono-num text-[11px] text-[#8C877E]">
                        划款原币 {formatCurrency(p.amount_original, p.currency)} ({p.currency})
                        {p.comparison_rate ? ` · 核对汇率 1 CNY = ${p.comparison_rate} ${p.currency}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono-num text-sm font-semibold text-emerald-700">
                        {formatMoney(p.confirmed_cny)}
                      </span>
                      {canWrite ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setConfirmModal({
                              id: p.id,
                              amountOriginal: p.amount_original,
                              currency: p.currency,
                              settlementMonth: p.settlement_month || p.payout_date.slice(0, 7),
                            });
                            setConfirmCnyVal(p.confirmed_cny || '');
                            setConfirmSettleMonth(p.settlement_month || p.payout_date.slice(0, 7));
                          }}
                        >
                          {p.confirmed_cny ? '修改 CNY / 账期' : '确认 CNY'}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          <div className="flex items-center justify-between">
            <Button variant="secondary" onClick={() => goToStep('1')}>
              <ArrowLeft className="h-3.5 w-3.5" />
              上一步
            </Button>
            <Button variant="secondary" onClick={() => goToStep('3')}>
              下一步
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* Step 3: Check COGS Vouchers */}
      {activeStep === '3' ? (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE6] bg-[#FAF9F6] px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#18181B]">
                <span>货品成本明细 ({m?.total_cogs_entries ?? 0} 条)</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#8C877E]" />
                  <input
                    type="text"
                    placeholder="搜订单号 / SKU..."
                    value={cogsSearch}
                    onChange={(e) => {
                      setCogsSearch(e.target.value);
                      setCogsPage(1);
                    }}
                    className="h-7 rounded border border-[#E6E5E0] bg-white pl-7 pr-2.5 text-xs text-[#18181B] outline-none focus:border-[#18181B]"
                  />
                </div>
                <Segmented
                  size="small"
                  value={cogsStatus}
                  onChange={(v) => {
                    setCogsStatus(v as 'all' | 'pending_cost' | 'locked');
                    setCogsPage(1);
                  }}
                  options={[
                    { label: '全部', value: 'all' },
                    { label: `缺成本 (${m?.pending_cost_entries ?? 0})`, value: 'pending_cost' },
                    { label: '已锁定', value: 'locked' },
                  ]}
                />
                {m && m.pending_cost_entries > 0 ? (
                  <Button
                    size="sm"
                    onClick={() => navigate(`/costs?missing_only=true${storeId ? `&store_id=${storeId}` : ''}`)}
                  >
                    补录成本 ({m.pending_cost_entries})
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
                {canWrite && storeId ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => cogsSyncMutation.mutate()}
                    disabled={cogsSyncMutation.isPending || m?.is_locked}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${cogsSyncMutation.isPending ? 'animate-spin' : ''}`} />
                    刷新成本
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="divide-y divide-[#EFECE6]">
              {(cogsQuery.data?.items ?? []).length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[#8C877E]">暂无数据</div>
              ) : (
                (cogsQuery.data?.items ?? []).map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num font-semibold text-[#18181B]">{c.posting_number}</span>
                      <span className="font-mono-num text-[#57534E]">SKU: {c.sku}</span>
                      <Badge tone={c.entry_kind === 'return_reversal' ? 'rose' : 'neutral'}>
                        {c.entry_kind === 'return_reversal' ? '退货冲回' : '销售结转'} (
                        {c.quantity_signed > 0 ? `+${c.quantity_signed}` : c.quantity_signed})
                      </Badge>
                    </div>
                    <div className="flex items-center gap-3 font-mono-num">
                      <span>{c.total_cost_cny !== null ? formatMoney(c.total_cost_cny) : '缺成本'}</span>
                      {c.status === 'pending_cost' ? (
                        <button
                          type="button"
                          onClick={() =>
                            navigate(
                              `/costs?store_id=${encodeURIComponent(c.store_id)}&sku=${encodeURIComponent(c.sku)}`,
                            )
                          }
                          className="inline-flex items-center gap-0.5 text-amber-700 hover:underline cursor-pointer"
                        >
                          补录成本 <ArrowUpRight className="h-3 w-3" />
                        </button>
                      ) : (
                        <Badge tone="emerald">已锁定</Badge>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
            {(cogsQuery.data?.total ?? 0) > 20 ? (
              <div className="flex items-center justify-between border-t border-[#EFECE6] bg-[#FAF9F6] px-4 py-2 text-xs text-[#8C877E]">
                <span>共 {cogsQuery.data?.total} 条凭证</span>
                <Pagination
                  size="small"
                  current={cogsPage}
                  pageSize={20}
                  total={cogsQuery.data?.total ?? 0}
                  showSizeChanger={false}
                  onChange={(p) => setCogsPage(p)}
                />
              </div>
            ) : null}
          </Card>

          <div className="flex items-center justify-between">
            <Button variant="secondary" onClick={() => goToStep('2')}>
              <ArrowLeft className="h-3.5 w-3.5" />
              上一步
            </Button>
            <Button variant="secondary" onClick={() => goToStep('4')}>
              下一步
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* Step 4: Final Profit Review, Export & Period Lock */}
      {activeStep === '4' ? (
        <div className="space-y-4">
          {/* Receipt-style Monthly Settlement Final Sheet */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE6] bg-[#FAF9F6] px-5 py-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[#18181B]">{periodMonth} 利润汇总</span>
                {m?.is_locked ? <Badge tone="emerald">已关账</Badge> : <Badge tone="neutral">待关账</Badge>}
              </div>
            </div>

            <div className="divide-y divide-[#EFECE6] px-5 text-xs">
              <div className="flex items-center justify-between py-3">
                <span className="text-[#57534E]">平台应结原币</span>
                <span className="font-mono-num font-semibold text-[#18181B]">
                  {m?.platform_accrual
                    ? formatCurrency(m.platform_accrual.net_total, m.platform_accrual.currency)
                    : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between py-3">
                <div className="flex items-center gap-2">
                  <span className="text-[#57534E]">÷ 折算汇率</span>
                  <Badge tone={m?.is_estimated_rate ? 'amber' : 'emerald'}>
                    {m?.fx_rate_source === 'weighted_payout' ? '实付汇率' : '暂估汇率'}
                  </Badge>
                </div>
                <span className="font-mono-num font-medium text-[#18181B]">
                  {m?.fx_rate_used ? `1 CNY = ${m.fx_rate_used} ${m.platform_accrual?.currency ?? 'RUB'}` : '缺失'}
                </span>
              </div>
              <div className="flex items-center justify-between py-3 bg-[#FDFCFA] -mx-5 px-5">
                <span className="font-medium text-[#18181B]">= 折合人民币</span>
                <span className="font-mono-num text-sm font-semibold text-[#18181B]">
                  {formatMoney(m?.net_accrual_cny)}
                </span>
              </div>
              <div className="flex items-center justify-between py-3">
                <div className="flex items-center gap-2">
                  <span className="text-[#57534E]">− 货品成本</span>
                  <Badge tone={m && m.pending_cost_entries > 0 ? 'amber' : 'emerald'}>
                    {m && m.pending_cost_entries > 0
                      ? `缺 ${m.pending_cost_entries} 条`
                      : `已锁定 ${m?.locked_cogs_entries ?? 0} 条`}
                  </Badge>
                </div>
                <span className="font-mono-num font-semibold text-[#57534E]">
                  {formatMoney(m?.accounted_cogs_cny)}
                </span>
              </div>
              <div className="flex items-center justify-between py-4 bg-[#FAF9F6] -mx-5 px-5">
                <span className="text-sm font-semibold text-[#18181B]">= 本月净利润</span>
                <span className="font-mono-num text-xl font-semibold text-[#18181B]">
                  {formatMoney(m?.settlement_net_profit_cny)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-4 py-3 text-[11px] text-[#8C877E]">
                <span>
                  实到回款：
                  <strong className="ml-1 font-mono-num text-emerald-700">{formatMoney(m?.confirmed_payout_cny)}</strong>
                </span>
                <span>
                  回款差额：
                  <strong className="ml-1 font-mono-num text-[#57534E]">{formatMoney(m?.fx_payout_diff_cny)}</strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EFECE6] bg-[#FAF9F6] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={() => goToStep('3')}>
                  <ArrowLeft className="h-3.5 w-3.5" />
                  上一步
                </Button>
                <a href={exportUrl} download>
                  <Button variant="secondary">
                    <Download className="h-3.5 w-3.5" />
                    导出 Excel
                  </Button>
                </a>
              </div>

              <div className="flex items-center gap-2">
                {canWrite && storeId && !m?.is_locked ? (
                  <Popconfirm
                    title={`确认关账 ${periodMonth}？`}
                    description={
                      closeRisks.length > 0
                        ? `${closeRisks.join('；')}，确认继续关账？`
                        : '关账后将锁定本月数据，如需修改需管理员解锁。'
                    }
                    onConfirm={() => lockMutation.mutate(true)}
                  >
                    <Button disabled={lockMutation.isPending}>
                      <Lock className="h-3.5 w-3.5" />
                      月度关账
                    </Button>
                  </Popconfirm>
                ) : null}
                {m?.is_locked ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    已关账
                  </span>
                ) : null}
                {isAdmin && storeId && m?.is_locked ? (
                  <Popconfirm title={`确认解锁 ${periodMonth}？`} onConfirm={() => lockMutation.mutate(false)}>
                    <Button variant="secondary" disabled={lockMutation.isPending}>
                      <Unlock className="h-3.5 w-3.5" />
                      反结账
                    </Button>
                  </Popconfirm>
                ) : null}
              </div>
            </div>
          </Card>

          {/* Collapsible Advanced Reconciliation Reference */}
          <Card className="overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvancedRef((prev) => !prev)}
              className="flex w-full items-center justify-between bg-[#FAF9F6] px-5 py-3 text-left text-xs font-medium text-[#57534E] hover:text-[#18181B] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                {showAdvancedRef ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                更多对账数据
              </span>
            </button>

            {showAdvancedRef ? (
              <div className="space-y-4 border-t border-[#EFECE6] p-4">
                {/* Cash-flow statements reference */}
                {(m?.statements ?? []).length > 0 ? (
                  <div className="overflow-hidden rounded-lg border border-[#EFECE6]">
                    <div className="border-b border-[#EFECE6] bg-[#FAF9F6] px-4 py-2 text-xs font-semibold text-[#18181B]">
                      现金流账单
                    </div>
                    <div className="divide-y divide-[#EFECE6]">
                      {(m?.statements ?? []).map((st) => (
                        <div key={st.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                          <div>
                            <span className="font-semibold text-[#18181B]">{st.store_name}</span>
                            <span className="ml-2 font-mono-num text-[#8C877E]">
                              {st.period_begin} ~ {st.period_end} ({st.currency})
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-4 font-mono-num text-[#57534E]">
                            <span>期初 {formatCurrency(st.begin_balance, st.currency)}</span>
                            <span>应计 {formatCurrency(st.accrued_amount, st.currency)}</span>
                            <span>划款 {formatCurrency(st.payout_amount, st.currency)}</span>
                            <span>期末 {formatCurrency(st.end_balance, st.currency)}</span>
                            <Badge tone={st.is_balanced ? 'emerald' : 'neutral'}>
                              {st.is_balanced ? '平账' : '有调节项'}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Realization same-scope diff reference */}
                {m?.realization_diff ? (
                  <div className="overflow-hidden rounded-lg border border-[#EFECE6]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE6] bg-[#FAF9F6] px-4 py-2 text-xs font-semibold text-[#18181B]">
                      <span>官方月报核对</span>
                      <Badge tone="neutral">
                        差额 {formatCurrency(m.realization_diff.diff_amount, m.realization_diff.currency)} · {m.realization_diff.report_line_count} 行
                      </Badge>
                    </div>
                    <div className="grid grid-cols-1 divide-y divide-[#EFECE6] sm:grid-cols-3 sm:divide-x sm:divide-y-0 px-4 py-3 text-xs">
                      <div className="py-1 sm:pr-4">
                        <div className="text-[11px] text-[#8C877E]">官方月报</div>
                        <div className="mt-0.5 font-mono-num text-sm font-semibold text-[#18181B]">
                          {formatCurrency(m.realization_diff.realization_net_total, m.realization_diff.currency)}
                        </div>
                      </div>
                      <div className="py-1 sm:px-4">
                        <div className="text-[11px] text-[#8C877E]">系统销售减佣金</div>
                        <div className="mt-0.5 font-mono-num text-sm font-semibold text-[#57534E]">
                          {formatCurrency(m.realization_diff.accrual_order_net_total, m.realization_diff.currency)}
                        </div>
                      </div>
                      <div className="py-1 sm:pl-4">
                        <div className="text-[11px] text-[#8C877E]">差额</div>
                        <div className="mt-0.5 font-mono-num text-sm font-semibold text-[#18181B]">
                          {formatCurrency(m.realization_diff.diff_amount, m.realization_diff.currency)}
                        </div>
                      </div>
                    </div>
                    {(m.realization_diff.top_diffs ?? []).length > 0 ? (
                      <div className="border-t border-[#EFECE6] bg-[#FDFCFA] px-4 py-2.5">
                        <div className="mb-1.5 text-[11px] font-medium text-[#8C877E]">
                          主要差异包裹（Top {m.realization_diff.top_diffs?.length}）
                        </div>
                        <div className="divide-y divide-[#EFECE6] text-[11px]">
                          {m.realization_diff.top_diffs?.map((td) => (
                            <div key={td.posting_number} className="flex flex-wrap items-center justify-between gap-2 py-1">
                              <span className="font-mono-num font-medium text-[#18181B]">{td.posting_number}</span>
                              <div className="flex items-center gap-4 font-mono-num text-[#57534E]">
                                <span>月报 {formatCurrency(td.realization_net, m.realization_diff!.currency)}</span>
                                <span>应计 {formatCurrency(td.accrual_net, m.realization_diff!.currency)}</span>
                                <span className="font-medium text-[#18181B]">
                                  差 {formatCurrency(td.diff_amount, m.realization_diff!.currency)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {(m?.statements ?? []).length === 0 && !m?.realization_diff ? (
                  <div className="text-xs text-[#8C877E]">暂无现金流账单或正式月报参考数据</div>
                ) : null}
              </div>
            ) : null}
          </Card>
        </div>
      ) : null}

      {/* Create Payout Modal */}
      <Modal open={payoutModal} title="登记实际平台回款" onClose={() => setPayoutModal(false)} widthClass="max-w-md">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            createPayoutMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-[#57534E]">所属店铺</label>
            <Select className="w-full" value={payoutStoreId} onChange={(e) => setPayoutStoreId(e.target.value)} required>
              <option value="">请选择店铺</option>
              {(storesQuery.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#57534E]">实际划款日</label>
              <Input type="date" value={payoutDate} onChange={(e) => setPayoutDate(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#57534E]">原币种</label>
              <Select className="w-full" value={payoutCurr} onChange={(e) => setPayoutCurr(e.target.value)}>
                <option value="RUB">RUB</option>
                <option value="CNY">CNY</option>
                <option value="USD">USD</option>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#57534E]">划款原币金额</label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={payoutOrig}
                onChange={(e) => setPayoutOrig(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#57534E]">实际到账 CNY（可稍后填）</label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={payoutCny}
                onChange={(e) => setPayoutCny(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#57534E]">归属账期月（用于计算该月加权实付汇率）</label>
            <Input
              type="month"
              value={payoutSettleMonth || payoutDate.slice(0, 7)}
              onChange={(e) => setPayoutSettleMonth(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full" disabled={createPayoutMutation.isPending}>
            保存回款记录
          </Button>
        </form>
      </Modal>

      {/* Confirm CNY Modal */}
      <Modal
        open={Boolean(confirmModal)}
        title="确认实际到账人民币 (CNY)"
        subtitle={
          confirmModal
            ? `划款原币：${formatCurrency(confirmModal.amountOriginal, confirmModal.currency)} (${confirmModal.currency})`
            : undefined
        }
        onClose={() => setConfirmModal(null)}
        widthClass="max-w-sm"
      >
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            confirmPayoutMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-[#57534E]">实际到账人民币 (CNY)</label>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              value={confirmCnyVal}
              onChange={(e) => setConfirmCnyVal(e.target.value)}
              autoFocus
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#57534E]">归属账期月（跨月尾款可改归属上月）</label>
            <Input
              type="month"
              value={confirmSettleMonth}
              onChange={(e) => setConfirmSettleMonth(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full" disabled={confirmPayoutMutation.isPending}>
            确认保存
          </Button>
        </form>
      </Modal>
    </PageLayout>
  );
}
