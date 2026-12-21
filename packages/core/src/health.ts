import { ALL_FIXES } from '@wi/shared';
import { analyze } from './analyze';
import { TtlCache } from './cache';
import { parseLinks } from './disambig';
import { call, chunks, WikiError } from './http';
import { findBareRefs } from './reffill';
import { NS, splitTitle, type SiteInfo } from './sites';
import type { TransformId } from './transforms';
import { interlanguageTemplates } from './wrappers';

export type Severity = 'high' | 'medium' | 'low' | 'info';
export type FindingId =
  | 'missing' | 'redirect' | 'fixable-links' | 'fixable-categories' | 'fixable-templates' | 'red-links' | 'red-categories' | 'uncategorized'
  | 'unsourced' | 'bare-refs' | 'disambig-links' | 'redirect-links' | 'no-item' | 'unlinked-item' | 'no-shortdesc' | 'orphan' | 'dead-end' | 'stub';

export interface HealthFix { transform?: TransformId; options?: Record<string, unknown>; panel?: string; tool?: string; url: string }
export interface HealthFinding { id: FindingId; severity: Severity; count: number; items: string[]; message: string; hint: string; fix: HealthFix | null }

export interface LinkFact { title: string; ns: number; missing: boolean; redirect: boolean; disambig: boolean }
export interface CategoryFact { name: string; hidden: boolean; missing: boolean }
export interface HealthFacts {
  wiki: string;
  title: string;
  exists: boolean;
  ns: number;
  revid: number;
  text: string;
  qid: string | null;
  redirect: boolean;
  disambig: boolean;
  shortdesc: string | null;
  usesShortdesc: boolean | null;
  links: LinkFact[];
  categories: CategoryFact[];
  backlinks: number | null;
  unlinkedItem: { qid: string; site: string; title: string } | null;
  fixable: { link: string[]; category: string[]; template: string[] } | null;
}

export interface HealthOptions { stubChars?: number }
export interface HealthReport { wiki: string; title: string; exists: boolean; revid: number; ns: number; qid: string | null; length: number; prose: number; score: number; findings: HealthFinding[]; checked: string[]; notes: string[] }

const WEIGHT: Record<Severity, number> = { high: 20, medium: 10, low: 5, info: 0 };
const MAX_ITEMS = 50;
const DEFAULT_STUB = 1500;

const MESSAGES: Record<FindingId, { message: string; hint: string }> = {
  missing: { message: 'The page does not exist.', hint: 'Create it or import it from another wiki.' },
  redirect: { message: 'The page is a redirect.', hint: 'Check the page it points to instead.' },
  'fixable-links': { message: '{n} links can point to local pages.', hint: 'Link Fixer can change them to the local titles found through Wikidata.' },
  'fixable-categories': { message: '{n} categories can be replaced with local ones.', hint: 'Link Fixer can change them to the local categories found through Wikidata.' },
  'fixable-templates': { message: '{n} templates can be replaced with local ones.', hint: 'Link Fixer can change them to the local templates found through Wikidata.' },
  'red-links': { message: '{n} red links.', hint: 'Create the pages, link to existing ones or remove the links.' },
  'red-categories': { message: '{n} categories do not exist.', hint: 'Create the categories or remove them from the page.' },
  uncategorized: { message: 'The page has no categories.', hint: 'Add at least one category.' },
  unsourced: { message: 'The page has no references.', hint: 'Add reliable sources, or tag the page as unsourced.' },
  'bare-refs': { message: '{n} references are only a link.', hint: 'Reference filler can turn them into citation templates.' },
  'disambig-links': { message: '{n} links go to disambiguation pages.', hint: 'Point each link to the right article.' },
  'redirect-links': { message: '{n} links go through redirects.', hint: 'Link to the final pages where it helps readers.' },
  'no-item': { message: 'The page is not connected to Wikidata.', hint: 'Connect it to an existing item or create a new one.' },
  'unlinked-item': { message: 'A Wikidata item for this page was found but is not connected.', hint: 'Add this page as a sitelink to the item.' },
  'no-shortdesc': { message: 'The page has no short description.', hint: 'Add a short description.' },
  orphan: { message: 'No articles link to this page.', hint: 'Link to it from related articles.' },
  'dead-end': { message: 'The page has no links to other articles.', hint: 'Add links to related articles.' },
  stub: { message: 'The page is short ({n} characters of text).', hint: 'Expand it, or tag it as a stub.' },
};

