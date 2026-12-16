import { useQuery } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Select as AntSelect } from 'antd';
import dayjs from 'dayjs';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { apiClient } from '@/shared/api/client';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { DataTable } from '@/shared/ui/DataTable';
import { Input } from '@/shared/ui/Fields';
import { FilterBar } from '@/shared/ui/PageLayout';

type LoginLogItem = components['schemas']['LoginLogResponse'];

const STATUS_META: Record<string, { label: string; tone: 'emerald' | 'rose' | 'neutral' }> = {
  success: { label: '登录成功', tone: 'emerald' },
  failed: { label: '登录失败', tone: 'rose' },
  logout: { label: '退出登录', tone: 'neutral' },
};

const REASON_LABELS: Record<string, string> = {
  initial_setup: '初始化创建管理员并自动登录',
  invalid_credentials: '密码错误',
  user_not_found: '用户名不存在',
  account_disabled: '账号已停用',
  account_locked: '失败次数过多，处于锁定保护期',
};

export function LoginLogsPanel() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | 'success' | 'failed' | 'logout'>('');
  const [page, setPage] = useState(1);

  const logsQuery = useQuery({
    queryKey: ['user-login-logs', q, status, page],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/users/login-logs', {
        params: {
          query: {
            q: q.trim() || undefined,
            status: status || undefined,
            page,
            page_size: 30,
          },
        },
      });
      if (error) throw error;
      return data;
    },
  });

  const columns = useMemo<ColumnDef<LoginLogItem>[]>(
    () => [
      {
        header: '时间',
        cell: ({ row }) => (
          <span className="font-mono-num text-xs text-foreground">
            {dayjs(row.original.created_at).format('YYYY-MM-DD HH:mm:ss')}
          </span>
        ),
      },
      {
        header: '账号',
        cell: ({ row }) => (
          <span className="font-mono-num text-[13px] font-medium text-foreground">@{row.original.username}</span>
        ),
      },
      {
        header: '事件状态',
        cell: ({ row }) => {
          const meta = STATUS_META[row.original.status] ?? { label: row.original.status, tone: 'neutral' as const };
          return <Badge tone={meta.tone}>{meta.label}</Badge>;
        },
      },
      {
        header: '来源 IP',
        cell: ({ row }) => (
          <span className="font-mono-num text-xs text-muted-foreground">{row.original.ip_address || '—'}</span>
        ),
      },
      {
        header: '说明',
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {row.original.reason ? REASON_LABELS[row.original.reason] ?? row.original.reason : '—'}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <FilterBar>
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="搜索登录用户名"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <AntSelect
          value={status}
          onChange={(v) => {
            setStatus(v as '' | 'success' | 'failed' | 'logout');
            setPage(1);
          }}
          style={{ width: 136 }}
          options={[
            { value: '', label: '全部状态' },
            { value: 'success', label: '登录成功' },
            { value: 'failed', label: '登录失败' },
            { value: 'logout', label: '退出登录' },
          ]}
        />
      </FilterBar>

      <DataTable
        columns={columns}
        data={logsQuery.data?.items ?? []}
        loading={logsQuery.isLoading}
        emptyText="暂无登录日志"
        page={logsQuery.data?.page ?? page}
        pageSize={logsQuery.data?.page_size ?? 30}
        total={logsQuery.data?.total ?? 0}
        onPageChange={setPage}
      />
    </div>
  );
}
