import { onBeforeUnmount, ref } from 'vue';
import { get, post } from '@/lib/api';

export type Level = 'unregistered' | 'newcomer' | 'learner' | 'experienced' | 'registered';
export type Who = 'all' | 'anon' | 'new' | 'registered';

export interface Change {
  key: string;
  rcid: number;
  type: string;
  ns: number;
  title: string;
  revid: number;
  oldRevid: number;
  user: string;
  anon: boolean;
  bot: boolean;
  minor: boolean;
  timestamp: string;
  comment: string;
  delta: number;
  tags: string[];
  patrolled: 'no' | 'yes' | 'auto' | null;
  level: Level | null;
  editcount: number | null;
  risk?: number | null;
  done?: string;
  stale?: boolean;
}

export interface Filters {
  mode: 'stream' | 'poll';
  ns: string;
  who: Who;
  edits: boolean;
  created: boolean;
  unpatrolled: boolean;
  hideMinor: boolean;
  tag: string;
  minSize: number;
  minRisk: number;
  sort: 'new' | 'risk';
  interval: number;
  autoNext: boolean;
}

export const DEFAULT_FILTERS: Filters = { mode: 'stream', ns: '0', who: 'all', edits: true, created: true, unpatrolled: false, hideMinor: false, tag: '', minSize: 0, minRisk: 0, sort: 'new', interval: 30, autoNext: true };

export const NS_CHOICES: { value: string; label: string }[] = [
  { value: '', label: 'All namespaces' },
  { value: '0', label: 'Articles' },
  { value: '2', label: 'User pages' },
  { value: '4', label: 'Project pages' },
  { value: '6', label: 'Files' },
  { value: '10', label: 'Templates' },
  { value: '14', label: 'Categories' },
  { value: '1|3|5|7|11|15', label: 'Talk pages' },
];

