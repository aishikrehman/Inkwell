import { toolById } from '@/lib/tools';
import { locale } from '@/lib/i18n';

export const tz = () => -new Date().getTimezoneOffset();

export const pageLink = (url: string, title: string) =>
  `${url}/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%3A/gi, ':').replace(/%2F/gi, '/')}`;
export const diffLink = (url: string, revid: number, oldid?: number) => `${url}/w/index.php?diff=${revid}${oldid ? `&oldid=${oldid}` : ''}`;
export const hostOf = (url: string) => url.replace(/^https?:\/\//, '');

export function toolOf(id: string): { name: string; icon: string; path: string | null } {
  const tool = toolById(id === 'fixer' ? 'linkfixer' : id);
  return tool ? { name: tool.name, icon: tool.icon, path: tool.path } : { name: id, icon: 'tool', path: null };
}

export const num = (n: number) => n.toLocaleString(locale());

export function shortTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

export function shortDate(iso: string, withYear = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(locale(), withYear ? { year: 'numeric', month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' });
}

export function ago(iso: string, now = Date.now()): { n: number; unit: 'minute' | 'hour' | 'day' } {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 60) return { n: m, unit: 'minute' };
  if (m < 48 * 60) return { n: Math.round(m / 60), unit: 'hour' };
  return { n: Math.round(m / 1440), unit: 'day' };
}

export function dayKeyLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface Account { wiki: string; url: string; editcount: number }

export interface Badge { id: string; group: string; label: string; icon: string; need: number; have: number; unlocked: boolean; capped: boolean }

export interface ActivityItem {
  id: string; wiki: string; url: string; at: string; kind: 'edit' | 'new' | 'log'; action: string; title: string; comment: string;
  revid: number | null; delta: number | null; minor: boolean; tool: string | null;
}
