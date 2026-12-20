import { call, chunks, WikiError } from './http';
import type { SiteInfo } from './sites';

export interface RedirectReportList { titles: string[]; cached: boolean; cachedAt: string | null }

export type RedirectStatus = 'fix' | 'single' | 'loop' | 'broken' | 'interwiki' | 'notredirect' | 'missing';

export interface RedirectRow {
  title: string;
  revid: number;
  status: RedirectStatus;
  current: string;
  chain: string[];
  final: string;
  target: string;
}

export interface RedirectLinkGroup { redirect: string; fragment: string; links: string[] }
export interface RedirectLinkReport { title: string; redirects: RedirectLinkGroup[]; total: number; truncated: boolean }

const REDIRECT = /^(\s*#[^\[\n]*?\[\[)([^\]|\n]*)((?:\|[^\]\n]*)?\]\])/;

export function redirectTargetOf(text: string): string | null {
  const m = REDIRECT.exec(text);
  return m ? m[2].replace(/_/g, ' ').trim() : null;
}

export function splitFragment(link: string): { page: string; fragment: string } {
  const i = link.indexOf('#');
  return i < 0 ? { page: link.trim(), fragment: '' } : { page: link.slice(0, i).trim(), fragment: link.slice(i + 1).trim() };
}

export function joinFragment(page: string, fragment: string): string {
  return fragment ? `${page}#${fragment}` : page;
}

export function retargetText(text: string, to: string): string {
  if (!REDIRECT.test(text)) throw new WikiError('notredirect', 'This page is not a redirect.');
  return text.replace(REDIRECT, (_all, head: string, _old: string, tail: string) => `${head}${to}${tail}`);
}

export function tagRedirectText(text: string, tag: string, where: 'top' | 'bottom'): string {
  const t = tag.trim();
  const wiki = /^\{\{[\s\S]*\}\}$/.test(t) ? t : `{{${t}}}`;
  return where === 'bottom' ? `${text.replace(/\s+$/, '')}\n${wiki}\n` : `${wiki}\n${text}`;
}

export async function redirectReport(site: SiteInfo, page: 'DoubleRedirects' | 'BrokenRedirects', limit = 500): Promise<RedirectReportList> {
  const titles: string[] = [];
  let cont: Record<string, string> = {};
  let cached = false;
  let cachedAt: string | null = null;
  for (let guard = 0; guard < 20 && titles.length < limit; guard++) {
    const d = await call(site.api, { action: 'query', list: 'querypage', qppage: page, qplimit: Math.min(500, limit - titles.length), ...cont });
    const qp = d.query?.querypage || {};
    cached = qp.cached === true || qp.cached === '';
    cachedAt = qp.cachedtimestamp || cachedAt;
    for (const r of qp.results || []) if (r.title && !titles.includes(r.title)) titles.push(r.title);
    if (!d.continue) break;
    cont = d.continue;
  }
  return { titles: titles.slice(0, limit), cached, cachedAt };
}

interface Hop { to: string; fragment: string }

async function readTexts(site: SiteInfo, titles: string[]): Promise<Map<string, { title: string; text: string | null; revid: number; redirect: boolean }>> {
  const out = new Map<string, { title: string; text: string | null; revid: number; redirect: boolean }>();
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, { action: 'query', prop: 'revisions|info', rvprop: 'content|ids', rvslots: 'main', titles: part.join('|') });
    const q = d.query || {};
    const rename = new Map<string, string>();
    for (const n of q.normalized || []) rename.set(n.from, n.to);
    const byTitle = new Map<string, any>();
    for (const p of q.pages || []) byTitle.set(p.title, p);
    for (const t of part) {
      const f = rename.get(t) || t;
      const p = byTitle.get(f);
      const rev = p?.revisions?.[0];
      out.set(t, { title: f, text: p && p.missing === undefined && rev ? rev.slots?.main?.content ?? null : null, revid: rev?.revid || 0, redirect: !!p?.redirect });
    }
  }
  return out;
}

