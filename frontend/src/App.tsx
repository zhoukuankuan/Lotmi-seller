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
import { OrdersPage } from '@/modules/orders/OrdersPage';
import { RatesPage } from '@/modules/rates/RatesPage';
import { SettingsPage } from '@/modules/settings/SettingsPage';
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
        <Route path="/" element={<Navigate to="/orders" replace />} />
        <Route path="/orders" element={<OrdersPage />} />
        <Route path="/costs" element={<CostsPage />} />
        <Route path="/rates" element={<RatesPage />} />
        <Route path="/stores" element={<StoresPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route
          path="/dashboard"
          element={
            <PhasePlaceholderPage
              title="经营总览与异常待办中心"
              phase={2}
              description="Phase 2 将集中展示三层 KPI、月度趋势，以及统一「异常待办中心」（缺成本 SKU、缺发货/签收日、待填实到 CNY 回款、同步失败日、API Key 到期预警），点击直达处理并自动重算。"
            />
          }
        />
        <Route
          path="/sku-economics"
          element={
            <PhasePlaceholderPage
              title="SKU 单位经济看板（Unit Economics）"
              phase={2}
              description="Phase 2 将按 SKU 聚合销量、签收/退货率、均单毛利与净利贡献，自动标红亏损与高退货 SKU，并支持「店铺 → SKU → 订单 → 原始流水」四级穿透；Phase 3 将叠加广告占比。"
            />
          }
        />
        <Route
          path="/settlement"
          element={
            <PhasePlaceholderPage
              title="财务结算中心"
              phase={2}
              description="Phase 2 将按三层解耦架构上线：结构化应计明细账、现金流恒等式校验、独立正式月报 Diff、加权平均实付汇率、独立 COGS 成本凭证与月度关账锁。"
            />
          }
        />
        <Route
          path="/ledger"
          element={
            <PhasePlaceholderPage
              title="资金账本（运营收支）"
              phase={2}
              description="Phase 2 将支持连续登记备用金调拨、采购货款与站外运营费用，提供审计式更正/冲销并与总览联动（严防重复扣减采购成本）。"
            />
          }
        />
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
