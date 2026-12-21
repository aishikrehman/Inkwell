import { config } from './config';
import { call, chunks, WikiError } from './http';
import { authedCall, csrfToken, type Token } from './auth';
import { pmap } from './cache';
import { readPage } from './pages';
import { COMMONS_API, commonsFiles, fileBaseName as fileName, queryBatch } from './mediaadmin';
import type { SiteInfo } from './sites';

export const IMAGE_PROPS = ['P18', 'P154', 'P41', 'P94', 'P242', 'P1766', 'P2716', 'P3451'] as const;
export const PROPERTY_FILES = ['P18', 'P154', 'P41', 'P94'] as const;
export const DEFAULT_IMAGE_PARAMS = ['image', 'image_name', 'img', 'photo', 'logo', 'image_flag', 'flag', 'চিত্র', 'ছবি', 'চিত্রের নাম'];

export interface ImageCandidate { file: string; source: string; thumb: string | null; url: string | null; width: number; height: number }
export interface ImageFindPage { title: string; qid: string | null; category: string | null; candidates: ImageCandidate[] }
export interface ImageFindResult { pages: ImageFindPage[]; withImage: string[]; missing: string[]; noItem: string[]; noCandidates: string[] }

const claimStrings = (entity: any, prop: string): string[] =>
  (entity?.claims?.[prop] || []).filter((c: any) => c.rank !== 'deprecated' && c.mainsnak?.snaktype === 'value').map((c: any) => String(c.mainsnak.datavalue.value).replace(/_/g, ' '));

async function entities(ids: string[]): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  for (const part of chunks([...new Set(ids)], 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'claims|sitelinks|info', sitefilter: 'commonswiki' });
    for (const [id, e] of Object.entries<any>(d.entities || {})) if (!e.missing) out.set(id, e);
  }
  return out;
}

async function categoryFiles(category: string, n: number): Promise<string[]> {
  const cat = /^category:/i.test(category) ? category : `Category:${category}`;
  const d = await call(COMMONS_API, { action: 'query', list: 'categorymembers', cmtitle: cat, cmtype: 'file', cmlimit: n }).catch(() => null);
  return (d?.query?.categorymembers || []).map((m: any) => fileName(m.title)).filter((f: string) => /\.(jpe?g|png|svg|gif|tiff?|webp)$/i.test(f));
}

function commonsCategory(entity: any): string | null {
  const link = entity?.sitelinks?.commonswiki?.title;
  if (link && /^Category:/i.test(link)) return fileName(link);
  return claimStrings(entity, 'P373')[0] || null;
}

interface PageRow { title: string; qid: string | null; lead: string | null; hasImage: boolean; missing: boolean }

async function pageRows(site: SiteInfo, titles: string[]): Promise<PageRow[]> {
  const rows: PageRow[] = [];
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'pageimages|pageprops', piprop: 'name', pilimit: 50, ppprop: 'wikibase_item', redirects: true });
    let pages: any[] = d.query?.pages || [];
    const supported = !/pageimages/i.test(JSON.stringify(d.warnings || {}));
    let images = new Map<string, number>();
    if (!supported) {
      const r = await queryBatch(site.api, { action: 'query', titles: part.join('|'), prop: 'images|pageprops', imlimit: 'max', ppprop: 'wikibase_item', redirects: true });
      pages = r.pages;
      images = new Map(pages.map((p) => [p.title, (p.images || []).length]));
    }
    for (const p of pages) {
      const lead = p.pageimage ? String(p.pageimage).replace(/_/g, ' ') : null;
      rows.push({ title: p.title, qid: p.pageprops?.wikibase_item || null, lead, hasImage: supported ? !!lead : (images.get(p.title) || 0) > 0, missing: !!p.missing || !!p.invalid });
    }
  }
  return rows;
}

async function withThumbs(list: { file: string; source: string }[], width = 180): Promise<ImageCandidate[]> {
  if (!list.length) return [];
  const info = await commonsFiles(list.map((c) => c.file), width);
  const out: ImageCandidate[] = [];
  const seen = new Set<string>();
  for (const c of list) {
    const p = info.get(c.file);
    const ii = p?.imageinfo?.[0];
    if (!ii || seen.has(fileName(p.title))) continue;
    seen.add(fileName(p.title));
    out.push({ file: fileName(p.title), source: c.source, thumb: ii.thumburl || null, url: ii.descriptionurl || null, width: Number(ii.width) || 0, height: Number(ii.height) || 0 });
  }
  return out;
}

export async function findImages(site: SiteInfo, titles: string[], opts: { props?: string[]; perCategory?: number } = {}): Promise<ImageFindResult> {
  const props = (opts.props?.length ? opts.props : [...IMAGE_PROPS]).filter((p) => /^P\d+$/.test(p));
  const per = Math.max(0, Math.min(10, opts.perCategory ?? 4));
  const rows = await pageRows(site, titles);
  const result: ImageFindResult = { pages: [], withImage: [], missing: [], noItem: [], noCandidates: [] };
  const todo: PageRow[] = [];
  for (const r of rows) {
    if (r.missing) result.missing.push(r.title);
    else if (r.hasImage) result.withImage.push(r.title);
    else if (!r.qid) result.noItem.push(r.title);
    else todo.push(r);
  }
  const ents = await entities(todo.map((r) => r.qid!));
  const found = await pmap(todo, 4, async (r) => {
    const e = ents.get(r.qid!);
    const list: { file: string; source: string }[] = [];
    for (const p of props) for (const f of claimStrings(e, p)) list.push({ file: f, source: p });
    const category = commonsCategory(e);
    if (category && per && list.length < 2) for (const f of await categoryFiles(category, per * 2)) list.push({ file: f, source: 'category' });
    const candidates = await withThumbs(list.slice(0, props.length + per));
    return { title: r.title, qid: r.qid, category, candidates } as ImageFindPage;
  });
  for (const f of found) {
    if (f.candidates.length) result.pages.push(f);
    else result.noCandidates.push(f.title);
  }
  return result;
}

const escRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function fillImageParam(text: string, file: string, params: string[] = DEFAULT_IMAGE_PARAMS): { text: string; param: string } | null {
  const names = params.map((p) => p.trim()).filter(Boolean);
  if (!names.length) return null;
  const re = new RegExp(`(\\|[ \\t]*(${names.map((n) => escRe(n).replace(/[ _]/g, '[ _]')).join('|')})[ \\t]*=)([ \\t]*)(?=\\n?[ \\t]*(?:\\||\\}\\}))`, 'i');
  const m = re.exec(text);
  if (!m) return null;
  const before = text.slice(0, m.index);
  const depth = (before.match(/\{\{/g) || []).length - (before.match(/\}\}/g) || []).length;
  if (depth < 1) return null;
  const at = m.index + m[1].length;
  return { text: `${text.slice(0, at)} ${file}${text.slice(at + m[3].length)}`, param: m[2] };
}

export interface InsertPlan { mode: 'param' | 'editor'; title: string; revid: number | null; text: string; param: string | null; file: string }

export async function planInsert(site: SiteInfo, title: string, file: string, params?: string[]): Promise<InsertPlan> {
  const name = fileName(file.includes(':') && /^(file|image)\s*:/i.test(file) ? file : `x:${file}`).trim();
  const page = await readPage(site, title, true);
  if (!page) throw new WikiError('missingtitle', `${title} does not exist.`);
  const filled = fillImageParam(page.text, name, params);
  if (!filled) return { mode: 'editor', title: page.title, revid: page.revid, text: page.text, param: null, file: name };
  return { mode: 'param', title: page.title, revid: page.revid, text: filled.text, param: filled.param, file: name };
}

export interface P18Proposal { title: string; qid: string; lastrevid: number; candidates: ImageCandidate[] }
export interface P18Result { proposals: P18Proposal[]; hasImage: string[]; noItem: string[]; missing: string[]; noCandidates: string[] }

export async function p18Proposals(site: SiteInfo, titles: string[], opts: { perCategory?: number } = {}): Promise<P18Result> {
  const per = Math.max(1, Math.min(10, opts.perCategory ?? 4));
  const rows = await pageRows(site, titles);
  const out: P18Result = { proposals: [], hasImage: [], noItem: [], missing: [], noCandidates: [] };
  const live = rows.filter((r) => {
    if (r.missing) out.missing.push(r.title);
    else if (!r.qid) out.noItem.push(r.title);
    else return true;
    return false;
  });
  const ents = await entities(live.map((r) => r.qid!));
  const leads = new Map<string, boolean>();
  const leadNames = live.map((r) => r.lead).filter((x): x is string => !!x);
  if (leadNames.length) {
    for (const part of chunks([...new Set(leadNames)], 50)) {
      const d = await call(site.api, { action: 'query', titles: part.map((n) => `File:${n}`).join('|'), prop: 'imageinfo', iiprop: 'size' });
      for (const p of d.query?.pages || []) leads.set(fileName(p.title), p.imagerepository === 'shared');
    }
  }
  const found = await pmap(live, 4, async (r) => {
    const e = ents.get(r.qid!);
    if (!e) return { r, skip: 'noItem' as const };
    if (claimStrings(e, 'P18').length) return { r, skip: 'hasImage' as const };
    const list: { file: string; source: string }[] = [];
    if (r.lead && leads.get(r.lead)) list.push({ file: r.lead, source: 'lead' });
    const cat = commonsCategory(e);
    if (cat) for (const f of await categoryFiles(cat, per * 2)) list.push({ file: f, source: 'category' });
    return { r, e, candidates: await withThumbs(list.slice(0, per + 1)) };
  });
  for (const f of found) {
    if ('skip' in f) { (f.skip === 'noItem' ? out.noItem : out.hasImage).push(f.r.title); continue; }
    if (!f.candidates.length) { out.noCandidates.push(f.r.title); continue; }
    out.proposals.push({ title: f.r.title, qid: f.r.qid!, lastrevid: Number(f.e.lastrevid) || 0, candidates: f.candidates });
  }
  return out;
}

export async function setImageClaim(token: Token, qid: string, property: string, file: string, summary: string, baserevid?: number): Promise<{ lastrevid: number | null }> {
  if (!/^Q\d+$/.test(qid)) throw new WikiError('badinput', 'Bad item id.');
  if (!(PROPERTY_FILES as readonly string[]).includes(property)) throw new WikiError('badinput', 'This property is not allowed here.');
  const name = fileName(/^(file|image)\s*:/i.test(file) ? file : `x:${file}`).trim();
  const [info, ent] = await Promise.all([commonsFiles([name]), entities([qid])]);
  const p = info.get(name);
  if (!p?.imageinfo) throw new WikiError('missingtitle', `File:${name} is not on Commons.`);
  const e = ent.get(qid);
  if (!e) throw new WikiError('missingtitle', `${qid} does not exist.`);
  if (claimStrings(e, property).length) throw new WikiError('exists', `${qid} already has ${property}.`);
  const api = config.wikidataApi;
  const csrf = await csrfToken(api, token);
  const data = { claims: [{ type: 'statement', rank: 'normal', mainsnak: { snaktype: 'value', property, datavalue: { type: 'string', value: fileName(p.title) } } }] };
  const d = await authedCall(api, { action: 'wbeditentity', id: qid, data: JSON.stringify(data), summary, baserevid: baserevid || undefined, token: csrf }, token, true);
  return { lastrevid: d.entity?.lastrevid ?? null };
}
