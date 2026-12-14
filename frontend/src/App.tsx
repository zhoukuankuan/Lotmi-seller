import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/app/layout/AppShell';
import { lotmiAntdTheme } from '@/app/theme';
import { AuthProvider, useAuth } from '@/modules/auth/AuthContext';
import { AuthPage } from '@/modules/auth/AuthPage';
import { CostsPage } from '@/modules/costs/CostsPage';
import { DashboardPage } from '@/modules/dashboard/DashboardPage';
import { SkuEconomicsPage } from '@/modules/dashboard/SkuEconomicsPage';
import { LedgerPage } from '@/modules/ledger/LedgerPage';
import { OrdersPage } from '@/modules/orders/OrdersPage';
import { RatesPage } from '@/modules/rates/RatesPage';
import { SettingsPage } from '@/modules/settings/SettingsPage';
import { SettlementPage } from '@/modules/settlement/SettlementPage';
import { StoresPage } from '@/modules/stores/StoresPage';
import { PhasePlaceholderPage } from '@/shared/ui/PhasePlaceholderPage';

dayjs.locale('zh-cn');

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function AuthedApp() {
  const { loading, authenticated } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F6F3] text-xs text-[#8C877E]">
        正在连接 Lotmi 财税工作台…
      </div>
    );
  }

  if (!authenticated) {
    return <AuthPage />;
  }

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/sku-economics" element={<SkuEconomicsPage />} />
        <Route path="/orders" element={<OrdersPage />} />
        <Route path="/costs" element={<CostsPage />} />
        <Route path="/settlement" element={<SettlementPage />} />
        <Route path="/ledger" element={<LedgerPage />} />
        <Route path="/rates" element={<RatesPage />} />
        <Route path="/stores" element={<StoresPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route
          path="/advertising"
          element={
            <PhasePlaceholderPage
              title="广告投放管理"
              phase={3}
              description="Phase 3 将对接 Lotmi Performance API，提供近 7 日点击/归因成交/ROI 追踪与北京时间分钟级自动开关时段规则。"
            />
          }
        />
        <Route
          path="/pricing"
          element={
            <PhasePlaceholderPage
              title="价格计算器与物流资费"
              phase={3}
              description="Phase 3 将提供体积重/抛重对比实重、促销防亏底价、关联 SKU 近 30 天实测毛利率对照与物流资费库。"
            />
          }
        />
        <Route path="*" element={<Navigate to="/orders" replace />} />
      </Routes>
    </AppShell>
  );
}

export function App() {
  return (
    <ConfigProvider locale={zhCN} theme={lotmiAntdTheme}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AuthProvider>
            <AuthedApp />
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ConfigProvider>
  );
}
