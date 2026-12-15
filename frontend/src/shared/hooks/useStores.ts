import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';
import { useRememberedStore } from '@/shared/hooks/useUrlFilters';

export function useStores(enabled = true) {
  return useQuery({
    queryKey: ['stores-select'],
    enabled,
    queryFn: async () => {
      const { data, error } = await apiClient.GET('/api/stores', { params: { query: { page_size: 200 } } });
      if (error) throw error;
      return data.items;
    },
  });
}

export function useStoreSelection() {
  const storesQuery = useStores();
  const { storeId, setStoreId } = useRememberedStore(storesQuery.data);
  const storeOptions = [
    { value: '', label: '全部店铺' },
    ...(storesQuery.data ?? []).map((s) => ({ value: s.id, label: s.name })),
  ];
  const activeStore = (storesQuery.data ?? []).find((s) => s.id === storeId) ?? null;
  return {
    storesQuery,
    stores: storesQuery.data ?? [],
    storeId,
    setStoreId,
    storeOptions,
    activeStore,
  };
}
