import { createContext, useContext, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';

export interface AuthUser {
  id: string;
  username: string;
  display_name: string;
  role: 'admin' | 'finance' | 'viewer';
}

interface AuthContextValue {
  loading: boolean;
  authEnabled: boolean;
  needsSetup: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  refetch: () => Promise<void>;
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

  const logout = async () => {
    await apiClient.POST('/api/auth/logout');
    await qc.invalidateQueries({ queryKey: ['auth-status'] });
  };

  return (
    <AuthContext.Provider
      value={{
        loading: query.isLoading,
        authEnabled: query.data?.auth_enabled ?? true,
        needsSetup: query.data?.needs_setup ?? false,
        authenticated: query.data?.authenticated ?? false,
        user: (query.data?.user as AuthUser | null) ?? null,
        refetch: async () => {
          await query.refetch();
        },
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
