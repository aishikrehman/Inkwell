import { TtlCache } from './cache';
import { call } from './http';
import type { SiteInfo } from './sites';

export type MirrorSpecial = 'RecentChanges' | 'Contributions' | 'Random' | 'NewPages' | 'Search';
export const MIRROR_SPECIALS: MirrorSpecial[] = ['RecentChanges', 'Contributions', 'Random', 'NewPages', 'Search'];

const CANON = new Map([...MIRROR_SPECIALS, 'Randompage'].map((n) => [n.toLowerCase(), n === 'Randompage' ? 'Random' : n]));

export interface MirrorChange { title: string; ns: number; user: string; timestamp: string; comment: string; size: number; delta: number; revid: number; oldid: number; type: 'edit' | 'new' | 'log'; minor: boolean; bot: boolean }

const aliasCache = new TtlCache<Promise<Map<string, string>>>(12 * 3600_000);

function aliases(site: SiteInfo): Promise<Map<string, string>> {
  let p = aliasCache.get(site.dbname);
  if (!p) {
    p = call(site.api, { action: 'query', meta: 'siteinfo', siprop: 'specialpagealiases' }).then((d) => {
      const m = new Map<string, string>();
      for (const a of (d.query?.specialpagealiases || []) as { realname: string; aliases: string[] }[]) {
        m.set(a.realname.toLowerCase(), a.realname);
        for (const x of a.aliases || []) m.set(x.toLowerCase().replace(/_/g, ' '), a.realname);
      }
      return m;
    });
    aliasCache.set(site.dbname, p);
    p.catch(() => aliasCache.dropPrefix(site.dbname));
  }
  return p;
}

export async function mirrorSpecial(site: SiteInfo, title: string): Promise<{ name: string; arg: string } | null> {
  const m = /^([^:]+):(.*)$/.exec(title.trim());
  if (!m || site.lookup.get(m[1].trim().toLowerCase().replace(/_/g, ' ')) !== -1) return null;
  const [page, ...rest] = m[2].split('/');
  const real = (await aliases(site)).get(page.trim().toLowerCase().replace(/_/g, ' '));
  const name = real && (CANON.get(real.toLowerCase()) || real);
  return name ? { name, arg: rest.join('/').replace(/_/g, ' ').trim() } : { name: page.trim(), arg: rest.join('/').trim() };
}

const toChange = (r: Record<string, unknown>): MirrorChange => ({
  title: String(r.title ?? ''), ns: Number(r.ns) || 0, user: String(r.user ?? ''), timestamp: String(r.timestamp ?? ''),
  comment: String(r.comment ?? ''), size: Number(r.newlen ?? r.size) || 0,
  delta: r.newlen !== undefined ? Number(r.newlen) - Number(r.oldlen || 0) : Number(r.sizediff) || 0,
  revid: Number(r.revid) || 0, oldid: Number(r.old_revid ?? r.parentid) || 0,
  type: r.type === 'new' || r.new !== undefined && r.new !== false ? 'new' : r.type === 'log' ? 'log' : 'edit',
  minor: r.minor !== undefined && r.minor !== false, bot: r.bot !== undefined && r.bot !== false,
});

export async function mirrorRecent(site: SiteInfo, opts: { ns?: number[]; onlyNew?: boolean; hideBots?: boolean; limit?: number; cont?: string } = {}): Promise<{ changes: MirrorChange[]; cont: string | null }> {
  const d = await call(site.api, {
    action: 'query', list: 'recentchanges', rcprop: 'title|user|timestamp|comment|sizes|ids|flags', rclimit: Math.min(opts.limit || 50, 100),
    rctype: opts.onlyNew ? 'new' : 'edit|new', rcshow: opts.hideBots ? '!bot' : undefined, rcnamespace: opts.ns?.length ? opts.ns.join('|') : undefined,
    rccontinue: opts.cont || undefined,
  });
  return { changes: ((d.query?.recentchanges || []) as Record<string, unknown>[]).map(toChange), cont: d.continue?.rccontinue ? String(d.continue.rccontinue) : null };
}

export async function mirrorContribs(site: SiteInfo, user: string, opts: { limit?: number; cont?: string } = {}): Promise<{ changes: MirrorChange[]; cont: string | null; exists: boolean }> {
  const name = user.trim();
  if (!name) return { changes: [], cont: null, exists: false };
  const d = await call(site.api, {
    action: 'query', list: 'usercontribs', ucuser: name, ucprop: 'title|timestamp|comment|size|sizediff|ids|flags', uclimit: Math.min(opts.limit || 50, 100),
    uccontinue: opts.cont || undefined,
  });
  const changes = ((d.query?.usercontribs || []) as Record<string, unknown>[]).map((r) => toChange({ ...r, user: name }));
  return { changes, cont: d.continue?.uccontinue ? String(d.continue.uccontinue) : null, exists: !d.error };
}

export async function mirrorRandom(site: SiteInfo, ns = 0): Promise<string | null> {
  const d = await call(site.api, { action: 'query', list: 'random', rnnamespace: ns, rnlimit: 1, rnfilterredir: 'nonredirects' });
  return d.query?.random?.[0]?.title ? String(d.query.random[0].title) : null;
}

export function talkTitle(site: SiteInfo, title: string): { talk: string; subject: string; isTalk: boolean } | null {
  const m = /^([^:]+):(.*)$/.exec(title);
  const ns = m ? site.lookup.get(m[1].trim().toLowerCase().replace(/_/g, ' ')) ?? 0 : 0;
  const rest = m && ns !== 0 ? m[2] : title;
  if (ns < 0) return null;
  const base = ns % 2 === 0 ? ns : ns - 1;
  const name = (id: number) => (id === 0 ? '' : `${site.namespaces.get(id)?.name ?? ''}:`);
  if (!site.namespaces.has(base + 1)) return null;
  return { subject: name(base) + rest, talk: name(base + 1) + rest, isTalk: ns % 2 === 1 };
}
