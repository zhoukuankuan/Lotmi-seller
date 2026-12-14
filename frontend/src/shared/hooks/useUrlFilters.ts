import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

const SAVED_STORE_KEY = 'lotmi:selected_store_id';
const ALL_STORES_SENTINEL = '__ALL__';

export function useUrlFilters() {
  const [params, setParams] = useSearchParams();

  const get = useCallback((key: string, fallback = '') => params.get(key) || fallback, [params]);

  const set = useCallback(
    (patch: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(params);
      Object.entries(patch).forEach(([k, v]) => {
        if (v === null || v === undefined || v === '') next.delete(k);
        else next.set(k, v);
      });
      if (!('page' in patch)) next.delete('page');
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  return { params, get, set };
}

/**
 * Syncs store_id with URL query params, remembers selection per browser,
 * and defaults to the first store when no prior choice was saved.
 */
export function useRememberedStore(stores?: Array<{ id: string }>) {
  const { params, set } = useUrlFilters();
  const urlStoreId = params.get('store_id');

  useEffect(() => {
    if (urlStoreId !== null) return;
    try {
      const saved = window.localStorage.getItem(SAVED_STORE_KEY);
      if (saved === ALL_STORES_SENTINEL) return;
      if (saved) {
        if (!stores || stores.some((s) => s.id === saved)) {
          set({ store_id: saved });
          return;
        }
      }
      if (stores && stores.length > 0) {
        const firstId = stores[0].id;
        window.localStorage.setItem(SAVED_STORE_KEY, firstId);
        set({ store_id: firstId });
      }
    } catch {
      if (stores && stores.length > 0) {
        set({ store_id: stores[0].id });
      }
    }
  }, [urlStoreId, stores, set]);

  const setStoreId = useCallback(
    (value: string) => {
      try {
        if (value) window.localStorage.setItem(SAVED_STORE_KEY, value);
        else window.localStorage.setItem(SAVED_STORE_KEY, ALL_STORES_SENTINEL);
      } catch {
        // Ignore storage errors
      }
      set({ store_id: value || null });
    },
    [set],
  );

  return { storeId: urlStoreId || '', setStoreId };
}
