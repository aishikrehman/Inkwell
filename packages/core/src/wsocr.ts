import { call, chunks, WikiError } from './http';
import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { config } from './config';
import { readPage } from './pages';
import { fullTitle, NS, type SiteInfo } from './sites';
import { indexStatus, proofreadConfig } from './wsindex';

export type OcrEngine = 'tesseract' | 'google';

export const OCR_URL = 'https://ocr.wmcloud.org/api.php';
export const MAX_OCR_PAGES = 1000;

export interface OcrPage {
  title: string;
  n: number | null;
  label: string;
  exists: boolean;
  quality: number | null;
  wanted: boolean;
}

export interface PageImage { title: string; file: string; page: number | null; url: string | null; width: number; height: number }

export interface PageParts { level: number | null; user: string; header: string; body: string; footer: string }

export const isOcrEngine = (v: unknown): v is OcrEngine => v === 'tesseract' || v === 'google';

const wantedByDefault = (exists: boolean, quality: number | null) => !exists || quality === 1;

export function splitPageTitle(title: string): { base: string; n: number | null } {
  const rest = title.slice(title.indexOf(':') + 1).trim();
  const m = rest.match(/^(.*)\/(\d+)$/);
  return m ? { base: m[1], n: Number(m[2]) } : { base: rest, n: null };
}

export async function ocrPagesOfIndex(site: SiteInfo, index: string): Promise<{ index: string; file: string; pages: OcrPage[]; truncated: boolean }> {
  const st = await indexStatus(site, index, MAX_OCR_PAGES);
  return {
    index: st.index,
    file: st.file,
    truncated: st.truncated,
    pages: st.rows.map((r) => ({ title: r.title, n: r.n, label: r.label, exists: r.exists, quality: r.quality, wanted: wantedByDefault(r.exists, r.quality) })),
  };
}

export async function rangeTitles(site: SiteInfo, file: string, from: number, to: number): Promise<string[]> {
  const cfg = await proofreadConfig(site);
  const raw = file.replace(/_/g, ' ').trim();
  const base = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1).trim() : raw;
  const a = Math.max(1, Math.min(from, to));
  const b = Math.min(Math.max(from, to), a + MAX_OCR_PAGES - 1);
  return Array.from({ length: b - a + 1 }, (_, i) => `${cfg.pagePrefix}:${base}/${a + i}`);
}

export async function ocrPageStatus(site: SiteInfo, titles: string[]): Promise<OcrPage[]> {
  const found = new Map<string, { exists: boolean; quality: number | null }>();
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'proofread' });
    const alias = new Map<string, string>();
    for (const n of d.query?.normalized || []) alias.set(n.to, n.from);
    for (const p of d.query?.pages || []) {
      const v = { exists: !p.missing && !p.invalid, quality: p.proofread?.quality !== undefined ? Number(p.proofread.quality) : null };
      found.set(alias.get(p.title) || p.title, v);
      found.set(p.title, v);
    }
  }
  return titles.map((title) => {
    const f = found.get(title) || { exists: false, quality: null };
    const { n } = splitPageTitle(title);
    return { title, n, label: n === null ? '' : String(n), exists: f.exists, quality: f.quality, wanted: wantedByDefault(f.exists, f.quality) };
  });
}

export async function pageImage(site: SiteInfo, title: string, width = 1500): Promise<PageImage> {
  const { base, n } = splitPageTitle(title);
  const file = fullTitle(site, NS.file, base);
  const w = Math.max(200, Math.min(4000, Math.round(width) || 1500));
  const d = await call(site.api, {
    action: 'query',
    titles: file,
    prop: 'imageinfo',
    iiprop: 'url|size|mime',
    ...(n !== null ? { iiurlparam: `page${n}-${w}px` } : { iiurlwidth: w }),
  });
  const p = d.query?.pages?.[0];
  const ii = p?.imageinfo?.[0];
  if (!ii) return { title, file: p?.title || file, page: n, url: null, width: 0, height: 0 };
  return { title, file: p.title, page: n, url: ii.thumburl || ii.url || null, width: ii.thumbwidth || ii.width || 0, height: ii.thumbheight || ii.height || 0 };
}

