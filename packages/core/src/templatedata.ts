import { call } from './http';
import { TtlCache } from './cache';
import { fullTitle, nsName, splitTitle, NS, type SiteInfo } from './sites';

export interface TemplateParam {
  name: string;
  label: string;
  description: string;
  type: string;
  required: boolean;
  suggested: boolean;
  deprecated: boolean | string;
  default: string;
  example: string;
  autovalue: string;
  aliases: string[];
  suggestedvalues: string[];
}

export interface TemplateInfo {
  title: string;
  description: string;
  params: TemplateParam[];
  paramOrder: string[];
  format: string | null;
  missing: boolean;
  source: 'templatedata' | 'wikitext' | 'none';
}

export interface TemplateHit { title: string; name: string; description: string }

export function interfaceText(v: unknown, lang: string): string {
  if (typeof v === 'string') return v;
  if (!v || typeof v !== 'object') return '';
  const o = v as Record<string, unknown>;
  const pick = o[lang] ?? o[lang.split('-')[0]] ?? o.en ?? Object.values(o)[0];
  return typeof pick === 'string' ? pick : '';
}

export function normalizeTemplateData(page: any, lang: string): Omit<TemplateInfo, 'missing' | 'source'> & { has: boolean } {
  const raw = page && typeof page.params === 'object' && page.params ? page.params as Record<string, any> : {};
  const params: TemplateParam[] = Object.entries(raw).map(([name, p]) => ({
    name,
    label: interfaceText(p?.label, lang),
    description: interfaceText(p?.description, lang),
    type: typeof p?.type === 'string' ? p.type : 'unknown',
    required: p?.required === true,
    suggested: p?.suggested === true,
    deprecated: p?.deprecated === true ? true : typeof p?.deprecated === 'string' && p.deprecated ? p.deprecated : false,
    default: interfaceText(p?.default, lang),
    example: interfaceText(p?.example, lang),
    autovalue: typeof p?.autovalue === 'string' ? p.autovalue : '',
    aliases: Array.isArray(p?.aliases) ? p.aliases.filter((a: unknown): a is string => typeof a === 'string') : [],
    suggestedvalues: Array.isArray(p?.suggestedvalues) ? p.suggestedvalues.filter((a: unknown): a is string => typeof a === 'string') : [],
  }));
  const names = new Set(params.map((p) => p.name));
  const order = Array.isArray(page?.paramOrder) ? (page.paramOrder as unknown[]).filter((x): x is string => typeof x === 'string' && names.has(x)) : [];
  const paramOrder = [...order, ...params.map((p) => p.name).filter((n) => !order.includes(n))];
  return {
    title: typeof page?.title === 'string' ? page.title : '',
    description: interfaceText(page?.description, lang),
    params,
    paramOrder,
    format: typeof page?.format === 'string' && page.format ? page.format : null,
    has: !page?.notemplatedata && (params.length > 0 || !!page?.description),
  };
}

export function paramsInCode(text: string): string[] {
  const out: string[] = [];
  const clean = text.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<templatedata[\s\S]*?<\/templatedata>/gi, '');
  for (const m of clean.matchAll(/\{\{\{([^{}|]*?)(?=[|}])/g)) {
    const name = m[1].trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

export function emptyParam(name: string): TemplateParam {
  return { name, label: '', description: '', type: 'unknown', required: false, suggested: false, deprecated: false, default: '', example: '', autovalue: '', aliases: [], suggestedvalues: [] };
}

export function templateTitle(site: SiteInfo, name: string): string {
  const n = name.replace(/_/g, ' ').trim();
  if (n.startsWith(':')) return n.slice(1).trim();
  const { ns, rest } = splitTitle(site, n);
  return ns === 0 ? fullTitle(site, NS.template, n) : fullTitle(site, ns, rest);
}

const dataCache = new TtlCache<TemplateInfo>(10 * 60_000);

export async function templateData(site: SiteInfo, names: string[]): Promise<Record<string, TemplateInfo>> {
  const out: Record<string, TemplateInfo> = {};
  const want = new Map<string, string>();
  for (const n of names) {
    const hit = dataCache.get(`${site.dbname}|${n}`);
    if (hit) out[n] = hit;
    else want.set(n, templateTitle(site, n));
  }
  if (!want.size) return out;
  const d = await call(site.api, { action: 'templatedata', titles: [...new Set(want.values())].join('|'), redirects: true, lang: site.lang, includeMissingTitles: true });
  const follow = new Map<string, string>();
  for (const x of d.normalized || []) follow.set(x.from, x.to);
  for (const x of d.redirects || []) follow.set(x.from, x.to);
  const resolve = (t: string) => { let cur = t; for (let i = 0; i < 5 && follow.has(cur); i++) cur = follow.get(cur)!; return cur; };
  const pages: any[] = Array.isArray(d.pages) ? d.pages : Object.values(d.pages || {});
  const byTitle = new Map(pages.map((p) => [p.title as string, p]));
  const needCode: string[] = [];
  const found = new Map<string, TemplateInfo>();
  for (const t of new Set(want.values())) {
    const real = resolve(t);
    const page = byTitle.get(real);
    const missing = !page || page.missing === true || page.missing === '';
    const n = normalizeTemplateData(page, site.lang);
    const info: TemplateInfo = { title: real, description: n.description, params: n.params, paramOrder: n.paramOrder, format: n.format, missing, source: n.has ? 'templatedata' : 'none' };
    if (!missing && !n.has) needCode.push(real);
    found.set(t, info);
  }
  if (needCode.length) {
    const r = await call(site.api, { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: needCode.join('|') });
    for (const p of r.query?.pages || []) {
      const text = p.revisions?.[0]?.slots?.main?.content;
      if (typeof text !== 'string') continue;
      const names = paramsInCode(text);
      for (const info of found.values()) {
        if (info.title !== p.title || info.source !== 'none') continue;
        info.params = names.map(emptyParam);
        info.paramOrder = names;
        info.source = names.length ? 'wikitext' : 'none';
      }
    }
  }
  for (const [n, t] of want) {
    const info = found.get(t)!;
    dataCache.set(`${site.dbname}|${n}`, info);
    out[n] = info;
  }
  return out;
}

export async function searchTemplates(site: SiteInfo, q: string, limit = 10): Promise<TemplateHit[]> {
  let s = q.replace(/_/g, ' ').trim();
  const { ns, rest } = splitTitle(site, s);
  if (ns === NS.template) s = rest;
  if (!s) return [];
  const d = await call(site.api, { action: 'query', list: 'prefixsearch', pssearch: s, psnamespace: NS.template, pslimit: limit });
  const titles: string[] = (d.query?.prefixsearch || []).map((p: any) => String(p.title));
  if (!titles.length) return [];
  const desc = new Map<string, string>();
  try {
    const t = await call(site.api, { action: 'templatedata', titles: titles.join('|'), lang: site.lang });
    const pages: any[] = Array.isArray(t.pages) ? t.pages : Object.values(t.pages || {});
    for (const p of pages) if (typeof p.title === 'string') desc.set(p.title, interfaceText(p.description, site.lang));
  } catch {}
  return titles.map((title) => ({ title, name: splitTitle(site, title).rest, description: desc.get(title) || '' }));
}

export function templateNamespaces(site: SiteInfo): { template: string; file: string; user: string; category: string } {
  return { template: nsName(site, NS.template), file: nsName(site, NS.file), user: nsName(site, 2), category: nsName(site, NS.category) };
}
