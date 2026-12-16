import type { components } from '@/shared/api/schema';

export type UserRole = components['schemas']['UserRole'];

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: '系统管理员',
  operator: '运营',
  finance: '财务',
  viewer: '只读访客',
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin: '全部店铺与系统级管理（含账号与反结账）',
  operator: '管理绑定店铺全链路业务（不含账号与反结账）',
  finance: '全部店铺数据只读与报表导出（不做修改）',
  viewer: '轻量只读（仅看经营看板与订单利润）',
};

export const ROLE_BADGE_TONES: Record<UserRole, 'blue' | 'emerald' | 'amber' | 'neutral'> = {
  admin: 'blue',
  operator: 'emerald',
  finance: 'amber',
  viewer: 'neutral',
};

const ALL_ROLES: UserRole[] = ['admin', 'operator', 'finance', 'viewer'];
const FIN_READ_ROLES: UserRole[] = ['admin', 'operator', 'finance'];
const OPS_ROLES: UserRole[] = ['admin', 'operator'];
const ADMIN_ROLES: UserRole[] = ['admin'];

export const ROUTE_ALLOWED_ROLES: Record<string, UserRole[]> = {
  '/dashboard': ALL_ROLES,
  '/sku-economics': ALL_ROLES,
  '/profit-guard': OPS_ROLES,
  '/datascreen': ALL_ROLES,
  '/orders': ALL_ROLES,
  '/settlement': FIN_READ_ROLES,
  '/ledger': FIN_READ_ROLES,
  '/pricing': OPS_ROLES,
  '/promotions': OPS_ROLES,
  '/advertising': OPS_ROLES,
  '/products': OPS_ROLES,
  '/selection': OPS_ROLES,
  '/listing': OPS_ROLES,
  '/ai': OPS_ROLES,
  '/extensions': OPS_ROLES,
  '/costs': FIN_READ_ROLES,
  '/rates': FIN_READ_ROLES,
  '/fee-rules': FIN_READ_ROLES,
  '/stores': OPS_ROLES,
  '/users': ADMIN_ROLES,
};

export interface RolePermissions {
  canAccessPath: (path: string) => boolean;
  canExport: boolean;
  canRecomputeOrders: boolean;
  canMutateSettlement: boolean;
  canUnlockPeriod: boolean;
  canMutateLedger: boolean;
  canMutateCosts: boolean;
  canMutateFeeRules: boolean;
  canManageGlobalFeeRules: boolean;
  canMutateRates: boolean;
  canUsePricing: boolean;
  canManageStores: boolean;
  canTriggerSync: boolean;
  canManageUsers: boolean;
}

export function isRoleAllowed(role: UserRole | undefined, allowed?: UserRole[]): boolean {
  if (!role) return false;
  if (!allowed || allowed.length === 0) return true;
  return allowed.includes(role);
}

export function getPermissions(role?: UserRole): RolePermissions {
  const isAdmin = role === 'admin';
  const isOps = role === 'admin' || role === 'operator';
  const canFinRead = role === 'admin' || role === 'operator' || role === 'finance';

  return {
    canAccessPath: (rawPath: string) => {
      if (!role) return false;
      const base = rawPath.split('?')[0];
      const matched = Object.keys(ROUTE_ALLOWED_ROLES).find((prefix) => base.startsWith(prefix));
      if (!matched) return true;
      return ROUTE_ALLOWED_ROLES[matched].includes(role);
    },
    canExport: canFinRead,
    canRecomputeOrders: isOps,
    canMutateSettlement: isOps,
    canUnlockPeriod: isAdmin,
    canMutateLedger: isOps,
    canMutateCosts: isOps,
    canMutateFeeRules: isOps,
    canManageGlobalFeeRules: isAdmin,
    canMutateRates: isOps,
    canUsePricing: isOps,
    canManageStores: isOps,
    canTriggerSync: isOps,
    canManageUsers: isAdmin,
  };
}