export const isAnonName = (u: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(u) || /^[0-9a-f:]+$/i.test(u) && u.includes(':') || /^~\d{4}-/.test(u);

export function riskTone(r: number | null | undefined): { cls: string; label: string; icon: string } {
  if (r === undefined) return { cls: 'bg-secondary-lt', label: 'Scoring…', icon: 'loader-2' };
  if (r === null) return { cls: 'bg-secondary-lt', label: 'No score', icon: 'minus' };
  if (r >= 0.85) return { cls: 'bg-red-lt', label: 'High risk', icon: 'alert-octagon' };
  if (r >= 0.6) return { cls: 'bg-yellow-lt', label: 'Some risk', icon: 'alert-triangle' };
  return { cls: 'bg-green-lt', label: 'Low risk', icon: 'circle-check' };
}

export const LEVEL_BADGE: Record<Level, [string, string]> = {
  unregistered: ['bg-purple-lt', 'Unregistered'],
  newcomer: ['bg-orange-lt', 'Newcomer'],
  learner: ['bg-azure-lt', 'Learner'],
  experienced: ['bg-green-lt', 'Experienced'],
  registered: ['bg-secondary-lt', 'Registered'],
};

export function age(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}

export function matches(c: Change, f: Filters, me: string | null): boolean {
  if (c.bot) return false;
  if (c.type === 'edit' ? !f.edits : c.type === 'new' ? !f.created : true) return false;
  if (f.ns && !f.ns.split('|').map(Number).includes(c.ns)) return false;
  if (f.who === 'anon' && !c.anon) return false;
  if ((f.who === 'registered' || f.who === 'new') && c.anon) return false;
  if (f.who === 'new' && c.level && c.level !== 'newcomer') return false;
  if (f.unpatrolled && c.patrolled !== 'no') return false;
  if (f.hideMinor && c.minor) return false;
  if (f.tag.trim() && !c.tags.includes(f.tag.trim())) return false;
  if (f.minSize && Math.abs(c.delta) < f.minSize) return false;
  if (me && c.user === me) return false;
  return true;
}

export function fromStream(e: any): Change | null {
  if (e.type !== 'edit' && e.type !== 'new') return null;
  const anon = isAnonName(String(e.user || ''));
  return {
    key: `s${e.id}`,
    rcid: Number(e.id || 0),
    type: e.type,
    ns: Number(e.namespace || 0),
    title: String(e.title || ''),
    revid: Number(e.revision?.new || 0),
    oldRevid: Number(e.revision?.old || 0),
    user: String(e.user || ''),
    anon,
    bot: !!e.bot,
    minor: !!e.minor,
    timestamp: new Date(Number(e.timestamp || 0) * 1000).toISOString(),
    comment: String(e.comment || ''),
    delta: Number(e.length?.new || 0) - Number(e.length?.old || 0),
    tags: [],
    patrolled: e.patrolled === false ? 'no' : e.patrolled === true ? 'yes' : null,
    level: anon ? 'unregistered' : null,
    editcount: null,
  };
}

export function fromRc(c: any): Change {
  return {
    key: `r${c.rcid}`,
    rcid: c.rcid, type: c.type, ns: c.ns, title: c.title, revid: c.revid, oldRevid: c.oldRevid, user: c.user, anon: c.anon, bot: c.bot, minor: c.minor,
    timestamp: c.timestamp, comment: c.comment, delta: c.delta, tags: c.tags, patrolled: c.patrolled, level: c.level, editcount: c.editcount,
  };
}

export function useScorer(wiki: () => string) {
  const riskQueue = new Set<Change>();
  const userQueue = new Set<Change>();
  let timer: number | undefined;
  async function flush() {
    timer = undefined;
    const w = wiki();
    const risky = [...riskQueue];
    riskQueue.clear();
    const users = [...userQueue];
    userQueue.clear();
    for (let i = 0; i < risky.length; i += 25) {
      const part = risky.slice(i, i + 25);
      try {
        const r = await post<{ supported: boolean; scores: Record<string, number | null> }>('/api/patrol/risk', { wiki: w, revids: part.map((p) => p.revid) });
        for (const p of part) p.risk = r.supported ? r.scores[p.revid] ?? null : null;
      } catch {
        for (const p of part) p.risk = null;
      }
    }
    const names = [...new Set(users.map((u) => u.user))];
    for (let i = 0; i < names.length; i += 50) {
      try {
        const r = await get<{ users: Record<string, { level: Level; editcount: number | null }> }>(`/api/patrol/users?wiki=${encodeURIComponent(w)}&names=${encodeURIComponent(names.slice(i, i + 50).join('|'))}`);
        for (const u of users) if (r.users[u.user]) { u.level = r.users[u.user].level; u.editcount = r.users[u.user].editcount; }
      } catch {
        for (const u of users) u.level ||= 'registered';
      }
    }
  }
  function later(items: Change[]) {
    for (const it of items) {
      if (it.risk === undefined) { if (it.revid) riskQueue.add(it); else it.risk = null; }
      if (!it.anon && !it.level) userQueue.add(it);
    }
    if (!timer && (riskQueue.size || userQueue.size)) timer = window.setTimeout(flush, 700);
  }
  onBeforeUnmount(() => window.clearTimeout(timer));
  return { later };
}

export function useStream(onChange: (e: any) => void) {
  const status = ref<'off' | 'connecting' | 'live' | 'error'>('off');
  let es: EventSource | null = null;
  function connect() {
    es?.close();
    status.value = 'connecting';
    es = new EventSource('https://stream.wikimedia.org/v2/stream/recentchange');
    es.onopen = () => { status.value = 'live'; };
    es.onerror = () => { status.value = 'error'; };
    es.onmessage = (m) => {
      let e: any;
      try { e = JSON.parse(m.data); } catch { return; }
      if (e?.meta?.domain === 'canary') return;
      onChange(e);
    };
  }
  function close() { es?.close(); es = null; status.value = 'off'; }
  onBeforeUnmount(close);
  return { status, connect, close };
}
