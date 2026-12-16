import createClient from 'openapi-fetch';
import type { paths } from './schema';

export const UNAUTHORIZED_EVENT = 'lotmi:unauthorized';

export const apiClient = createClient<paths>({
  baseUrl: '',
  credentials: 'include',
});

apiClient.use({
  onResponse({ request, response }) {
    if (response.status === 401) {
      const url = request.url || '';
      if (!url.includes('/api/auth/status') && !url.includes('/api/auth/login')) {
        window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
      }
    }
    return response;
  },
});

export function extractErrorMessage(error: unknown, fallback = '请求失败，请稍后重试'): string {
  if (error && typeof error === 'object') {
    const e = error as { detail?: unknown; message?: unknown };
    if (typeof e.detail === 'string' && e.detail.trim()) return e.detail;
    if (typeof e.message === 'string' && e.message.trim()) return e.message;
  }
  return fallback;
}
