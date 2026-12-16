import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, UNAUTHORIZED_EVENT } from '@/shared/api/client';
import { getPermissions, type RolePermissions, type UserRole } from './permissions';

export interface AuthUser {
  id: string;
  username: string;
  display_name: string;
  role: UserRole;
  scope_all_stores: boolean;
  store_ids: string[];
  default_store_id: string | null;
}

interface AuthContextValue {
  loading: boolean;
  authEnabled: boolean;
  needsSetup: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  permissions: RolePermissions;
  refetch: () => Promise<void>;
  resetSessionCache: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['auth-status'],
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/auth/status');
      if (error) throw error;
      return data;
    },
    retry: 1,
    staleTime: 60_000,
  });

  useEffect(() => {
    const onUnauthorized = () => {
      qc.setQueryData(['auth-status'], (prev: { auth_enabled?: boolean; needs_setup?: boolean } | undefined) => ({
        auth_enabled: prev?.auth_enabled ?? true,
        needs_setup: prev?.needs_setup ?? false,
        authenticated: false,
        user: null,
      }));
      qc.removeQueries({
        predicate: (q) => q.queryKey[0] !== 'auth-status',
      });
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [qc]);

  const resetSessionCache = useCallback(() => {
    qc.removeQueries({
      predicate: (q) => q.queryKey[0] !== 'auth-status',
    });
  }, [qc]);

  const logout = useCallback(async () => {
    await apiClient.POST('/api/auth/logout');
    qc.removeQueries({
      predicate: (q) => q.queryKey[0] !== 'auth-status',
    });
    await qc.invalidateQueries({ queryKey: ['auth-status'] });
  }, [qc]);

  const user = (query.data?.user as AuthUser | null) ?? null;
  const permissions = useMemo(() => getPermissions(user?.role), [user?.role]);

  return (
    <AuthContext.Provider
      value={{
        loading: query.isLoading,
        authEnabled: query.data?.auth_enabled ?? true,
        needsSetup: query.data?.needs_setup ?? false,
        authenticated: query.data?.authenticated ?? false,
        user,
        permissions,
        refetch: async () => {
          await query.refetch();
        },
        resetSessionCache,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