const SEVERITY: Record<FindingId, Severity> = {
  missing: 'high', redirect: 'info', 'fixable-links': 'medium', 'fixable-categories': 'medium', 'fixable-templates': 'medium', 'red-links': 'low', 'red-categories': 'medium',
  uncategorized: 'medium', unsourced: 'high', 'bare-refs': 'medium', 'disambig-links': 'medium', 'redirect-links': 'low', 'no-item': 'medium', 'unlinked-item': 'medium',
  'no-shortdesc': 'low', orphan: 'low', 'dead-end': 'medium', stub: 'low',
};

export function editorUrl(wiki: string, title: string, panel?: string): string {
  const q = new URLSearchParams({ wiki, title });
  if (panel) q.set('panel', panel);
  return `/tool/wikiedit?${q.toString()}`;
}

function fixFor(id: FindingId, wiki: string, title: string): HealthFix | null {
  const edit = (panel?: string) => editorUrl(wiki, title, panel);
  switch (id) {
    case 'fixable-links':
    case 'fixable-categories':
    case 'fixable-templates':
      return { transform: 'linkfixer', options: {}, panel: 'fixlinks', url: edit('fixlinks') };
    case 'red-categories':
      return { transform: 'kitcat', options: { tidy: { removeRed: true } }, panel: 'categories', url: edit('categories') };
    case 'uncategorized':
      return { panel: 'categories', tool: 'kitcat', url: edit('categories') };
    case 'bare-refs':
      return { transform: 'reffill', options: {}, panel: 'refs', url: edit('refs') };
    case 'unsourced':
    case 'stub':
      return { panel: 'tags', tool: 'tagger', url: edit('tags') };
    case 'disambig-links':
      return { panel: 'disambig', tool: 'disambig', url: edit('disambig') };
    case 'redirect-links':
      return { transform: 'redirects', options: {}, url: edit() };
    case 'no-item':
    case 'unlinked-item':
      return { panel: 'wikidata', tool: 'sitelinks', url: edit('wikidata') };
    case 'no-shortdesc':
    case 'dead-end':
    case 'red-links':
      return { url: edit() };
    case 'missing':
      return { tool: 'importer', url: `/tool/importer?${new URLSearchParams({ wiki, title }).toString()}` };
    default:
      return null;
  }
}

function strip(text: string, re: RegExp): string {
  let prev = '';
  let cur = text;
  while (cur !== prev) { prev = cur; cur = cur.replace(re, ''); }
  return cur;
}

