import {
  BarChart3,
  Coins,
  FileSpreadsheet,
  Package,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { ROUTE_ALLOWED_ROLES, type UserRole } from '@/modules/auth/permissions';

export interface NavItem {
  key: string;
  label: string;
  path: string;
  icon: LucideIcon;
  allowedRoles: UserRole[];
}

export interface NavGroup {
  key: string;
  title: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'analytics',
    title: '经营分析',
    items: [
      { key: 'dashboard', label: '经营总览', path: '/dashboard', icon: BarChart3, allowedRoles: ROUTE_ALLOWED_ROLES['/dashboard'] },
      { key: 'sku-economics', label: 'SKU 盈利', path: '/sku-economics', icon: TrendingUp, allowedRoles: ROUTE_ALLOWED_ROLES['/sku-economics'] },
    ],
  },
  {
    key: 'orders-finance',
    title: '订单与财务',
    items: [
      { key: 'orders', label: '订单经营利润', path: '/orders', icon: ShoppingBag, allowedRoles: ROUTE_ALLOWED_ROLES['/orders'] },
      { key: 'settlement', label: '平台结算', path: '/settlement', icon: FileSpreadsheet, allowedRoles: ROUTE_ALLOWED_ROLES['/settlement'] },
      { key: 'ledger', label: '资金账本', path: '/ledger', icon: Wallet, allowedRoles: ROUTE_ALLOWED_ROLES['/ledger'] },
    ],
  },
  {
    key: 'master-data',
    title: '基础资料',
    items: [
      { key: 'costs', label: 'SKU 成本', path: '/costs', icon: Package, allowedRoles: ROUTE_ALLOWED_ROLES['/costs'] },
      { key: 'rates', label: '汇率管理', path: '/rates', icon: Coins, allowedRoles: ROUTE_ALLOWED_ROLES['/rates'] },
      { key: 'fee-rules', label: '费率规则', path: '/fee-rules', icon: SlidersHorizontal, allowedRoles: ROUTE_ALLOWED_ROLES['/fee-rules'] },
    ],
  },
];

export const SYSTEM_NAV_GROUP: NavGroup = {
  key: 'system',
  title: '系统设置',
  items: [
    { key: 'stores', label: '店铺与同步', path: '/stores', icon: RefreshCw, allowedRoles: ROUTE_ALLOWED_ROLES['/stores'] },
    { key: 'users', label: '账号与权限', path: '/users', icon: ShieldCheck, allowedRoles: ROUTE_ALLOWED_ROLES['/users'] },
  ],
};
