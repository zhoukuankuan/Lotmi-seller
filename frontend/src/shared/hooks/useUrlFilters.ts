import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

const SAVED_STORE_KEY = 'lotmi:selected_store_id';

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
 * Syncs store_id with URL query params and remembers the user's last selected store per browser.
 */
export function useRememberedStore() {
  const { params, set } = useUrlFilters();
  const urlStoreId = params.get('store_id');

  useEffect(() => {
    if (urlStoreId !== null) return;
    try {
      const saved = window.localStorage.getItem(SAVED_STORE_KEY);
      if (saved) {
        set({ store_id: saved });
      }
    } catch {
      // Ignore storage errors in private mode
    }
  }, [urlStoreId, set]);

  const setStoreId = useCallback(
    (value: string) => {
      try {
        if (value) window.localStorage.setItem(SAVED_STORE_KEY, value);
        else window.localStorage.removeItem(SAVED_STORE_KEY);
      } catch {
        // Ignore storage errors
      }
      set({ store_id: value || null });
    },
    [set],
  );

  return { storeId: urlStoreId || '', setStoreId };
}
