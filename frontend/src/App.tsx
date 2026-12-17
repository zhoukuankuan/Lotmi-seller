import { keepPreviousData, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { AppShell } from '@/app/layout/AppShell';
import { lotmiAntdTheme } from '@/app/theme';
import { AuthProvider, useAuth } from '@/modules/auth/AuthContext';
import { AuthPage } from '@/modules/auth/AuthPage';
import { isRoleAllowed, ROUTE_ALLOWED_ROLES, type UserRole } from '@/modules/auth/permissions';
import { PhasePlaceholderPage } from '@/shared/ui/PhasePlaceholderPage';

const DashboardPage = lazy(() =>
  import('@/modules/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const SkuEconomicsPage = lazy(() =>
  import('@/modules/dashboard/SkuEconomicsPage').then((m) => ({ default: m.SkuEconomicsPage })),
);
const OrdersPage = lazy(() => import('@/modules/orders/OrdersPage').then((m) => ({ default: m.OrdersPage })));
const CostsPage = lazy(() => import('@/modules/costs/CostsPage').then((m) => ({ default: m.CostsPage })));
const SettlementPage = lazy(() =>
  import('@/modules/settlement/SettlementPage').then((m) => ({ default: m.SettlementPage })),
);
const LedgerPage = lazy(() => import('@/modules/ledger/LedgerPage').then((m) => ({ default: m.LedgerPage })));
const RatesPage = lazy(() => import('@/modules/rates/RatesPage').then((m) => ({ default: m.RatesPage })));
const StoresPage = lazy(() => import('@/modules/stores/StoresPage').then((m) => ({ default: m.StoresPage })));
const FeeRulesPage = lazy(() =>
  import('@/modules/settings/FeeRulesPage').then((m) => ({ default: m.FeeRulesPage })),
);
const PricingPage = lazy(() =>
  import('@/modules/pricing/PricingPage').then((m) => ({ default: m.PricingPage })),
);
const ProductsListPage = lazy(() =>
  import('@/modules/products/ProductsListPage').then((m) => ({ default: m.ProductsListPage })),
);
const UsersPage = lazy(() =>
  import('@/modules/settings/UsersPage').then((m) => ({ default: m.UsersPage })),
);

function LegacySettingsRedirect() {
  const [params] = useSearchParams();
  return <Navigate to={params.get('tab') === 'users' ? '/users' : '/fee-rules'} replace />;
}

dayjs.locale('zh-cn');

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 15_000,
      placeholderData: keepPreviousData,
    },
  },
});

function PageLoadingFallback() {
  return (
    <div className="flex min-h-[260px] items-center justify-center text-xs text-muted-foreground">
      正在加载页面模块…
    </div>
  );
}

function RoleGuard({ allowedRoles, children }: { allowedRoles: UserRole[]; children: ReactNode }) {
  const { user } = useAuth();
  if (!isRoleAllowed(user?.role, allowedRoles)) {
    return <Navigate to="/dashboard" replace />;
  }
  return <>{children}</>;
}

function AuthedApp() {
  const { loading, authenticated } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-xs text-muted-foreground">
        正在连接 Atlix 控制台…
      </div>
    );
  }

  if (!authenticated) {
    return <AuthPage />;
  }

  return (
    <AppShell>
      <Suspense fallback={<PageLoadingFallback />}>
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/sku-economics" element={<SkuEconomicsPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route
            path="/costs"
            element={
              <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/costs']}>
                <CostsPage />
              </RoleGuard>
            }
          />
          <Route
            path="/settlement"
            element={
              <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/settlement']}>
                <SettlementPage />
              </RoleGuard>
            }
          />
          <Route
            path="/ledger"
            element={
              <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/ledger']}>
                <LedgerPage />
              </RoleGuard>
            }
          />
          <Route
            path="/rates"
            element={
              <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/rates']}>
                <RatesPage />
              </RoleGuard>
            }
          />
          <Route
            path="/fee-rules"
            element={
              <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/fee-rules']}>
                <FeeRulesPage />
              </RoleGuard>
            }
          />
          <Route
            path="/stores"
            element={
              <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/stores']}>
                <StoresPage />
              </RoleGuard>
            }
          />
          <Route
            path="/users"
            element={
              <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/users']}>
                <UsersPage />
              </RoleGuard>
            }
          />
          <Route path="/settings" element={<LegacySettingsRedirect />} />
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
              <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/pricing']}>
                <PricingPage />
              </RoleGuard>
            }
          />
          <Route
            path="/products/list"
            element={
              <RoleGuard allowedRoles={ROUTE_ALLOWED_ROLES['/products']}>
                <ProductsListPage />
              </RoleGuard>
            }
          />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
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
