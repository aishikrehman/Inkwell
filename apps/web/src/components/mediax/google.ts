import { get } from '@/lib/api';

export interface MediaxConfig { flickr: boolean; google: { clientId: string; apiKey: string; appId: string } | null }

let configP: Promise<MediaxConfig> | null = null;
export function mediaxConfig(): Promise<MediaxConfig> {
  configP ||= get<MediaxConfig>('/api/mediax/config').catch((e) => { configP = null; throw e; });
  return configP;
}

const scripts = new Map<string, Promise<void>>();
export function loadScript(src: string, what = 'a script'): Promise<void> {
  let p = scripts.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(src); reject(new Error(`Could not load ${what}.`)); };
      document.head.appendChild(s);
    });
    scripts.set(src, p);
  }
  return p;
}

export function loadCss(href: string): void {
  if (document.querySelector(`link[href="${href}"]`)) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = href;
  document.head.appendChild(l);
}

export const PHOTOS_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
let cached: { value: string; until: number } | null = null;

export function dropPhotosToken(): void { cached = null; }

export async function googlePhotosToken(clientId: string): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.value;
  await loadScript('https://accounts.google.com/gsi/client', 'Google sign-in');
  const g = (window as any).google;
  return new Promise<string>((resolve, reject) => {
    const client = g.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: PHOTOS_SCOPE,
      callback: (r: any) => {
        if (r?.error || !r?.access_token) { reject(new Error('Google sign-in was cancelled.')); return; }
        cached = { value: r.access_token, until: Date.now() + (Number(r.expires_in) || 3000) * 1000 };
        resolve(r.access_token);
      },
      error_callback: () => reject(new Error('Google sign-in was cancelled.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

export interface PickerSession { id: string; pickerUri: string; pollingConfig?: { pollInterval?: string; timeoutIn?: string }; mediaItemsSet?: boolean }
export interface PickedItem { id: string; createTime?: string; type?: string; mediaFile?: { baseUrl: string; mimeType?: string; filename?: string } }

const BASE = 'https://photospicker.googleapis.com/v1';

export async function photosApi<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (res.status === 401) { dropPhotosToken(); throw new Error('Google sign-in expired.'); }
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`Google Photos: ${data?.error?.message || `HTTP ${res.status}`}`);
  return data as T;
}

export async function photosBlob(url: string, token: string): Promise<Blob> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Google Photos: HTTP ${res.status}`);
  return res.blob();
}

export const seconds = (d?: string, def = 5) => { const n = parseFloat(String(d || '').replace(/s$/, '')); return Number.isFinite(n) && n > 0 ? n : def; };
