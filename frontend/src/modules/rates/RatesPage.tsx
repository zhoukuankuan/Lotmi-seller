import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { DatePicker, Select as AntSelect } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { Plus, RefreshCw, RotateCcw, Upload } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { useUrlFilters } from '@/shared/hooks/useUrlFilters';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Input, Select } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';
import { FilterBar, NoticeBanner, PageLayout } from '@/shared/ui/PageLayout';
import { Tabs } from '@/shared/ui/Tabs';

type RateRow = components['schemas']['RateResponse'];
type PurposeFilter = '' | 'GOODS' | 'SERVICES' | 'PAYOUT';

const { RangePicker } = DatePicker;

const CBR_DATE_PRESETS: { label: string; value: [Dayjs, Dayjs] }[] = [
  { label: '近 30 天', value: [dayjs().subtract(29, 'day'), dayjs()] },
  { label: '近 90 天', value: [dayjs().subtract(89, 'day'), dayjs()] },
  { label: '今年以来', value: [dayjs().startOf('year'), dayjs()] },
  { label: '近 1 年', value: [dayjs().subtract(364, 'day'), dayjs()] },
];

export function RatesPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const qc = useQueryClient();
  const { get, set } = useUrlFilters();

  const rawPurpose = get('purpose');
  const purpose: PurposeFilter =
    rawPurpose === 'GOODS' || rawPurpose === 'SERVICES' || rawPurpose === 'PAYOUT' ? rawPurpose : '';
  const filterCurrency = get('currency');
  const dateFrom = get('date_from');
  const dateTo = get('date_to');
  const page = Number(get('page', '1')) || 1;

  const [manualOpen, setManualOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [cbrOpen, setCbrOpen] = useState(false);
  const [rateDate, setRateDate] = useState(dayjs().format('YYYY-MM-DD'));
  const [currency, setCurrency] = useState('CNY');
  const [ratePurpose, setRatePurpose] = useState<'GOODS' | 'SERVICES' | 'PAYOUT'>('GOODS');
  const [rateVal, setRateVal] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importMode, setImportMode] = useState('BOTH');
  const [cbrCurrency, setCbrCurrency] = useState('CNY');
  const [cbrMode, setCbrMode] = useState('BOTH');
  const [cbrRange, setCbrRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [cbrOverwrite, setCbrOverwrite] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'neutral' | 'emerald' | 'rose'; text: string } | null>(null);

  const ratesQuery = useQuery({
    queryKey: ['exchange-rates', purpose, filterCurrency, dateFrom, dateTo, page],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/exchange-rates', {
        params: {
          query: {
            purpose: (purpose || undefined) as components['schemas']['RatePurpose'] | undefined,
            currency: filterCurrency || undefined,
            date_from: dateFrom || undefined,
            date_to: dateTo || undefined,
            page,
            page_size: 30,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST('/api/exchange-rates', {
        body: { rate_date: rateDate, currency: currency.toUpperCase(), purpose: ratePurpose, rate_to_rub: rateVal },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      setManualOpen(false);
      setRateVal('');
      setFeedback({ tone: 'emerald', text: '汇率已保存。' });
      void qc.invalidateQueries({ queryKey: ['exchange-rates'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setFeedback({ tone: 'rose', text: extractErrorMessage(err, '保存汇率失败') });
    },
  });

  const cbrSyncMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await apiClient.POST('/api/exchange-rates/sync-cbr', {
        body: {
          currency: cbrCurrency,
          purpose_mode: cbrMode,
          date_from: cbrRange?.[0] ? cbrRange[0].format('YYYY-MM-DD') : null,
          date_to: cbrRange?.[1] ? cbrRange[1].format('YYYY-MM-DD') : null,
          overwrite_manual: cbrOverwrite,
          recompute_orders: true,
        },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (res) => {
      setCbrOpen(false);
      setFeedback({
        tone: 'emerald',
        text: `俄罗斯央行 (CBR) ${res.currency} 同步完成（${res.date_from} ~ ${res.date_to}，拉取 ${res.fetched_days} 个交易日）：新增 ${res.inserted} 条，更新 ${res.updated} 条，保留手工/导入跳过 ${res.skipped} 条；已触发重算 ${res.orders_recomputed} 笔订单。`,
      });
      void qc.invalidateQueries({ queryKey: ['exchange-rates'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => {
      setFeedback({ tone: 'rose', text: extractErrorMessage(err, 'CBR 汇率同步失败') });
    },
  });

  const handleImport = async (e: FormEvent) => {
    e.preventDefault();
    if (!importFile) return;
    const fd = new FormData();
    fd.append('file', importFile);
    fd.append('currency', currency.toUpperCase());
    fd.append('purpose_mode', importMode);
    const resp = await fetch('/api/exchange-rates/import', { method: 'POST', body: fd, credentials: 'include' });
    const json = await resp.json();
    if (!resp.ok) {
      setFeedback({ tone: 'rose', text: extractErrorMessage(json, '导入失败') });
      return;
    }
    setImportOpen(false);
    setImportFile(null);
    setFeedback({ tone: 'emerald', text: `导入完成：新增 ${json.inserted} 条，更新 ${json.updated} 条。` });
    void qc.invalidateQueries({ queryKey: ['exchange-rates'] });
    void qc.invalidateQueries({ queryKey: ['orders'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const columns = useMemo<ColumnDef<RateRow>[]>(
    () => [
      {
        header: '汇率日期',
        accessorKey: 'rate_date',
        cell: ({ getValue }) => <span className="font-mono-num text-[13px] font-medium">{String(getValue())}</span>,
      },
      { header: '币种', accessorKey: 'currency' },
      {
        header: '用途',
        cell: ({ row }) => (
          <Badge tone={row.original.purpose === 'GOODS' ? 'blue' : row.original.purpose === 'SERVICES' ? 'amber' : 'emerald'}>
            {row.original.purpose}
          </Badge>
        ),
      },
      {
        header: () => <div className="text-right">汇率 (1 币种 = ? RUB)</div>,
        id: 'rate_to_rub',
        cell: ({ row }) => (
          <div className="text-right font-mono-num font-semibold text-foreground">{row.original.rate_to_rub}</div>
        ),
      },
      {
        header: '来源',
        accessorKey: 'source',
        cell: ({ row }) => {
          const src = row.original.source;
          if (src === 'cbr_auto') return <Badge tone="neutral">俄罗斯央行 (CBR)</Badge>;
          if (src === 'import') return <Badge tone="blue">表格导入</Badge>;
          if (src === 'manual') return <Badge tone="emerald">手工录入</Badge>;
          return <span className="text-xs text-muted-foreground">{src}</span>;
        },
      },
    ],
    [],
  );

  const rangeVal: [Dayjs, Dayjs] | null = dateFrom && dateTo ? [dayjs(dateFrom), dayjs(dateTo)] : null;
  const hasFilters = Boolean(purpose || filterCurrency || dateFrom || dateTo);

  return (
    <PageLayout
      title="汇率管理"
      actions={
        canWrite ? (
          <>
            <Button variant="secondary" onClick={() => setImportOpen(true)}>
              <Upload className="h-3.5 w-3.5" />
              导入汇率
            </Button>
            <Button variant="secondary" onClick={() => setManualOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              手动录入
            </Button>
            <Button onClick={() => setCbrOpen(true)}>
              <RefreshCw className="h-3.5 w-3.5" />
              同步央行汇率
            </Button>
          </>
        ) : null
      }
    >
      {feedback ? <NoticeBanner tone={feedback.tone}>{feedback.text}</NoticeBanner> : null}

      <FilterBar className="justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={purpose}
            onChange={(v) => set({ purpose: v || null })}
            options={[
              { label: '全部用途', value: '' },
              { label: 'GOODS', value: 'GOODS' },
              { label: 'SERVICES', value: 'SERVICES' },
              { label: 'PAYOUT', value: 'PAYOUT' },
            ]}
          />

          <div className="h-5 w-px bg-border hidden sm:block" />

          <AntSelect
            placeholder="全部币种"
            value={filterCurrency}
            onChange={(v) => set({ currency: v || null })}
            style={{ width: 120 }}
            options={[
              { value: '', label: '全部币种' },
              { value: 'CNY', label: 'CNY' },
              { value: 'USD', label: 'USD' },
              { value: 'EUR', label: 'EUR' },
              { value: 'KZT', label: 'KZT' },
            ]}
          />

          <RangePicker
            presets={CBR_DATE_PRESETS}
            value={rangeVal}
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
            onClick={() => set({ purpose: null, currency: null, date_from: null, date_to: null })}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置
          </Button>
        ) : null}
      </FilterBar>

      <DataTable
        columns={columns}
        data={ratesQuery.data?.items ?? []}
        loading={ratesQuery.isLoading}
        emptyText="尚未录入汇率记录。"
        page={ratesQuery.data?.page ?? page}
        pageSize={ratesQuery.data?.page_size ?? 30}
        total={ratesQuery.data?.total ?? 0}
        onPageChange={(p) => set({ page: String(p) })}
      />

      <Modal open={manualOpen} title="手动录入" onClose={() => setManualOpen(false)} widthClass="max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">汇率日期</label>
            <Input type="date" value={rateDate} onChange={(e) => setRateDate(e.target.value)} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">币种 (3位代码)</label>
              <Input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} required />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">用途</label>
              <Select className="w-full" value={ratePurpose} onChange={(e) => setRatePurpose(e.target.value as any)}>
                <option value="GOODS">GOODS</option>
                <option value="SERVICES">SERVICES</option>
                <option value="PAYOUT">PAYOUT</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">汇率值 (1 {currency} = ? RUB)</label>
            <Input
              type="number"
              step="0.0001"
              min="0.0001"
              placeholder="例如 13.4520"
              value={rateVal}
              onChange={(e) => setRateVal(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full" disabled={saveMutation.isPending}>
            保存汇率
          </Button>
        </form>
      </Modal>

      <Modal open={importOpen} title="导入汇率" onClose={() => setImportOpen(false)} widthClass="max-w-md">
        <form onSubmit={handleImport} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">币种</label>
            <Input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} required />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">写入用途</label>
            <Select className="w-full" value={importMode} onChange={(e) => setImportMode(e.target.value)}>
              <option value="BOTH">同时写入 GOODS 和 SERVICES</option>
              <option value="GOODS">仅 GOODS</option>
              <option value="SERVICES">仅 SERVICES</option>
              <option value="PAYOUT">仅 PAYOUT</option>
            </Select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">选择文件</label>
            <input
              type="file"
              accept=".csv,.xlsx,.xlsm"
              onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border file:border-border file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-foreground"
              required
            />
          </div>
          <Button type="submit" className="w-full">
            开始导入
          </Button>
        </form>
      </Modal>

      <Modal open={cbrOpen} title="同步央行汇率" onClose={() => setCbrOpen(false)} widthClass="max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            cbrSyncMutation.mutate();
          }}
          className="space-y-3.5"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">同步币种</label>
              <Select className="w-full" value={cbrCurrency} onChange={(e) => setCbrCurrency(e.target.value)}>
                <option value="CNY">CNY (人民币)</option>
                <option value="USD">USD (美元)</option>
                <option value="EUR">EUR (欧元)</option>
                <option value="KZT">KZT (坚戈)</option>
              </Select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">写入用途</label>
              <Select className="w-full" value={cbrMode} onChange={(e) => setCbrMode(e.target.value)}>
                <option value="BOTH">GOODS + SERVICES</option>
                <option value="GOODS">仅 GOODS</option>
                <option value="SERVICES">仅 SERVICES</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">日期范围（可选）</label>
            <RangePicker
              presets={CBR_DATE_PRESETS}
              value={cbrRange}
              onChange={(vals) => {
                if (!vals || !vals[0] || !vals[1]) setCbrRange(null);
                else setCbrRange([vals[0], vals[1]]);
              }}
              className="w-full"
              placeholder={['留空默认从最早订单前7天', '默认今天']}
            />
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={cbrOverwrite}
              onChange={(e) => setCbrOverwrite(e.target.checked)}
              className="mt-0.5 rounded border-border accent-primary"
            />
            <span>允许覆盖手工录入 / 官方表格导入的汇率（默认不勾选，保留精准对账记录）</span>
          </label>
          {cbrSyncMutation.isError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {extractErrorMessage(cbrSyncMutation.error, 'CBR 汇率同步失败')}
            </div>
          ) : null}
          <Button type="submit" className="w-full" disabled={cbrSyncMutation.isPending}>
            <RefreshCw className={`h-3.5 w-3.5 ${cbrSyncMutation.isPending ? 'animate-spin' : ''}`} />
            {cbrSyncMutation.isPending ? '正在拉取 CBR 并重算订单…' : '立即同步并重算利润'}
          </Button>
        </form>
      </Modal>
    </PageLayout>
  );
}
