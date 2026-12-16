import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/modules/auth/AuthContext';
import { apiClient } from '@/shared/api/client';
import { useRememberedStore } from '@/shared/hooks/useUrlFilters';

export function useStores(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['stores-select', user?.id ?? 'anon'],
    enabled,
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 200 } } });
      if (error) throw error;
      return data.items;
    },
  });
}

export function useStoreSelection() {
  const { user } = useAuth();
  const storesQuery = useStores();
  const { storeId, setStoreId } = useRememberedStore(
    storesQuery.data,
    user?.id,
    user?.default_store_id,
  );
  const stores = storesQuery.data ?? [];
  const allLabel = user?.scope_all_stores === false ? '全部授权店铺' : '全部店铺';
  const storeOptions = [
    { value: '', label: allLabel },
    ...stores.map((s) => ({ value: s.id, label: s.name })),
  ];
  const activeStore = stores.find((s) => s.id === storeId) ?? null;
  return {
    storesQuery,
    stores,
    storeId,
    setStoreId,
    storeOptions,
    activeStore,
  };
}
