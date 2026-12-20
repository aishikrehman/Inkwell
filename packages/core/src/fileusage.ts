import { call, WikiError } from './http';
import { readPage } from './pages';
import { NS, splitTitle, wikis, type SiteInfo } from './sites';

export const COMMONS_DB = 'commonswiki';
export const MAX_USAGE = 5000;
export const NOT_WIKITEXT = new Set(['wikidatawiki']);

export interface FileRef { title: string; name: string; exists: boolean; shared: boolean; thumb: string | null; url: string | null; mime: string }
export interface UsagePage { title: string; ns: number }
export interface WikiUsage { wiki: string; host: string; editable: boolean; pages: UsagePage[] }
export interface UsageResult { file: FileRef; wikis: WikiUsage[]; total: number; truncated: boolean }
export interface PagePlan { title: string; revid: number | null; text: string; count: number; error?: string }

export function baseName(site: SiteInfo, input: string): string {
  const t = input.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const { ns, rest } = splitTitle(site, t);
  const name = ns === NS.file ? rest : t;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export async function fileRef(site: SiteInfo, input: string): Promise<FileRef> {
  const name = baseName(site, input);
  const prefix = site.namespaces.get(NS.file)?.name || 'File';
  const d = await call(site.api, { action: 'query', titles: `${prefix}:${name}`, prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: 160 });
  const p = d.query?.pages?.[0];
  const ii = p?.imageinfo?.[0];
  const title = p?.title || `${prefix}:${name}`;
  return { title, name: title.slice(title.indexOf(':') + 1), exists: !!ii, shared: p?.imagerepository === 'shared', thumb: ii?.thumburl || null, url: ii?.descriptionurl || null, mime: ii?.mime || '' };
}

async function hostMap(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const w of (await wikis()).values()) out.set(new URL(w.url.startsWith('//') ? `https:${w.url}` : w.url).host, w.dbname);
  return out;
}

export async function localUsage(site: SiteInfo, title: string, limit = MAX_USAGE): Promise<{ pages: UsagePage[]; truncated: boolean }> {
  const pages: UsagePage[] = [];
  let cont: Record<string, string> = {};
  for (let i = 0; i < 100; i++) {
    const d = await call(site.api, { action: 'query', list: 'imageusage', iutitle: title, iulimit: 'max', ...cont });
    for (const p of d.query?.imageusage || []) pages.push({ title: p.title, ns: p.ns });
    if (pages.length >= limit) return { pages: pages.slice(0, limit), truncated: true };
    if (!d.continue) break;
    cont = d.continue;
  }
  return { pages, truncated: false };
}

export async function globalUsage(commons: SiteInfo, name: string, limit = MAX_USAGE): Promise<{ byHost: Map<string, UsagePage[]>; truncated: boolean }> {
  const byHost = new Map<string, UsagePage[]>();
  let n = 0;
  let cont: Record<string, string> = {};
  for (let i = 0; i < 100; i++) {
    const d = await call(commons.api, { action: 'query', titles: `File:${name}`, prop: 'globalusage', guprop: 'namespace', gulimit: 'max', ...cont });
    for (const p of d.query?.pages || []) {
      for (const g of p.globalusage || []) {
        const list = byHost.get(g.wiki) || [];
        list.push({ title: g.title.replace(/_/g, ' '), ns: Number(g.ns) || 0 });
        byHost.set(g.wiki, list);
        if (++n >= limit) return { byHost, truncated: true };
      }
    }
    if (!d.continue) break;
    cont = d.continue;
  }
  return { byHost, truncated: false };
}