export async function runOcr(image: string, engine: OcrEngine, langs: string[]): Promise<string> {
  const u = new URL(OCR_URL);
  u.searchParams.set('engine', engine);
  for (const l of langs) u.searchParams.append('langs[]', l);
  u.searchParams.set('image', image);
  let res: Response;
  try {
    res = await fetch(u.toString(), { headers: { 'User-Agent': config.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(120_000) });
  } catch (err) {
    throw new WikiError('ocr', `OCR service: ${(err as Error).message}`);
  }
  const data = (await res.json().catch(() => null)) as { text?: unknown; error?: unknown } | null;
  if (!data) throw new WikiError('ocr', `OCR service: HTTP ${res.status}`);
  if (data.error) throw new WikiError('ocr', `OCR service: ${typeof data.error === 'string' ? data.error : JSON.stringify(data.error)}`);
  if (typeof data.text !== 'string') throw new WikiError('ocr', 'OCR service sent no text.');
  return data.text;
}

const QUALITY = /^\s*<pagequality\b([^>]*?)\/?>(?:\s*<\/pagequality>)?/i;
const attr = (s: string, name: string) => s.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s/>]+))`, 'i'))?.slice(1).find((x) => x !== undefined) ?? null;

export function parsePageText(text: string): PageParts {
  let rest = text;
  let header = '';
  let footer = '';
  let level: number | null = null;
  let user = '';
  const head = rest.match(/^<noinclude>([\s\S]*?)<\/noinclude>/);
  if (head) {
    let h = head[1];
    const q = h.match(QUALITY);
    if (q) {
      const lv = attr(q[1], 'level');
      level = lv !== null && /^\d$/.test(lv) ? Number(lv) : null;
      user = attr(q[1], 'user') || '';
      h = h.slice(q[0].length);
    }
    header = h;
    rest = rest.slice(head[0].length);
  }
  const foot = rest.match(/<noinclude>((?:(?!<noinclude>)[\s\S])*?)<\/noinclude>\s*$/);
  if (foot && foot.index !== undefined) {
    footer = foot[1];
    rest = rest.slice(0, foot.index);
  }
  return { level, user, header, body: rest, footer };
}

const xmlAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function buildPageText(parts: { level: number; user: string; header: string; body: string; footer: string }): string {
  return `<noinclude><pagequality level="${parts.level}" user="${xmlAttr(parts.user)}" />${parts.header}</noinclude>${parts.body}<noinclude>${parts.footer}</noinclude>`;
}

export interface OcrSaveInput { title: string; body: string; summary: string; header?: string; footer?: string; overwriteProofread?: boolean }
export interface OcrSaveResult { title: string; revid: number | null; nochange: boolean; created: boolean; text: string }

export async function planOcrPage(site: SiteInfo, input: { title: string; body: string; header?: string; footer?: string; user: string; overwriteProofread?: boolean }) {
  const page = await readPage(site, input.title);
  const body = input.body.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  if (!page) {
    return { exists: false, revid: undefined as number | undefined, text: buildPageText({ level: 1, user: input.user, header: input.header ?? '', body, footer: input.footer ?? '' }), level: null as number | null };
  }
  const parts = parsePageText(page.text);
  if ((parts.level ?? 1) > 1 && !input.overwriteProofread) throw new WikiError('proofread', `${page.title} is already proofread (level ${parts.level}); it was left alone.`);
  if (parts.level === 0 && !input.overwriteProofread) throw new WikiError('proofread', `${page.title} is marked as without text; it was left alone.`);
  return { exists: true, revid: page.revid, text: buildPageText({ level: 1, user: input.user, header: parts.header, body, footer: parts.footer }), level: parts.level };
}

export async function saveOcrPage(site: SiteInfo, token: Token, input: OcrSaveInput): Promise<OcrSaveResult> {
  const info = await authedCall(site.api, { action: 'query', meta: 'userinfo|tokens', type: 'csrf' }, token);
  const user = String(info.query?.userinfo?.name || '');
  const csrf = info.query?.tokens?.csrftoken || (await csrfToken(site.api, token));
  if (!user || info.query?.userinfo?.anon !== undefined) throw new WikiError('login', 'Log in first.');
  const plan = await planOcrPage(site, { ...input, user });
  const params = {
    action: 'edit',
    title: input.title,
    text: plan.text,
    summary: input.summary,
    assert: 'user',
    baserevid: plan.revid,
    createonly: plan.exists ? undefined : true,
    nocreate: plan.exists ? true : undefined,
    token: csrf,
  };
  let d: any;
  try {
    d = await authedCall(site.api, { ...params, contentmodel: 'proofread-page', contentformat: 'text/x-wiki' }, token, true);
  } catch (err) {
    if (!(err instanceof WikiError) || !/contentmodel|contentformat|badformat|badvalue|unknown_/i.test(err.code)) throw err;
    d = await authedCall(site.api, params, token, true);
  }
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || input.title);
  return { title: e.title || input.title, revid: e.newrevid ?? null, nochange: e.nochange !== undefined, created: !plan.exists, text: plan.text };
}
