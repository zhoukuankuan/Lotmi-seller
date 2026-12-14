import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatePicker, Popconfirm, Segmented, Select as AntSelect } from 'antd';
import dayjs from 'dayjs';
import { ArrowUpRight, Download, Lock, Plus, RefreshCw, Unlock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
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
import { formatMoney } from '@/shared/utils/cn';

export function SettlementPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();

  const periodMonth = get('month', dayjs().format('YYYY-MM'));
  const viewTab = get('tab', 'pnl') as 'pnl' | 'payouts';

  const [notice, setNotice] = useState<{ tone: 'emerald' | 'rose' | 'neutral'; text: string } | null>(null);
  const [payoutModal, setPayoutModal] = useState(false);
  const [payoutDate, setPayoutDate] = useState(dayjs().format('YYYY-MM-DD'));
  const [payoutCurr, setPayoutCurr] = useState('RUB');
  const [payoutOrig, setPayoutOrig] = useState('');
  const [payoutCny, setPayoutCny] = useState('');
  const [payoutStoreId, setPayoutStoreId] = useState('');

  const [confirmModal, setConfirmModal] = useState<{ id: string; amountOriginal: string; currency: string } | null>(
    null,
  );
  const [confirmCnyVal, setConfirmCnyVal] = useState('');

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

  const cogsSyncMutation = useMutation({
    mutationFn: async () => {
      if (!storeId) throw new Error('请先选择具体店铺再生成 COGS 凭证');
      const { data, error } = await apiClient.POST('/api/settlement/cogs/sync', {
        body: { store_id: storeId, period_month: periodMonth },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (res: any) => {
      setNotice({
        tone: res.skipped_locked ? 'rose' : 'emerald',
        text: res.skipped_locked
          ? '该月份已关账锁定，禁止改写历史 COGS 凭证。'
          : `COGS 凭证已刷新：新增 ${res.created} 条，更新 ${res.updated} 条。`,
      });
      void qc.invalidateQueries({ queryKey: ['settlement-monthly'] });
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
        body: { confirmed_cny: confirmCnyVal.trim() },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setConfirmModal(null);
      setConfirmCnyVal('');
      setNotice({ tone: 'emerald', text: '实际到账 CNY 已确认，本月加权实付汇率已更新。' });
      void qc.invalidateQueries({ queryKey: ['settlement-payouts'] });
      void qc.invalidateQueries({ queryKey: ['settlement-monthly'] });
    },
    onError: (err) => setNotice({ tone: 'rose', text: extractErrorMessage(err) }),
  });

  const m = monthlyQuery.data;
  const exportUrl = `/api/settlement/export.xlsx?period_month=${encodeURIComponent(periodMonth)}${storeId ? `&store_id=${encodeURIComponent(storeId)}` : ''}`;

  return (
    <PageLayout
      title="财务结算中心"
      subtitle="三层解耦对账 · 期间加权实付汇率（无回款降级参考汇率标暂估）· 独立 COGS 凭证与月度关账锁"
      actions={
        <>
          {canWrite && storeId ? (
            <Button
              variant="secondary"
              onClick={() => cogsSyncMutation.mutate()}
              disabled={cogsSyncMutation.isPending || m?.is_locked}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${cogsSyncMutation.isPending ? 'animate-spin' : ''}`} />
              刷新 COGS 凭证
            </Button>
          ) : null}
          {canWrite && storeId && !m?.is_locked ? (
            <Popconfirm
              title={`确认关账封存 ${periodMonth}？`}
              description="关账后将禁止改写本月 COGS 凭证与历史快照，后续如需修改须由管理员反结账。"
              onConfirm={() => lockMutation.mutate(true)}
            >
              <Button variant="secondary">
                <Lock className="h-3.5 w-3.5" />
                月度关账
              </Button>
            </Popconfirm>
          ) : null}
          {isAdmin && storeId && m?.is_locked ? (
            <Popconfirm title={`确认反结账解锁 ${periodMonth}？`} onConfirm={() => lockMutation.mutate(false)}>
              <Button variant="secondary">
                <Unlock className="h-3.5 w-3.5" />
                反结账解锁
              </Button>
            </Popconfirm>
          ) : null}
          <a href={exportUrl} download>
            <Button variant="secondary">
              <Download className="h-3.5 w-3.5" />
              导出三表 Excel
            </Button>
          </a>
        </>
      }
    >
      {notice ? <NoticeBanner tone={notice.tone}>{notice.text}</NoticeBanner> : null}

      <FilterBar className="justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <DatePicker
            picker="month"
            allowClear={false}
            value={dayjs(periodMonth, 'YYYY-MM')}
            onChange={(d) => {
              if (d) set({ month: d.format('YYYY-MM') });
            }}
          />
          <AntSelect
            showSearch
            allowClear
            placeholder="全部店铺"
            value={storeId || undefined}
            onChange={(v) => setStoreId(v || '')}
            style={{ minWidth: 170 }}
            optionFilterProp="label"
            options={(storesQuery.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
          />
          <Segmented
            value={viewTab}
            onChange={(v) => set({ tab: String(v) })}
            options={[
              { label: '账期损益与 COGS', value: 'pnl' },
              { label: '实际回款核对', value: 'payouts' },
            ]}
          />
        </div>
        {canWrite ? (
          <Button
            size="sm"
            onClick={() => {
              setPayoutStoreId(storeId || storesQuery.data?.[0]?.id || '');
              setPayoutModal(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            登记实际回款
          </Button>
        ) : null}
      </FilterBar>

      {/* Settlement Executive Ribbon */}
      <Card className="p-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[#8C877E]">
                已核算平台结算净利 (CNY)
              </span>
              {m?.is_locked ? <Badge tone="emerald">已关账封存</Badge> : <Badge tone="neutral">未关账</Badge>}
              <Badge tone={m && m.pending_cost_entries > 0 ? 'amber' : 'emerald'}>
                COGS 覆盖 {m?.order_coverage_pct ?? '100.0'}% · 销售额覆盖 {m?.sales_coverage_pct ?? '100.0'}%
              </Badge>
              <Badge tone={m?.is_estimated_rate ? 'amber' : 'emerald'}>
                {m?.fx_rate_source === 'weighted_payout'
                  ? `加权实付汇率 1:${m.fx_rate_used}`
                  : m?.fx_rate_used
                    ? `暂估参考汇率 1:${m.fx_rate_used}`
                    : '缺失汇率'}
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
                  {m.pending_cost_entries} 条待补成本（涉及销售额 {formatMoney(m.pending_cost_sales_cny)}）→
                </button>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-5 sm:grid-cols-4 border-t border-[#EFECE6] pt-4 lg:border-t-0 lg:pt-0">
            <div className="lg:text-right">
              <div className="text-[11px] text-[#8C877E]">应计净额 (CNY)</div>
              <div className="mt-1 font-mono-num text-sm font-semibold text-[#18181B]">
                {formatMoney(m?.net_accrual_cny)}
              </div>
            </div>
            <div className="lg:text-right">
              <div className="text-[11px] text-[#8C877E]">已核算 COGS</div>
              <div className="mt-1 font-mono-num text-sm font-semibold text-[#57534E]">
                {formatMoney(m?.accounted_cogs_cny)}
              </div>
            </div>
            <div className="lg:text-right">
              <div className="text-[11px] text-[#8C877E]">本月实到回款</div>
              <div className="mt-1 font-mono-num text-sm font-semibold text-emerald-700">
                {formatMoney(m?.confirmed_payout_cny)}
              </div>
            </div>
            <div className="lg:text-right">
              <div className="text-[11px] text-[#8C877E]">汇兑/实付差额</div>
              <div className="mt-1 font-mono-num text-sm font-semibold text-[#57534E]">
                {formatMoney(m?.fx_payout_diff_cny)}
              </div>
            </div>
          </div>
        </div>
      </Card>

      {viewTab === 'pnl' ? (
        <div className="space-y-4">
          {/* Cash-flow statement identity checks */}
          {(m?.statements ?? []).length > 0 ? (
            <Card className="overflow-hidden">
              <div className="border-b border-[#EFECE6] bg-[#FAF9F6] px-4 py-2.5 text-xs font-semibold text-[#18181B]">
                现金流账单恒等式校验（期初 + 应计 − 划款 = 期末）
              </div>
              <div className="divide-y divide-[#EFECE6]">
                {(m?.statements ?? []).map((st) => (
                  <div key={st.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                    <div>
                      <span className="font-semibold text-[#18181B]">{st.store_name}</span>
                      <span className="ml-2 font-mono-num text-[#8C877E]">
                        {st.period_begin} ~ {st.period_end} ({st.currency})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 font-mono-num">
                      <span>期初 {st.begin_balance}</span>
                      <span>应计 {st.accrued_amount}</span>
                      <span>划款 {st.payout_amount}</span>
                      <span>期末 {st.end_balance}</span>
                      <Badge tone={st.is_balanced ? 'emerald' : 'amber'}>
                        {st.is_balanced ? '恒等平账' : `差异 ${st.reconciliation_diff}`}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          {/* Independent COGS Vouchers */}
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#EFECE6] bg-[#FAF9F6] px-4 py-2.5 text-xs font-semibold text-[#18181B]">
              <span>独立 COGS 成本凭证 ({m?.total_cogs_entries ?? 0} 条)</span>
              <span className="text-[11px] font-normal text-[#8C877E]">正向销售锁定发货日成本 · 退货当月负向冲回</span>
            </div>
            <div className="divide-y divide-[#EFECE6]">
              {(m?.cogs_entries ?? []).length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[#8C877E]">
                  本月暂无 COGS 凭证。请先同步应计流水并选择具体店铺点击「刷新 COGS 凭证」。
                </div>
              ) : (
                (m?.cogs_entries ?? []).map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num font-semibold text-[#18181B]">{c.posting_number}</span>
                      <span className="font-mono-num text-[#57534E]">SKU: {c.sku}</span>
                      <Badge tone={c.entry_kind === 'return_reversal' ? 'rose' : 'neutral'}>
                        {c.entry_kind === 'return_reversal' ? '退货冲回' : '销售结转'} ({c.quantity_signed > 0 ? `+${c.quantity_signed}` : c.quantity_signed})
                      </Badge>
                    </div>
                    <div className="flex items-center gap-3 font-mono-num">
                      <span>{c.total_cost_cny !== null ? formatMoney(c.total_cost_cny) : '缺成本'}</span>
                      {c.status === 'pending_cost' ? (
                        <button
                          type="button"
                          onClick={() => navigate(`/costs?store_id=${encodeURIComponent(c.store_id)}&sku=${encodeURIComponent(c.sku)}`)}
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
          </Card>
        </div>
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-[#EFECE6] bg-[#FAF9F6] px-4 py-2.5 text-xs font-semibold text-[#18181B]">
            本月实际回款核对（财务仅需确认实际到账 CNY）
          </div>
          <div className="divide-y divide-[#EFECE6]">
            {(payoutsQuery.data ?? []).length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-[#8C877E]">本月暂无回款记录，可点击右上角「登记实际回款」。</div>
            ) : (
              (payoutsQuery.data ?? []).map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num font-semibold text-[#18181B]">{p.payout_date}</span>
                      <span className="font-medium text-[#57534E]">{p.store_name}</span>
                      <Badge tone={p.confirmed_cny ? 'emerald' : 'amber'}>
                        {p.confirmed_cny ? '已确认到账' : '待填 CNY'}
                      </Badge>
                    </div>
                    <div className="mt-0.5 font-mono-num text-[11px] text-[#8C877E]">
                      原币 {p.amount_original} {p.currency}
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
                          setConfirmModal({ id: p.id, amountOriginal: p.amount_original, currency: p.currency });
                          setConfirmCnyVal(p.confirmed_cny || '');
                        }}
                      >
                        {p.confirmed_cny ? '修改 CNY' : '确认 CNY'}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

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
              <Input type="number" step="0.01" min="0.01" value={payoutOrig} onChange={(e) => setPayoutOrig(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#57534E]">实际到账 CNY（可稍后填）</label>
              <Input type="number" step="0.01" min="0.01" value={payoutCny} onChange={(e) => setPayoutCny(e.target.value)} />
            </div>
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
        subtitle={confirmModal ? `原币金额：${confirmModal.amountOriginal} ${confirmModal.currency}` : undefined}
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
