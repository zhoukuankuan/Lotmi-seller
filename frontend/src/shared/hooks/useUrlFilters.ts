import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

const SAVED_STORE_PREFIX = 'lotmi:selected_store_id';
const ALL_STORES_SENTINEL = '__ALL__';

export function getSavedStoreKey(userId?: string | null): string {
  return `${SAVED_STORE_PREFIX}:${userId || 'anon'}`;
}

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
 * Syncs store_id with URL query params, isolates remembered selection per user,
 * honors user.default_store_id, and falls back to the first store.
 */
export function useRememberedStore(
  stores?: Array<{ id: string }>,
  userId?: string | null,
  defaultStoreId?: string | null,
) {
  const { params, set } = useUrlFilters();
  const urlStoreId = params.get('store_id');
  const storageKey = getSavedStoreKey(userId);

  useEffect(() => {
    if (!stores || stores.length === 0) return;

    // If URL carries a store_id the user does not have access to, clear/correct it
    if (urlStoreId !== null) {
      if (urlStoreId && !stores.some((s) => s.id === urlStoreId)) {
        const fallbackId =
          defaultStoreId && stores.some((s) => s.id === defaultStoreId) ? defaultStoreId : stores[0].id;
        set({ store_id: fallbackId });
      }
      return;
    }

    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === ALL_STORES_SENTINEL) return;
      if (saved && stores.some((s) => s.id === saved)) {
        set({ store_id: saved });
        return;
      }
      if (defaultStoreId && stores.some((s) => s.id === defaultStoreId)) {
        window.localStorage.setItem(storageKey, defaultStoreId);
        set({ store_id: defaultStoreId });
        return;
      }
      const firstId = stores[0].id;
      window.localStorage.setItem(storageKey, firstId);
      set({ store_id: firstId });
    } catch {
      const fallbackId =
        defaultStoreId && stores.some((s) => s.id === defaultStoreId) ? defaultStoreId : stores[0].id;
      set({ store_id: fallbackId });
    }
  }, [urlStoreId, stores, storageKey, defaultStoreId, set]);

  const setStoreId = useCallback(
    (value: string) => {
      try {
        if (value) window.localStorage.setItem(storageKey, value);
        else window.localStorage.setItem(storageKey, ALL_STORES_SENTINEL);
      } catch {
        // Ignore storage errors
      }
      set({ store_id: value || null });
    },
    [set, storageKey],
  );

  return { storeId: urlStoreId || '', setStoreId };
}
