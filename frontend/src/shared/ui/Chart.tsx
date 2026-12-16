import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatMoney } from '@/shared/utils/cn';

export interface MonthlyTrendDatum {
  month: string;
  sales: number;
  profit: number;
  expense?: number;
}

function formatAxisCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 10000) {
    const w = abs / 10000;
    return `${sign}¥${Number.isInteger(w) ? w : w.toFixed(1)}w`;
  }
  if (abs >= 1000) {
    const k = abs / 1000;
    return `${sign}¥${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return `${sign}¥${abs}`;
}

export function MonthlyTrendChart({
  data,
  height = 280,
}: {
  data: MonthlyTrendDatum[];
  height?: number;
}) {
  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center text-xs text-muted-foreground" style={{ height }}>
        暂无月度趋势数据
      </div>
    );
  }

  return (
    <div className="w-full min-w-0" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 8, left: 4, bottom: 0 }} barGap={6}>
          <CartesianGrid vertical={false} stroke="#f4f4f5" strokeDasharray="3 3" />
          <XAxis
            dataKey="month"
            axisLine={false}
            tickLine={false}
            tick={{ fill: '#71717a', fontSize: 12 }}
            dy={6}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tickFormatter={formatAxisCompact}
            tick={{ fill: '#71717a', fontSize: 12 }}
            width={62}
          />
          <ReferenceLine y={0} stroke="#e4e4e7" />
          <RechartsTooltip
            cursor={{ fill: '#f4f4f5', opacity: 0.7 }}
            content={({ active, payload, label }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as MonthlyTrendDatum | undefined;
              if (!row) return null;
              const margin = row.sales > 0 ? `${((row.profit / row.sales) * 100).toFixed(1)}%` : '—';
              return (
                <div className="rounded-lg border border-border bg-background p-3 shadow-lg text-xs min-w-[190px]">
                  <div className="mb-2 font-mono-num font-semibold text-foreground">{label}</div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-4">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <span className="h-2 w-2 rounded-xs bg-zinc-300" />
                        销售额
                      </span>
                      <span className="font-mono-num font-medium text-foreground">{formatMoney(row.sales)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <span
                          className={`h-2 w-2 rounded-xs ${row.profit < 0 ? 'bg-red-600' : 'bg-zinc-900'}`}
                        />
                        订单毛利
                      </span>
                      <span
                        className={`font-mono-num font-semibold ${
                          row.profit < 0 ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {formatMoney(row.profit)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-muted-foreground">订单毛利率</span>
                      <span className="font-mono-num text-foreground">{margin}</span>
                    </div>
                    {row.expense !== undefined ? (
                      <div className="flex items-center justify-between gap-4 border-t border-border pt-1.5">
                        <span className="text-muted-foreground">站外支出</span>
                        <span className="font-mono-num text-amber-700">{formatMoney(row.expense)}</span>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            }}
          />
          <Bar dataKey="sales" name="销售额" fill="#d4d4d8" radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="profit" name="订单毛利" radius={[4, 4, 0, 0]} maxBarSize={28}>
            {data.map((entry) => (
              <Cell key={entry.month} fill={entry.profit < 0 ? '#dc2626' : '#18181b'} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
