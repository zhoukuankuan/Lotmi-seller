import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Plus, Upload } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient, extractErrorMessage } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Input, Select } from '@/shared/ui/Fields';
import { Modal } from '@/shared/ui/Overlay';

type RateRow = components['schemas']['RateResponse'];

export function RatesPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'admin' || user?.role === 'finance';
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();

  const purpose = params.get('purpose') || '';
  const page = Number(params.get('page') || '1') || 1;

  const [manualOpen, setManualOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [rateDate, setRateDate] = useState(new Date().toISOString().slice(0, 10));
  const [currency, setCurrency] = useState('CNY');
  const [ratePurpose, setRatePurpose] = useState<'GOODS' | 'SERVICES' | 'PAYOUT'>('GOODS');
  const [rateVal, setRateVal] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importMode, setImportMode] = useState('BOTH');
  const [feedback, setFeedback] = useState<string | null>(null);

  const ratesQuery = useQuery({
    queryKey: ['exchange-rates', purpose, page],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/exchange-rates', {
        params: { query: { purpose: (purpose || undefined) as any, page, page_size: 30 } },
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
      setFeedback('汇率已保存。');
      void qc.invalidateQueries({ queryKey: ['exchange-rates'] });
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
      setFeedback(extractErrorMessage(json, '导入失败'));
      return;
    }
    setImportOpen(false);
    setImportFile(null);
    setFeedback(`导入完成：新增 ${json.inserted} 条，更新 ${json.updated} 条。`);
    void qc.invalidateQueries({ queryKey: ['exchange-rates'] });
  };

  const columns = useMemo<ColumnDef<RateRow>[]>(
    () => [
      { header: '汇率日期', accessorKey: 'rate_date', cell: ({ getValue }) => <span className="font-mono tabular-nums">{String(getValue())}</span> },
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
        header: '汇率 (1 币种 = ? RUB)',
        cell: ({ row }) => <span className="font-mono font-semibold tabular-nums">{row.original.rate_to_rub}</span>,
      },
      { header: '来源', accessorKey: 'source' },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">汇率管理</h1>
          <p className="text-xs text-slate-500">
            报价方向统一为「1 单位所选币种 = 多少 RUB」。区分 GOODS（销售）、SERVICES（服务与广告）及 PAYOUT（实付）。
          </p>
        </div>
        {canWrite ? (
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setImportOpen(true)}>
              <Upload className="h-3.5 w-3.5" />
              批量导入 CSV / XLSX
            </Button>
            <Button onClick={() => setManualOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              手工补录
            </Button>
          </div>
        ) : null}
      </div>

      {feedback ? (
        <div className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-800">
          {feedback}
        </div>
      ) : null}

      <div className="flex items-center gap-2 rounded-lg border border-slate-200/90 bg-white p-2.5 shadow-2xs">
        <Select
          value={purpose}
          onChange={(e) => {
            const next = new URLSearchParams(params);
            if (!e.target.value) next.delete('purpose');
            else next.set('purpose', e.target.value);
            next.delete('page');
            setParams(next, { replace: true });
          }}
        >
          <option value="">全部用途</option>
          <option value="GOODS">GOODS（商品销售）</option>
          <option value="SERVICES">SERVICES（服务/广告）</option>
          <option value="PAYOUT">PAYOUT（实付汇率）</option>
        </Select>
      </div>

      <DataTable
        columns={columns}
        data={ratesQuery.data?.items ?? []}
        loading={ratesQuery.isLoading}
        emptyText="尚未录入汇率记录。"
        page={ratesQuery.data?.page ?? page}
        pageSize={ratesQuery.data?.page_size ?? 30}
        total={ratesQuery.data?.total ?? 0}
        onPageChange={(p) => {
          const next = new URLSearchParams(params);
          next.set('page', String(p));
          setParams(next, { replace: true });
        }}
      />

      <Modal open={manualOpen} title="手工补录汇率" onClose={() => setManualOpen(false)} widthClass="max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">汇率日期</label>
            <Input type="date" value={rateDate} onChange={(e) => setRateDate(e.target.value)} required />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">币种 (3位代码)</label>
              <Input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">用途</label>
              <Select className="w-full" value={ratePurpose} onChange={(e) => setRatePurpose(e.target.value as any)}>
                <option value="GOODS">GOODS</option>
                <option value="SERVICES">SERVICES</option>
                <option value="PAYOUT">PAYOUT</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">汇率值 (1 {currency} = ? RUB)</label>
            <Input type="number" step="0.0001" min="0.0001" placeholder="例如 13.4520" value={rateVal} onChange={(e) => setRateVal(e.target.value)} required />
          </div>
          <Button type="submit" className="w-full" disabled={saveMutation.isPending}>
            保存汇率
          </Button>
        </form>
      </Modal>

      <Modal open={importOpen} title="批量导入汇率 (CSV / XLSX)" onClose={() => setImportOpen(false)} widthClass="max-w-md">
        <form onSubmit={handleImport} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">币种</label>
            <Input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} required />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">写入用途</label>
            <Select className="w-full" value={importMode} onChange={(e) => setImportMode(e.target.value)}>
              <option value="BOTH">同时写入 GOODS 和 SERVICES</option>
              <option value="GOODS">仅 GOODS</option>
              <option value="SERVICES">仅 SERVICES</option>
              <option value="PAYOUT">仅 PAYOUT</option>
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">选择文件</label>
            <input
              type="file"
              accept=".csv,.xlsx,.xlsm"
              onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-200 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium"
              required
            />
          </div>
          <Button type="submit" className="w-full">
            开始导入
          </Button>
        </form>
      </Modal>
    </div>
  );
}