async function hopsOf(site: SiteInfo, titles: string[]): Promise<{ hops: Map<string, Hop>; missing: Set<string>; interwiki: Set<string> }> {
  const hops = new Map<string, Hop>();
  const missing = new Set<string>();
  const interwiki = new Set<string>();
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, { action: 'query', redirects: true, titles: part.join('|') });
    const q = d.query || {};
    for (const r of q.redirects || []) if (!hops.has(r.from)) hops.set(r.from, { to: r.to, fragment: r.tofragment || '' });
    for (const p of q.pages || []) if (p.missing !== undefined || p.invalid !== undefined) missing.add(p.title);
    for (const i of q.interwiki || []) interwiki.add(i.title);
  }
  return { hops, missing, interwiki };
}

export async function resolveRedirects(site: SiteInfo, titles: string[]): Promise<RedirectRow[]> {
  const pages = await readTexts(site, titles);
  const live = [...pages.values()].filter((p) => p.text !== null && p.redirect).map((p) => p.title);
  const { hops, missing, interwiki } = await hopsOf(site, live);
  return titles.map((t): RedirectRow => {
    const p = pages.get(t)!;
    const base: RedirectRow = { title: p.title, revid: p.revid, status: 'missing', current: '', chain: [], final: '', target: '' };
    if (p.text === null) return base;
    const current = redirectTargetOf(p.text);
    if (!p.redirect || current === null) return { ...base, status: 'notredirect' };
    base.current = current;
    const own = splitFragment(current).fragment;
    const chain: string[] = [];
    const seen = new Set([p.title]);
    let at = p.title;
    let lastFragment = '';
    let loop = false;
    while (hops.has(at)) {
      const h = hops.get(at)!;
      if (seen.has(h.to)) { loop = true; chain.push(h.to); break; }
      seen.add(h.to);
      chain.push(h.to);
      if (h.fragment) lastFragment = h.fragment;
      at = h.to;
    }
    base.chain = chain;
    base.final = chain[chain.length - 1] || '';
    if (loop) return { ...base, status: 'loop' };
    if (!chain.length || interwiki.has(at)) return { ...base, status: chain.length ? 'interwiki' : 'broken' };
    if (missing.has(at)) return { ...base, status: 'broken' };
    if (chain.length === 1) return { ...base, status: 'single', target: current };
    return { ...base, status: 'fix', target: joinFragment(base.final, own || lastFragment) };
  });
}

export async function retargetCheck(site: SiteInfo, title: string): Promise<{ title: string; exists: boolean; redirect: boolean }> {
  const d = await call(site.api, { action: 'query', prop: 'info', titles: splitFragment(title).page });
  const p = d.query?.pages?.[0];
  if (!p || p.invalid !== undefined) throw new WikiError('invalidtitle', `Bad title: ${title}`);
  return { title: p.title, exists: p.missing === undefined, redirect: !!p.redirect };
}

export async function redirectLinks(site: SiteInfo, title: string, limit = 5000): Promise<RedirectLinkReport> {
  const groups: RedirectLinkGroup[] = [];
  let cont: Record<string, string> = {};
  let resolved = title;
  for (let guard = 0; guard < 20; guard++) {
    const d = await call(site.api, { action: 'query', prop: 'redirects', rdprop: 'title|fragment', rdlimit: 'max', redirects: true, titles: title, ...cont });
    const p = d.query?.pages?.[0];
    if (!p || p.missing !== undefined || p.invalid !== undefined) throw new WikiError('missingtitle', `${title} does not exist.`);
    resolved = p.title;
    for (const r of p.redirects || []) groups.push({ redirect: r.title, fragment: r.fragment || '', links: [] });
    if (!d.continue) break;
    cont = d.continue;
  }
  const byTitle = new Map(groups.map((g) => [g.redirect, g]));
  let total = 0;
  let truncated = false;
  outer: for (const part of chunks(groups.map((g) => g.redirect), 50)) {
    let c: Record<string, string> = {};
    for (let guard = 0; guard < 50; guard++) {
      const d = await call(site.api, { action: 'query', prop: 'linkshere', lhprop: 'title', lhshow: '!redirect', lhlimit: 'max', titles: part.join('|'), ...c });
      for (const pg of d.query?.pages || []) {
        const g = byTitle.get(pg.title);
        if (!g) continue;
        for (const l of pg.linkshere || []) {
          if (total >= limit) { truncated = true; break outer; }
          g.links.push(l.title);
          total++;
        }
      }
      if (!d.continue) break;
      c = d.continue;
    }
  }
  return { title: resolved, redirects: groups.filter((g) => g.links.length).sort((a, b) => b.links.length - a.links.length), total, truncated };
}