export function proseLength(site: SiteInfo, text: string): number {
  let t = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref\b[^>/]*\/>/gi, '').replace(/<ref\b[\s\S]*?<\/ref\s*>/gi, '');
  t = strip(t, /\{\{(?:(?!\{\{|\}\})[\s\S])*\}\}/g);
  t = strip(t, /\{\|(?:(?!\{\||\|\})[\s\S])*\|\}/g);
  t = t.replace(/<(gallery|math|syntaxhighlight|source|pre|nowiki|timeline|references)\b[\s\S]*?<\/\1\s*>/gi, '');
  t = t.replace(/\[\[([^\[\]|]+)(?:\|((?:[^\[\]]|\[\[[^\[\]]*\]\])*))?\]\]/g, (all, target: string, label?: string) => {
    const { ns } = splitTitle(site, target.replace(/^:/, '').trim());
    if (ns === NS.file || ns === NS.category) return target.trim().startsWith(':') ? (label ?? target) : '';
    if (/^[a-z][a-z0-9-]*:/i.test(target) && site.interwiki.some((w) => target.toLowerCase().startsWith(w.prefix.toLowerCase() + ':'))) return '';
    return label ?? target;
  });
  t = t.replace(/\[https?:\/\/[^\s\]]+\s*([^\]]*)\]/g, '$1').replace(/<[^>]+>/g, '').replace(/^[=*#:;|!-].*$/gm, (l) => l.replace(/^[=*#:;|!-]+|=+\s*$/g, ''));
  t = t.replace(/'{2,}/g, '').replace(/__[A-Z]+__/g, '').replace(/\s+/g, ' ').trim();
  return [...t].length;
}

export function hasSources(text: string): boolean {
  const t = text.replace(/<!--[\s\S]*?-->/g, '');
  return /<ref\b/i.test(t) || /\{\{\s*(?:sfn|sfnp|harv|harvnb|harvtxt|r)\s*\|/i.test(t);
}

export function healthScore(findings: Pick<HealthFinding, 'severity' | 'count'>[]): number {
  const lost = findings.reduce((n, f) => n + WEIGHT[f.severity] * (f.count > 5 ? 1.5 : 1), 0);
  return Math.max(0, Math.min(100, Math.round(100 - lost)));
}

export function assessHealth(site: SiteInfo, f: HealthFacts, opts: HealthOptions = {}): HealthReport {
  const findings: HealthFinding[] = [];
  const add = (id: FindingId, items: string[] = [], count = items.length) => {
    const m = MESSAGES[id];
    findings.push({ id, severity: SEVERITY[id], count, items: items.slice(0, MAX_ITEMS), message: m.message, hint: m.hint, fix: fixFor(id, f.wiki, f.title) });
  };
  const checked: string[] = [];
  const notes: string[] = [];
  const base = { wiki: f.wiki, title: f.title, exists: f.exists, revid: f.revid, ns: f.ns, qid: f.qid };
  if (!f.exists) {
    add('missing', [], 1);
    return { ...base, length: 0, prose: 0, score: 0, findings, checked: ['exists'], notes };
  }
  if (f.redirect) {
    add('redirect', [], 1);
    return { ...base, length: f.text.length, prose: 0, score: healthScore(findings), findings, checked: ['exists'], notes };
  }
  const article = f.ns === NS.main && !f.disambig;
  const prose = proseLength(site, f.text);

  if (f.fixable) {
    checked.push('linkfixer');
    if (f.fixable.link.length) add('fixable-links', f.fixable.link);
    if (f.fixable.category.length) add('fixable-categories', f.fixable.category);
    if (f.fixable.template.length) add('fixable-templates', f.fixable.template);
  } else notes.push('Give a source wiki to check links that can point to local pages.');

  checked.push('links');
  const red = f.links.filter((l) => l.missing && !l.redirect).map((l) => l.title);
  if (red.length) add('red-links', red);
  const dabs = f.links.filter((l) => l.disambig).map((l) => l.title);
  if (dabs.length && !f.disambig) add('disambig-links', dabs);
  const viaRedirect = f.links.filter((l) => l.redirect).map((l) => l.title);
  if (viaRedirect.length) add('redirect-links', viaRedirect);

  checked.push('categories');
  const redCats = f.categories.filter((c) => c.missing).map((c) => c.name);
  if (redCats.length) add('red-categories', redCats);
  if (!f.categories.some((c) => !c.hidden && !c.missing) && f.ns !== NS.category) add('uncategorized', [], 1);

  checked.push('references');
  const bareRefs = findBareRefs(f.text);
  if (bareRefs.length) add('bare-refs', [...new Set(bareRefs.map((r) => r.url))]);
  if (article && !hasSources(f.text)) add('unsourced', [], 1);

  checked.push('wikidata');
  if (!f.qid) {
    if (f.unlinkedItem) add('unlinked-item', [`${f.unlinkedItem.qid} (${f.unlinkedItem.site}: ${f.unlinkedItem.title})`], 1);
    else add('no-item', [], 1);
  }

  if (f.usesShortdesc !== null) checked.push('shortdesc');
  if (article && f.usesShortdesc && !f.shortdesc) add('no-shortdesc', [], 1);

  if (article) {
    if (f.backlinks !== null) {
      checked.push('orphan');
      if (f.backlinks === 0) add('orphan', [], 1);
    }
    checked.push('deadend');
    if (!f.links.some((l) => l.ns === NS.main && !l.missing)) add('dead-end', [], 1);
    checked.push('size');
    const limit = opts.stubChars && opts.stubChars > 0 ? opts.stubChars : DEFAULT_STUB;
    if (prose < limit) add('stub', [], prose);
  }

  const order: Severity[] = ['high', 'medium', 'low', 'info'];
  findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return { ...base, length: f.text.length, prose, score: healthScore(findings), findings, checked, notes };
}

async function linkFacts(site: SiteInfo, text: string): Promise<LinkFact[]> {
  const keys = [...new Set(parseLinks(text, site).map((l) => l.key))];
  const out: LinkFact[] = [];
  for (const part of chunks(keys, 50)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'pageprops|info', ppprop: 'disambiguation', redirects: true });
    const norm = new Map<string, string>((d.query?.normalized || []).map((x: any) => [String(x.from), String(x.to)]));
    const hops = new Map<string, string>((d.query?.redirects || []).map((x: any) => [String(x.from), String(x.to)]));
    const pages = new Map<string, any>((d.query?.pages || []).map((p: any) => [String(p.title), p]));
    for (const k of part) {
      const start = norm.get(k) || k;
      let cur = start;
      const seen = new Set<string>();
      while (hops.has(cur) && !seen.has(cur)) { seen.add(cur); cur = hops.get(cur)!; }
      const p = pages.get(cur);
      if (!p || p.invalid !== undefined) continue;
      out.push({ title: start, ns: Number(p.ns ?? splitTitle(site, start).ns), missing: p.missing !== undefined && !p.known, redirect: seen.size > 0, disambig: !!(p.pageprops && 'disambiguation' in p.pageprops) });
    }
  }
  return out;
}

async function categoryFacts(site: SiteInfo, title: string): Promise<CategoryFact[]> {
  const out = new Map<string, CategoryFact>();
  let cont: Record<string, string> = {};
  for (let round = 0; round < 10; round++) {
    const d = await call(site.api, { action: 'query', titles: title, prop: 'categories', clprop: 'hidden', cllimit: 'max', ...cont });
    for (const c of d.query?.pages?.[0]?.categories || []) out.set(String(c.title), { name: String(c.title), hidden: c.hidden !== undefined && c.hidden !== false, missing: false });
    if (!d.continue) break;
    cont = d.continue;
  }
  for (const part of chunks([...out.keys()], 50)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|') });
    for (const p of d.query?.pages || []) {
      const c = out.get(String(p.title));
      if (c && p.missing !== undefined) c.missing = true;
    }
  }
  return [...out.values()];
}

async function articleBacklinks(site: SiteInfo, title: string): Promise<number> {
  const d = await call(site.api, { action: 'query', list: 'backlinks', bltitle: title, blnamespace: NS.main, blfilterredir: 'nonredirects', bllimit: 10 });
  return (d.query?.backlinks || []).filter((b: any) => b.title !== title).length;
}

const shortdescCache = new TtlCache<Promise<boolean>>(24 * 3600_000);
const WIKIDATA = 'https://www.wikidata.org/w/api.php';

export function usesShortDescriptions(site: SiteInfo): Promise<boolean> {
  if (site.dbname === 'enwiki') return Promise.resolve(true);
  const hit = shortdescCache.get(site.dbname);
  if (hit) return hit;
  const p = call(WIKIDATA, { action: 'wbgetentities', sites: 'enwiki', titles: 'Template:Short description', props: 'sitelinks', sitefilter: site.dbname })
    .then((d) => Object.values<any>(d.entities || {}).some((e) => e.sitelinks?.[site.dbname]));
  p.catch(() => shortdescCache.dropPrefix(site.dbname));
  shortdescCache.set(site.dbname, p);
  return p;
}

export function languageLinks(site: SiteInfo, text: string): { prefix: string; title: string }[] {
  const langs = new Set(site.interwiki.filter((w) => w.language).map((w) => w.prefix.toLowerCase()));
  const out: { prefix: string; title: string }[] = [];
  for (const m of text.replace(/<!--[\s\S]*?-->/g, '').matchAll(/\[\[([a-z][a-z0-9-]*):([^\[\]|]+)\]\]/gi)) {
    const prefix = m[1].toLowerCase();
    if (langs.has(prefix)) out.push({ prefix, title: m[2].trim() });
  }
  return out;
}

function familySuffix(site: SiteInfo): string | null {
  const lang = site.lang.replace(/-/g, '_');
  return site.dbname.startsWith(lang) ? site.dbname.slice(lang.length) : null;
}

async function findUnlinkedItem(site: SiteInfo, text: string, source: SiteInfo | null, title: string): Promise<HealthFacts['unlinkedItem']> {
  const suffix = familySuffix(site);
  const tries = suffix ? languageLinks(site, text).slice(0, 3).map((l) => ({ site: l.prefix.replace(/-/g, '_') + suffix, title: l.title })) : [];
  if (source && source.dbname !== site.dbname) tries.push({ site: source.dbname, title });
  for (const tr of tries) {
    const d = await call(WIKIDATA, { action: 'wbgetentities', sites: tr.site, titles: tr.title, props: 'sitelinks', sitefilter: site.dbname }).catch(() => null);
    const e = Object.values<any>(d?.entities || {}).find((x) => x && x.missing === undefined && typeof x.id === 'string' && x.id.startsWith('Q'));
    if (e && !e.sitelinks?.[site.dbname]) return { qid: e.id, site: tr.site, title: tr.title };
  }
  return null;
}

export async function healthFacts(site: SiteInfo, title: string, opts: { source?: SiteInfo | null } = {}): Promise<HealthFacts> {
  const d = await call(site.api, {
    action: 'query', titles: title, prop: 'revisions|pageprops|info', rvprop: 'content|ids', rvslots: 'main', ppprop: 'wikibase_item|wikibase-shortdesc|disambiguation',
  });
  const p = d.query?.pages?.[0];
  if (!p || p.invalid !== undefined) throw new WikiError('invalidtitle', p?.invalidreason || `${title} is not a valid title.`);
  const base: HealthFacts = {
    wiki: site.dbname, title: String(p.title), exists: p.missing === undefined, ns: Number(p.ns ?? 0), revid: 0, text: '', qid: null, redirect: p.redirect === true || p.redirect === '',
    disambig: false, shortdesc: null, usesShortdesc: null, links: [], categories: [], backlinks: null, unlinkedItem: null, fixable: null,
  };
  if (!base.exists) return base;
  const rev = p.revisions?.[0];
  base.text = rev?.slots?.main?.content ?? '';
  base.revid = Number(rev?.revid || 0);
  base.qid = p.pageprops?.wikibase_item || null;
  base.disambig = !!(p.pageprops && 'disambiguation' in p.pageprops);
  base.shortdesc = p.pageprops?.['wikibase-shortdesc'] || null;
  if (base.redirect) return base;
  const article = base.ns === NS.main && !base.disambig;
  const source = opts.source && opts.source.dbname !== site.dbname ? opts.source : null;
  const [links, categories, backlinks, usesShort, unlinked, fixable] = await Promise.all([
    linkFacts(site, base.text),
    categoryFacts(site, base.title),
    article ? articleBacklinks(site, base.title) : Promise.resolve(null),
    article ? usesShortDescriptions(site).catch(() => null) : Promise.resolve(null),
    base.qid ? Promise.resolve(null) : findUnlinkedItem(site, base.text, source, base.title),
    source ? fixableRefs(site, source, base.text) : Promise.resolve(null),
  ]);
  return { ...base, links, categories, backlinks, usesShortdesc: usesShort, unlinkedItem: unlinked, fixable };
}

async function fixableRefs(target: SiteInfo, source: SiteInfo, text: string): Promise<HealthFacts['fixable']> {
  const wrappers = await interlanguageTemplates(target);
  const r = await analyze(text, { source, target, wrappers }, ALL_FIXES);
  const out = { link: [] as string[], category: [] as string[], template: [] as string[] };
  for (const c of r.changes) {
    const line = `${c.from} → ${c.to}`;
    if (c.kind === 'category') out.category.push(line);
    else if (c.kind === 'template') out.template.push(line);
    else out.link.push(line);
  }
  return out;
}

export async function checkHealth(site: SiteInfo, title: string, opts: HealthOptions & { source?: SiteInfo | null } = {}): Promise<HealthReport> {
  const facts = await healthFacts(site, title, { source: opts.source });
  return assessHealth(site, facts, opts);
}
