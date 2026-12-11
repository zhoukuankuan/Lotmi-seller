import createClient from 'openapi-fetch';
import type { paths } from './schema';

export const apiClient = createClient<paths>({
  baseUrl: '',
  credentials: 'include',
});

export function extractErrorMessage(error: unknown, fallback = '请求失败，请稍后重试'): string {
  if (error && typeof error === 'object') {
    const e = error as { detail?: unknown; message?: unknown };
    if (typeof e.detail === 'string' && e.detail.trim()) return e.detail;
    if (typeof e.message === 'string' && e.message.trim()) return e.message;
  }
  return fallback;
}
