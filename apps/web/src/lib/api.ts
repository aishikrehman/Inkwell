import { reactive, ref } from 'vue';
import { DEFAULT_LANGUAGE, type Boot } from '@wi/shared';

export class ApiError extends Error {
  constructor(message: string, public code: string, public status: number) {
    super(message);
  }
}

export const boot = reactive<Boot>({ user: null, csrf: null, lang: DEFAULT_LANGUAGE, features: { background: false, login: false } });
export const loginNeeded = ref(false);

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (boot.csrf) headers['X-CSRF-Token'] = boot.csrf;
  }
  let res: Response;
  try {
    res = await fetch(url, { method, headers, credentials: 'same-origin', body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
  } catch {
    throw new ApiError('Could not reach the server.', 'network', 0);
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
  if (!res.ok) {
    if (res.status === 401) {
      boot.user = null;
      loginNeeded.value = true;
    }
    throw new ApiError(data?.error || res.statusText || 'Something went wrong.', data?.code || String(res.status), res.status);
  }
  if (data === null) throw new ApiError('The server sent an unreadable answer.', 'badjson', res.status);
  return data;
}

export const get = <T>(url: string): Promise<T> => call<T>('GET', url);
export const post = <T>(url: string, body?: unknown): Promise<T> => call<T>('POST', url, body);

export function loginHref(to: string): string {
  return `/login/start?to=${encodeURIComponent(to)}`;
}