export async function fileUsage(site: SiteInfo, input: string, commons: SiteInfo | null): Promise<UsageResult> {
  const file = await fileRef(site, input);
  if (!file.exists) throw new WikiError('missingfile', `${file.title} was not found on ${site.dbname}.`);
  const groups = new Map<string, Map<string, UsagePage>>();
  const add = (db: string, list: UsagePage[]) => {
    const g = groups.get(db) || new Map<string, UsagePage>();
    for (const p of list) g.set(p.title, p);
    groups.set(db, g);
  };
  const local = await localUsage(site, file.title);
  add(site.dbname, local.pages);
  let truncated = local.truncated;
  const onCommons = site.dbname === COMMONS_DB || file.shared;
  const hosts = new Map<string, string>();
  if (onCommons && commons) {
    const g = await globalUsage(commons, file.name);
    truncated ||= g.truncated;
    const map = await hostMap();
    for (const [host, list] of g.byHost) {
      const db = map.get(host);
      if (!db) continue;
      hosts.set(db, host);
      add(db, list);
    }
  }
  const all = await wikis();
  const out: WikiUsage[] = [...groups.entries()]
    .filter(([, g]) => g.size)
    .map(([db, g]) => ({
      wiki: db,
      host: hosts.get(db) || (all.get(db)?.url ? new URL(all.get(db)!.url.startsWith('//') ? `https:${all.get(db)!.url}` : all.get(db)!.url).host : db),
      editable: !NOT_WIKITEXT.has(db),
      pages: [...g.values()].sort((a, b) => a.title.localeCompare(b.title)),
    }))
    .sort((a, b) => (a.wiki === site.dbname ? -1 : b.wiki === site.dbname ? 1 : a.wiki.localeCompare(b.wiki)));
  return { file, wikis: out, total: out.reduce((s, w) => s + w.pages.length, 0), truncated };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function namePattern(site: SiteInfo, name: string): string {
  const first = name.charAt(0);
  const rest = name.slice(1);
  const lead = site.namespaces.get(NS.file)?.firstLetter !== false && first.toLowerCase() !== first.toUpperCase()
    ? `[${esc(first.toUpperCase())}${esc(first.toLowerCase())}]`
    : esc(first);
  return lead + rest.split(/[ _]+/).map(esc).join('[ _]+');
}

function prefixPattern(site: SiteInfo): string {
  const names = new Set<string>(['file', 'image']);
  for (const [k, id] of site.lookup) if (id === NS.file) names.add(k);
  const ci = (w: string) => [...w].map((c) => (c.toLowerCase() !== c.toUpperCase() ? `[${esc(c.toLowerCase())}${esc(c.toUpperCase())}]` : esc(c))).join('');
  return [...names].sort((a, b) => b.length - a.length).map((n) => n.split(/[ _]+/).map(ci).join('[ _]+')).join('|');
}

export function replaceFile(site: SiteInfo, text: string, oldInput: string, newInput: string): { text: string; count: number } {
  const oldName = baseName(site, oldInput);
  const newName = baseName(site, newInput);
  if (!oldName || !newName || oldName === newName) return { text, count: 0 };
  const name = namePattern(site, oldName);
  const prefix = prefixPattern(site);
  const end = '(?=[ _]*(?:[|\\]}\\n<#]|$))';
  const pick = (found: string) => (found.includes('_') && !found.includes(' ') ? newName.replace(/ /g, '_') : newName);
  let count = 0;
  const swap = (found: string) => { count++; return pick(found); };
  let out = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])((?:${prefix})[ _]*:[ _]*)(${name})${end}`, 'gu'), (_m, p: string, f: string) => p + swap(f));
  out = out.replace(/(<(gallery|imagemap)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi, (_m, open: string, _tag: string, body: string, close: string) => {
    const fixed = body.replace(new RegExp(`^([ \\t]*)(${name})${end}`, 'gmu'), (_x, sp: string, f: string) => sp + swap(f));
    return open + fixed + close;
  });
  out = out.replace(new RegExp(`((?:\\{\\{|\\|)[^{}|=\\[\\]]*=[ \\t]*|\\|[ \\t]*)(${name})${end}`, 'gu'), (_m, p: string, f: string) => p + swap(f));
  return { text: out, count };
}

export async function planReplace(site: SiteInfo, titles: string[], oldInput: string, newInput: string): Promise<PagePlan[]> {
  const out: PagePlan[] = [];
  for (const title of titles) {
    try {
      const page = await readPage(site, title);
      if (!page) { out.push({ title, revid: null, text: '', count: 0, error: 'missing' }); continue; }
      const r = replaceFile(site, page.text, oldInput, newInput);
      out.push({ title: page.title, revid: page.revid, text: r.text, count: r.count });
    } catch (err) {
      out.push({ title, revid: null, text: '', count: 0, error: (err as Error).message });
    }
  }
  return out;
}
