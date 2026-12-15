import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatePicker, Select as AntSelect } from 'antd';
import dayjs from 'dayjs';
import { Download } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import { useStoreSelection } from '@/shared/hooks/useStores';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { cn, formatCurrency, formatMoney } from '@/shared/utils/cn';
import { AccrualStepPanel, PayoutsStepPanel } from './components/AccrualAndPayoutsTabs';
import { CloseStepPanel, CogsStepPanel } from './components/CogsAndCloseTabs';
import { ConfirmCnyModal, CreatePayoutModal } from './components/PayoutModals';
import { SettlementSummaryCard } from './components/SettlementSummaryCard';

type StepKey = '1' | '2' | '3' | '4';

export function SettlementPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();
  const { stores, storeId, setStoreId, storeOptions } = useStoreSelection();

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

  const [cogsSearch, setCogsSearch] = useState('');
  const [cogsStatus, setCogsStatus] = useState<'all' | 'pending_cost' | 'locked'>('all');
  const [cogsPage, setCogsPage] = useState(1);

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
      const targetStoreId = storeId || stores[0]?.id;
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

  const hasAccrualData =
    Number(m?.platform_accrual?.net_total ?? 0) !== 0 ||
    Number(m?.platform_accrual?.sales_and_returns ?? 0) !== 0 ||
    Number(m?.platform_accrual?.total_fees ?? 0) !== 0;
  const pendingPayoutCount = payouts.filter((p) => !p.confirmed_cny).length;
  const confirmedPayoutCount = payouts.filter((p) => Boolean(p.confirmed_cny)).length;
  const payoutsReady = payouts.length > 0 && pendingPayoutCount === 0 && !m?.is_estimated_rate;
  const cogsReady =
    Boolean(m) && (m?.pending_cost_entries ?? 0) === 0 && ((m?.total_cogs_entries ?? 0) > 0 || !hasAccrualData);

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

  const goToStep = (nextStep: StepKey) => set({ step: nextStep, tab: '' });

  const stepTabs: Array<{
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
      summary:
        hasAccrualData && m?.platform_accrual
          ? formatCurrency(m.platform_accrual.net_total, m.platform_accrual.currency)
          : '待同步',
    },
    {
      key: '2',
      title: '2. 实际回款',
      tone: payoutsReady ? 'emerald' : 'amber',
      badgeText: payoutsReady ? '已确认' : pendingPayoutCount > 0 ? `待填 ${pendingPayoutCount} 笔` : '待导入',
      summary:
        payouts.length > 0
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
  if (m && m.pending_cost_entries > 0) closeRisks.push(`尚有 ${m.pending_cost_entries} 条 COGS 缺成本`);
  if (m?.is_estimated_rate) closeRisks.push('当前仍使用暂估参考汇率（尚未确认本月实付回款）');

  const goMissingCosts = () => navigate(`/costs?missing_only=true${storeId ? `&store_id=${storeId}` : ''}`);

  return (
    <PageLayout
      title="平台结算"
      actions={
        <>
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
            style={{ minWidth: 172 }}
            optionFilterProp="label"
            options={storeOptions}
          />
          <a href={exportUrl} download>
            <Button variant="secondary">
              <Download className="h-3.5 w-3.5" />
              导出 Excel
            </Button>
          </a>
        </>
      }
    >
      {notice ? <NoticeBanner tone={notice.tone}>{notice.text}</NoticeBanner> : null}

      <SettlementSummaryCard data={m} onGoMissingCosts={goMissingCosts} />

      {/* Lightweight Unified 4-Step Track */}
      <div className="grid grid-cols-1 gap-1 rounded-lg border border-border bg-muted p-1 sm:grid-cols-2 lg:grid-cols-4">
        {stepTabs.map((st) => {
          const isActive = activeStep === st.key;
          return (
            <button
              key={st.key}
              type="button"
              onClick={() => goToStep(st.key)}
              className={cn(
                'flex flex-col justify-between rounded-md px-3.5 py-2.5 text-left transition-all cursor-pointer',
                isActive
                  ? 'bg-background shadow-2xs ring-1 ring-border'
                  : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
              )}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className={cn('text-[13px] font-semibold', isActive ? 'text-foreground' : 'text-muted-foreground')}>
                  {st.title}
                </span>
                <Badge tone={st.tone}>{st.badgeText}</Badge>
              </div>
              <div className="mt-1.5 truncate font-mono-num text-xs text-muted-foreground">{st.summary}</div>
            </button>
          );
        })}
      </div>

      {activeStep === '1' ? (
        <AccrualStepPanel
          data={m}
          canWrite={canWrite}
          storeId={storeId}
          syncing={platformSyncMutation.isPending}
          onSync={() => platformSyncMutation.mutate()}
          onNext={() => goToStep('2')}
        />
      ) : null}

      {activeStep === '2' ? (
        <PayoutsStepPanel
          payouts={payouts}
          canWrite={canWrite}
          storeId={storeId}
          importing={importXlsxMutation.isPending}
          onImportFile={(file) => importXlsxMutation.mutate(file)}
          onOpenCreate={() => {
            setPayoutStoreId(storeId || stores[0]?.id || '');
            setPayoutSettleMonth(periodMonth);
            setPayoutModal(true);
          }}
          onOpenConfirm={(p) => {
            setConfirmModal({
              id: p.id,
              amountOriginal: p.amount_original,
              currency: p.currency,
              settlementMonth: p.settlement_month || p.payout_date.slice(0, 7),
            });
            setConfirmCnyVal(p.confirmed_cny || '');
            setConfirmSettleMonth(p.settlement_month || p.payout_date.slice(0, 7));
          }}
          onPrev={() => goToStep('1')}
          onNext={() => goToStep('3')}
        />
      ) : null}

      {activeStep === '3' ? (
        <CogsStepPanel
          data={m}
          items={cogsQuery.data?.items ?? []}
          total={cogsQuery.data?.total ?? 0}
          page={cogsPage}
          loading={cogsQuery.isLoading}
          search={cogsSearch}
          status={cogsStatus}
          canWrite={canWrite}
          storeId={storeId}
          syncing={cogsSyncMutation.isPending}
          onSearchChange={(val) => {
            setCogsSearch(val);
            setCogsPage(1);
          }}
          onStatusChange={(val) => {
            setCogsStatus(val);
            setCogsPage(1);
          }}
          onPageChange={(p) => setCogsPage(p)}
          onSyncCogs={() => cogsSyncMutation.mutate()}
          onGoMissingCosts={goMissingCosts}
          onGoSkuCost={(sid, sku) =>
            navigate(`/costs?store_id=${encodeURIComponent(sid)}&sku=${encodeURIComponent(sku)}`)
          }
          onPrev={() => goToStep('2')}
          onNext={() => goToStep('4')}
        />
      ) : null}

      {activeStep === '4' ? (
        <CloseStepPanel
          periodMonth={periodMonth}
          data={m}
          exportUrl={exportUrl}
          canWrite={canWrite}
          isAdmin={isAdmin}
          storeId={storeId}
          locking={lockMutation.isPending}
          closeRisks={closeRisks}
          onLock={() => lockMutation.mutate(true)}
          onUnlock={() => lockMutation.mutate(false)}
          onPrev={() => goToStep('3')}
        />
      ) : null}

      <CreatePayoutModal
        open={payoutModal}
        stores={stores}
        storeId={payoutStoreId}
        date={payoutDate}
        currency={payoutCurr}
        amountOriginal={payoutOrig}
        amountCny={payoutCny}
        settlementMonth={payoutSettleMonth}
        submitting={createPayoutMutation.isPending}
        onStoreChange={setPayoutStoreId}
        onDateChange={setPayoutDate}
        onCurrencyChange={setPayoutCurr}
        onAmountOriginalChange={setPayoutOrig}
        onAmountCnyChange={setPayoutCny}
        onSettlementMonthChange={setPayoutSettleMonth}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createPayoutMutation.mutate();
        }}
        onClose={() => setPayoutModal(false)}
      />

      <ConfirmCnyModal
        target={confirmModal}
        cnyVal={confirmCnyVal}
        settlementMonth={confirmSettleMonth}
        submitting={confirmPayoutMutation.isPending}
        onCnyChange={setConfirmCnyVal}
        onSettlementMonthChange={setConfirmSettleMonth}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          confirmPayoutMutation.mutate();
        }}
        onClose={() => setConfirmModal(null)}
      />
    </PageLayout>
  );
}
