import { config } from './config';
import { call, chunks, WikiError, type Params } from './http';
import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { NS, splitTitle, type SiteInfo } from './sites';

export const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';

const ARRAY_PROPS = ['templates', 'categories', 'fileusage', 'images', 'revisions', 'imageinfo', 'redirects', 'globalusage', 'duplicatefiles'];

export async function queryBatch(api: string, params: Params, cont: Record<string, string> | null = null): Promise<{ pages: any[]; cont: Record<string, string> | null }> {
  const byKey = new Map<string, any>();
  let c: Record<string, string> = cont || {};
  for (let i = 0; i < 50; i++) {
    const d = await call(api, { ...params, ...c });
    for (const p of d.query?.pages || []) {
      const key = String(p.pageid ?? p.title);
      const have = byKey.get(key);
      if (!have) { byKey.set(key, { ...p }); continue; }
      for (const [k, v] of Object.entries(p)) {
        if (ARRAY_PROPS.includes(k) && Array.isArray(v)) have[k] = [...(have[k] || []), ...v];
        else if (have[k] === undefined) have[k] = v;
      }
    }
    if (d.batchcomplete || !d.continue) return { pages: [...byKey.values()], cont: d.continue || null };
    c = d.continue;
  }
  return { pages: [...byKey.values()], cont: null };
}

const sha1Of = (p: any): string | null => p?.imageinfo?.[0]?.sha1 || null;
const thumbOf = (p: any): string | null => p?.imageinfo?.[0]?.thumburl || null;
export const fileBaseName = (title: string) => title.slice(title.indexOf(':') + 1);

export function filePrefix(site: SiteInfo): string {
  return site.namespaces.get(NS.file)?.name || 'File';
}

function fileTitle(site: SiteInfo, input: string): string {
  const raw = input.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const { ns, rest } = splitTitle(site, raw);
  const name = ns === NS.file ? rest : /^(file|image)\s*:/i.test(raw) ? raw.slice(raw.indexOf(':') + 1).trim() : raw;
  if (!name) throw new WikiError('badtitle', 'Give a file name.');
  return `${filePrefix(site)}:${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

export interface MediaRights {
  loggedIn: boolean; username: string | null; groups: string[]; blocked: boolean;
  can: { delete: boolean; protect: boolean; upload: boolean; reupload: boolean; revert: boolean };
  missingGrants: string[];
}

const RIGHT_KEYS = ['delete', 'protect', 'upload', 'reupload'] as const;

export async function mediaRights(site: SiteInfo, token: Token | null): Promise<MediaRights> {
  const none: MediaRights = { loggedIn: false, username: null, groups: [], blocked: false, can: { delete: false, protect: false, upload: false, reupload: false, revert: false }, missingGrants: [] };
  if (!token) return none;
  const d = await authedCall(site.api, { action: 'query', meta: 'userinfo', uiprop: 'rights|groups|blockinfo' }, token);
  const u = d.query?.userinfo || {};
  if (u.anon !== undefined || !u.id) return none;
  const rights = new Set<string>(u.rights || []);
  const full = await call(site.api, { action: 'query', list: 'users', ususers: u.name, usprop: 'rights' }).catch(() => null);
  const fullRights = new Set<string>(full?.query?.users?.[0]?.rights || []);
  const can = { delete: rights.has('delete'), protect: rights.has('protect'), upload: rights.has('upload'), reupload: rights.has('reupload'), revert: rights.has('reupload') };
  return {
    loggedIn: true, username: u.name, groups: (u.groups || []).filter((g: string) => g !== '*'), blocked: !!u.blockid, can,
    missingGrants: RIGHT_KEYS.filter((r) => fullRights.has(r) && !rights.has(r)),
  };
}

export interface ReasonGroup { group: string; reasons: string[] }

export function parseReasonDropdown(text: string): ReasonGroup[] {
  const out: ReasonGroup[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const m = /^(\*+)\s*(.+)$/.exec(line);
    if (!m) continue;
    if (m[1].length === 1) out.push({ group: m[2].trim(), reasons: [] });
    else {
      if (!out.length) out.push({ group: '', reasons: [] });
      out[out.length - 1].reasons.push(m[2].trim());
    }
  }
  return out.filter((g) => g.reasons.length || g.group);
}

export async function deleteReasons(site: SiteInfo): Promise<ReasonGroup[]> {
  const d = await call(site.api, { action: 'query', meta: 'allmessages', ammessages: 'filedelete-reason-dropdown', amlang: site.lang });
  const m = d.query?.allmessages?.[0];
  if (!m || m.missing !== undefined) return [];
  return parseReasonDropdown(String(m.content ?? m['*'] ?? ''));
}

export async function protectLevels(site: SiteInfo): Promise<string[]> {
  const d = await call(site.api, { action: 'query', meta: 'siteinfo', siprop: 'restrictions' });
  const levels: string[] = d.query?.restrictions?.levels || ['', 'autoconfirmed', 'sysop'];
  return levels;
}

function normName(s: string): string {
  const t = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function templateArg(text: string, names: string[], keys: string[] = ['1', 'filename', 'file']): string | null | undefined {
  const wanted = new Set(names.map((n) => normName(n).toLowerCase()));
  for (const m of text.matchAll(/\{\{\s*([^{}|]+?)\s*(\|[^{}]*)?\}\}/g)) {
    let name = normName(m[1]);
    const colon = name.indexOf(':');
    if (colon > 0 && !wanted.has(name.toLowerCase())) name = normName(name.slice(colon + 1));
    if (!wanted.has(name.toLowerCase())) continue;
    const args = (m[2] || '').split('|').slice(1);
    let pos = 0;
    for (const a of args) {
      const eq = a.indexOf('=');
      if (eq < 0) { pos++; if (keys.includes(String(pos)) && a.trim()) return a.trim(); continue; }
      if (keys.includes(a.slice(0, eq).trim().toLowerCase()) && a.slice(eq + 1).trim()) return a.slice(eq + 1).trim();
    }
    return null;
  }
  return undefined;
}

export async function nowCommonsTemplate(site: SiteInfo): Promise<string | null> {
  for (const [db, title] of [['commonswiki', 'Template:NowCommons'], ['enwiki', 'Template:Now Commons']]) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', sites: db, titles: title, props: 'sitelinks', sitefilter: site.dbname }).catch(() => null);
    for (const e of Object.values<any>(d?.entities || {})) {
      const t = e?.sitelinks?.[site.dbname]?.title;
      if (t) return t;
    }
  }
  return null;
}

export interface NowCommonsItem {
  title: string; name: string; thumb: string | null; localSha1: string | null; uploader: string | null;
  commonsName: string; commonsExists: boolean; commonsSha1: string | null; commonsThumb: string | null; same: boolean; sameName: boolean; usage: number;
}

async function templateNames(site: SiteInfo, template: string): Promise<{ title: string; names: string[] }> {
  const d = await call(site.api, { action: 'query', titles: template, prop: 'redirects', rdlimit: 'max', redirects: true });
  const p = d.query?.pages?.[0];
  if (!p || p.missing) throw new WikiError('missingtitle', `${template} does not exist on ${site.dbname}.`);
  const all = [p.title, ...(p.redirects || []).map((r: any) => r.title)];
  return { title: p.title, names: all.map((t: string) => fileBaseName(t)) };
}

function stripFilePrefix(site: SiteInfo, name: string): string {
  const raw = name.replace(/_/g, ' ').trim();
  const colon = raw.indexOf(':');
  if (colon > 0) {
    const pre = raw.slice(0, colon).trim().toLowerCase();
    if (pre === 'file' || pre === 'image' || site.lookup.get(pre) === NS.file) return normName(raw.slice(colon + 1));
  }
  return normName(raw);
}

export async function commonsFiles(names: string[], width = 120): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  for (const part of chunks([...new Set(names)], 50)) {
    const d = await call(COMMONS_API, { action: 'query', titles: part.map((n) => `File:${n}`).join('|'), prop: 'imageinfo', iiprop: 'sha1|url|size|mime', iiurlwidth: width });
    const norm = new Map<string, string>((d.query?.normalized || []).map((x: any) => [x.to, x.from]));
    for (const p of d.query?.pages || []) {
      const asked = norm.get(p.title) || p.title;
      out.set(fileBaseName(asked), p);
      out.set(fileBaseName(p.title), p);
    }
  }
  return out;
}

export async function nowCommonsReport(site: SiteInfo, opts: { template?: string; limit?: number } = {}): Promise<{ template: string | null; items: NowCommonsItem[]; truncated: boolean }> {
  const tpl = opts.template?.trim() || (await nowCommonsTemplate(site));
  if (!tpl) return { template: null, items: [], truncated: false };
  const tplTitle = splitTitle(site, tpl).ns === NS.template ? tpl : `${site.namespaces.get(NS.template)?.name || 'Template'}:${tpl}`;
  const { title, names } = await templateNames(site, tplTitle);
  const limit = Math.max(1, Math.min(500, opts.limit || 200));
  const titles: string[] = [];
  let cont: Record<string, string> = {};
  let truncated = false;
  for (let i = 0; i < 20; i++) {
    const d = await call(site.api, { action: 'query', list: 'embeddedin', eititle: title, einamespace: NS.file, eilimit: 'max', ...cont });
    for (const p of d.query?.embeddedin || []) titles.push(p.title);
    if (titles.length >= limit) { truncated = titles.length > limit || !!d.continue; break; }
    if (!d.continue) break;
    cont = d.continue;
  }
  const items: NowCommonsItem[] = [];
  for (const part of chunks(titles.slice(0, limit), 50)) {
    const { pages } = await queryBatch(site.api, {
      action: 'query', titles: part.join('|'), prop: 'imageinfo|revisions|fileusage', iiprop: 'sha1|user|url', iiurlwidth: 120,
      rvprop: 'content', rvslots: 'main', fulimit: 'max',
    });
    const wanted = pages.map((p) => {
      const text = String(p.revisions?.[0]?.slots?.main?.content ?? '');
      const arg = templateArg(text, names);
      return { p, commonsName: arg ? stripFilePrefix(site, arg) : normName(fileBaseName(p.title)) };
    });
    const remote = await commonsFiles(wanted.map((w) => w.commonsName));
    for (const { p, commonsName } of wanted) {
      const r = remote.get(commonsName);
      const local = p.imagerepository === 'local' || (p.imageinfo && p.imagerepository !== 'shared') ? sha1Of(p) : null;
      const cs = r && !r.missing ? sha1Of(r) : null;
      items.push({
        title: p.title, name: fileBaseName(p.title), thumb: thumbOf(p), localSha1: local, uploader: p.imageinfo?.[0]?.user || null,
        commonsName, commonsExists: !!(r && !r.missing && r.imageinfo), commonsSha1: cs, commonsThumb: r ? thumbOf(r) : null,
        same: !!local && !!cs && local === cs, sameName: normName(fileBaseName(p.title)) === commonsName, usage: (p.fileusage || []).length,
      });
    }
  }
  return { template: title, items, truncated };
}

export interface UploadScanItem {
  title: string; name: string; thumb: string | null; uploader: string | null; timestamp: string | null; revid: number | null;
  noLicense: boolean; noSource: boolean; noDescription: boolean; tagged: string[];
}

export async function licenseTemplates(site: SiteInfo, category: string): Promise<Set<string>> {
  const out = new Set<string>();
  const catNs = site.namespaces.get(NS.category)?.name || 'Category';
  const first = splitTitle(site, category).ns === NS.category ? category : `${catNs}:${category}`;
  const queue = [first];
  const seen = new Set<string>();
  for (let depth = 0; queue.length && depth < 3; depth++) {
    const level = queue.splice(0);
    for (const cat of level) {
      if (seen.has(cat)) continue;
      seen.add(cat);
      let cont: Record<string, string> = {};
      for (let i = 0; i < 20; i++) {
        const d = await call(site.api, { action: 'query', list: 'categorymembers', cmtitle: cat, cmnamespace: `${NS.template}|${NS.category}`, cmlimit: 'max', ...cont });
        for (const m of d.query?.categorymembers || []) {
          if (m.ns === NS.template) out.add(m.title);
          else if (m.ns === NS.category && seen.size < 60) queue.push(m.title);
        }
        if (!d.continue) break;
        cont = d.continue;
      }
    }
  }
  return out;
}

export function stripTemplates(text: string): string {
  let s = text.replace(/<!--[\s\S]*?-->/g, '');
  for (let i = 0; i < 10; i++) {
    const next = s.replace(/\{\{[^{}]*\}\}/g, '');
    if (next === s) break;
    s = next;
  }
  return s;
}

function paramValue(text: string, names: string[]): string | null {
  for (const n of names) {
    const m = new RegExp(`\\|\\s*${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=([^|]*(?:\\{\\{[^{}]*\\}\\}[^|]*)*)`, 'i').exec(text);
    if (m) return m[1].replace(/\}\}\s*$/, '').trim();
  }
  return null;
}

export function hasSource(text: string, sourceParams: string[] = ['source', 'উৎস']): boolean {
  const v = paramValue(text, sourceParams);
  if (v !== null) return !!v.replace(/<!--[\s\S]*?-->/g, '').trim();
  return /https?:\/\/|\{\{\s*own|own work|নিজস্ব কাজ/i.test(text);
}

export function hasDescription(text: string, descParams: string[] = ['description', 'বিবরণ']): boolean {
  const v = paramValue(text, descParams);
  if (v !== null && v.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\{\s*\w{2,3}\s*\|\s*(1\s*=\s*)?\}\}/g, '').trim()) return true;
  const rest = stripTemplates(text).replace(/\[\[[^\]|]+:[^\]]*\]\]/g, '').replace(/^=+.*=+\s*$/gm, '').replace(/__\w+__/g, '').replace(/\s+/g, ' ').trim();
  return rest.length >= 10;
}

export async function scanUploads(site: SiteInfo, opts: { limit?: number; licenseCategory?: string; tagTemplates?: string[]; sourceParams?: string[]; descParams?: string[] } = {}): Promise<{ items: UploadScanItem[]; scanned: number; licenseTemplates: number }> {
  const limit = Math.max(1, Math.min(500, opts.limit || 100));
  const lic = opts.licenseCategory?.trim() ? await licenseTemplates(site, opts.licenseCategory.trim()) : new Set<string>();
  const tplNs = site.namespaces.get(NS.template)?.name || 'Template';
  const tags = (opts.tagTemplates || []).map((t) => (splitTitle(site, t).ns === NS.template ? normName(t) : `${tplNs}:${normName(t)}`));
  const items: UploadScanItem[] = [];
  let cont: Record<string, string> | null = null;
  let scanned = 0;
  for (let round = 0; round < 20 && scanned < limit; round++) {
    const { pages, cont: next } = await queryBatch(site.api, {
      action: 'query', generator: 'allimages', gaisort: 'timestamp', gaidir: 'descending', gailimit: Math.min(50, limit - scanned),
      prop: 'templates|revisions|imageinfo', tlnamespace: NS.template, tllimit: 'max', rvprop: 'content|ids', rvslots: 'main', iiprop: 'user|timestamp|url', iiurlwidth: 120,
    }, cont);
    pages.sort((a, b) => String(b.imageinfo?.[0]?.timestamp || '').localeCompare(String(a.imageinfo?.[0]?.timestamp || '')));
    for (const p of pages) {
      scanned++;
      const text = String(p.revisions?.[0]?.slots?.main?.content ?? '');
      const used: string[] = (p.templates || []).map((x: any) => x.title);
      const noLicense = lic.size > 0 && !used.some((x) => lic.has(x));
      const noSource = !hasSource(text, opts.sourceParams);
      const noDescription = !hasDescription(text, opts.descParams);
      if (!noLicense && !noSource && !noDescription) continue;
      items.push({
        title: p.title, name: fileBaseName(p.title), thumb: thumbOf(p), uploader: p.imageinfo?.[0]?.user || null, timestamp: p.imageinfo?.[0]?.timestamp || null,
        revid: p.revisions?.[0]?.revid || null, noLicense, noSource, noDescription, tagged: used.filter((x) => tags.includes(x)).map(fileBaseName),
      });
    }
    if (!next) break;
    cont = next;
  }
  return { items, scanned, licenseTemplates: lic.size };
}

export interface DuplicateGroup { sha1: string; size: number; files: { name: string; timestamp: string | null }[] }

export async function duplicateFiles(site: SiteInfo, opts: { limit?: number } = {}): Promise<{ groups: DuplicateGroup[]; scanned: number; truncated: boolean }> {
  const limit = Math.max(500, Math.min(50000, opts.limit || 5000));
  const bySha = new Map<string, DuplicateGroup>();
  let scanned = 0;
  let cont: Record<string, string> = {};
  let truncated = false;
  for (let i = 0; i < 200; i++) {
    const d = await call(site.api, { action: 'query', list: 'allimages', aiprop: 'sha1|size|timestamp', ailimit: 'max', aisort: 'name', ...cont });
    for (const f of d.query?.allimages || []) {
      scanned++;
      if (!f.sha1) continue;
      const g: DuplicateGroup = bySha.get(f.sha1) || { sha1: f.sha1, size: Number(f.size) || 0, files: [] };
      g.files.push({ name: String(f.name).replace(/_/g, ' '), timestamp: f.timestamp || null });
      bySha.set(f.sha1, g);
    }
    if (!d.continue) break;
    if (scanned >= limit) { truncated = true; break; }
    cont = d.continue;
  }
  const groups = [...bySha.values()].filter((g) => g.files.length > 1).sort((a, b) => b.files.length - a.files.length || b.size - a.size);
  return { groups, scanned, truncated };
}

export interface UnusedFile { title: string; name: string; thumb: string | null; size: number; timestamp: string | null; uploader: string | null }

export async function unusedInCategory(site: SiteInfo, category: string, opts: { limit?: number } = {}): Promise<{ items: UnusedFile[]; scanned: number; truncated: boolean }> {
  const catNs = site.namespaces.get(NS.category)?.name || 'Category';
  const cat = splitTitle(site, category).ns === NS.category ? category : `${catNs}:${category}`;
  const limit = Math.max(1, Math.min(2000, opts.limit || 500));
  const items: UnusedFile[] = [];
  let scanned = 0;
  let cont: Record<string, string> | null = null;
  let truncated = false;
  for (let round = 0; round < 100; round++) {
    const { pages, cont: next } = await queryBatch(site.api, {
      action: 'query', generator: 'categorymembers', gcmtitle: cat, gcmtype: 'file', gcmlimit: 50,
      prop: 'fileusage|imageinfo', fulimit: 'max', iiprop: 'size|timestamp|user|url', iiurlwidth: 120,
    }, cont);
    for (const p of pages) {
      scanned++;
      if ((p.fileusage || []).length) continue;
      const ii = p.imageinfo?.[0] || {};
      items.push({ title: p.title, name: fileBaseName(p.title), thumb: ii.thumburl || null, size: Number(ii.size) || 0, timestamp: ii.timestamp || null, uploader: ii.user || null });
    }
    if (!next) break;
    if (scanned >= limit) { truncated = true; break; }
    cont = next;
  }
  return { items, scanned, truncated };
}

export interface FileVersion { timestamp: string; user: string | null; comment: string; sha1: string | null; size: number; archivename: string | null; thumb: string | null; url: string | null; current: boolean }
export interface FileHistory { title: string; exists: boolean; local: boolean; versions: FileVersion[]; protection: { type: string; level: string; expiry: string }[] }

export async function fileHistory(site: SiteInfo, input: string): Promise<FileHistory> {
  const t = fileTitle(site, input);
  const d = await call(site.api, { action: 'query', titles: t, prop: 'imageinfo|info', inprop: 'protection', iilimit: 50, iiprop: 'timestamp|user|comment|sha1|size|archivename|url', iiurlwidth: 120 });
  const p = d.query?.pages?.[0] || {};
  const versions: FileVersion[] = (p.imageinfo || []).map((v: any, k: number) => ({
    timestamp: v.timestamp, user: v.user || null, comment: v.comment || '', sha1: v.sha1 || null, size: Number(v.size) || 0,
    archivename: v.archivename || null, thumb: v.thumburl || null, url: v.url || null, current: k === 0,
  }));
  return { title: p.title || t, exists: !p.missing || !!p.imageinfo, local: p.imagerepository === 'local', versions, protection: p.protection || [] };
}

export async function verifyCommonsCopy(site: SiteInfo, input: string, commonsName: string): Promise<{ same: boolean; localSha1: string | null; commonsSha1: string | null; usage: number; sameName: boolean }> {
  const t = fileTitle(site, input);
  const name = normName(commonsName.replace(/^(file|image)\s*:/i, ''));
  const [local, remote] = await Promise.all([
    queryBatch(site.api, { action: 'query', titles: t, prop: 'imageinfo|fileusage', iiprop: 'sha1', fulimit: 'max' }),
    commonsFiles([name]),
  ]);
  const lp = local.pages[0];
  const localSha1 = lp && lp.imagerepository === 'local' ? sha1Of(lp) : null;
  const rp = remote.get(name);
  const commonsSha1 = rp && !rp.missing ? sha1Of(rp) : null;
  return { same: !!localSha1 && localSha1 === commonsSha1, localSha1, commonsSha1, usage: (lp?.fileusage || []).length, sameName: normName(fileBaseName(t)) === name };
}

export async function deleteFile(site: SiteInfo, token: Token, input: string, reason: string): Promise<{ title: string; logid: number | null }> {
  const t = fileTitle(site, input);
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, { action: 'delete', title: t, reason, token: csrf }, token, true);
  pageChanged(site.dbname, t);
  return { title: d.delete?.title || t, logid: d.delete?.logid ?? null };
}

export async function revertFile(site: SiteInfo, token: Token, input: string, archivename: string, comment: string): Promise<{ title: string }> {
  const t = fileTitle(site, input);
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, { action: 'filerevert', filename: fileBaseName(t), archivename, comment, token: csrf }, token, true);
  if (d.filerevert?.result && d.filerevert.result !== 'Success') throw new WikiError('revertfailed', 'The file could not be reverted.');
  pageChanged(site.dbname, t);
  return { title: t };
}

export async function protectFile(site: SiteInfo, token: Token, input: string, o: { upload: string; move: string; expiry: string; reason: string }): Promise<{ title: string }> {
  const t = fileTitle(site, input);
  const csrf = await csrfToken(site.api, token);
  const lvl = (x: string) => x || 'all';
  await authedCall(site.api, { action: 'protect', title: t, protections: `upload=${lvl(o.upload)}|move=${lvl(o.move)}`, expiry: `${o.expiry}|${o.expiry}`, reason: o.reason, token: csrf }, token, true);
  return { title: t };
}

export function addTagText(text: string, template: string, params = ''): { text: string; changed: boolean; tag: string } {
  const name = normName(template.replace(/^\{\{\s*|\s*\}\}$/g, ''));
  const tag = `{{${name}${params ? `|${params}` : ''}}}`;
  const first = name.charAt(0);
  const re = new RegExp(`\\{\\{\\s*[${escRe(first.toUpperCase())}${escRe(first.toLowerCase())}]${escRe(name.slice(1)).replace(/ /g, '[ _]')}\\s*[|}]`);
  if (re.test(text)) return { text, changed: false, tag };
  return { text: `${tag}\n${text}`, changed: true, tag };
}

export interface DrStep { kind: 'subpage' | 'tag' | 'log' | 'notify'; title: string; exists: boolean; revid: number | null; before: string; after: string; summary: string }

function escRe(x: string): string { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const escPipe =(s: string) => s.replace(/\|/g, '{{!}}');

async function readCommons(titles: string[]): Promise<Map<string, { title: string; exists: boolean; revid: number | null; text: string }>> {
  const d = await call(COMMONS_API, { action: 'query', titles: titles.join('|'), prop: 'revisions', rvprop: 'content|ids', rvslots: 'main' });
  const out = new Map<string, { title: string; exists: boolean; revid: number | null; text: string }>();
  const norm = new Map<string, string>((d.query?.normalized || []).map((x: any) => [x.to, x.from]));
  for (const p of d.query?.pages || []) {
    const rev = p.revisions?.[0];
    const v = { title: p.title, exists: !p.missing, revid: rev?.revid ?? null, text: String(rev?.slots?.main?.content ?? '') };
    out.set(p.title, v);
    if (norm.has(p.title)) out.set(norm.get(p.title)!, v);
  }
  return out;
}

export const DR_PREFIX = 'Commons:Deletion requests/';

export async function deletionRequestPlan(fileInput: string, reason: string, now = new Date()): Promise<{ file: string; subpage: string; uploader: string | null; steps: DrStep[] }> {
  const name = normName(fileInput.replace(/^(file|image)\s*:/i, ''));
  if (!name) throw new WikiError('badtitle', 'Give a file name.');
  const why = reason.replace(/\s+/g, ' ').trim();
  if (!why) throw new WikiError('badinput', 'Give a reason.');
  const fileT = `File:${name}`;
  const fp = await call(COMMONS_API, { action: 'query', titles: fileT, prop: 'imageinfo|revisions', iiprop: 'user', iilimit: 'max', rvprop: 'content|ids', rvslots: 'main' });
  const page = fp.query?.pages?.[0];
  if (!page || page.missing || !page.imageinfo) throw new WikiError('missingtitle', `${fileT} is not on Commons.`);
  const uploader: string | null = page.imageinfo[page.imageinfo.length - 1]?.user || null;
  const fileText = String(page.revisions?.[0]?.slots?.main?.content ?? '');
  const candidates = [`${DR_PREFIX}${page.title}`, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${DR_PREFIX}${page.title} ${n}`)];
  const existing = await readCommons(candidates);
  const subTitle = candidates.find((c) => !existing.get(c)?.exists);
  if (!subTitle) throw new WikiError('drexists', 'Too many earlier deletion requests for this file; nominate it on Commons by hand.');
  const sub = subTitle.slice(DR_PREFIX.length);
  const y = now.getUTCFullYear();
  const mo = String(now.getUTCMonth() + 1).padStart(2, '0');
  const da = String(now.getUTCDate()).padStart(2, '0');
  const logT = `${DR_PREFIX}${y}/${mo}/${da}`;
  const talkT = uploader ? `User talk:${uploader}` : null;
  const others = await readCommons([logT, ...(talkT ? [talkT] : [])]);
  const log = others.get(logT)!;
  const talk = talkT ? others.get(talkT) : null;
  const steps: DrStep[] = [
    { kind: 'subpage', title: subTitle, exists: false, revid: null, before: '', after: `=== [[:${page.title}]] ===\n${why} ~~~~\n`, summary: `Starting deletion request for [[${page.title}]]` },
    {
      kind: 'tag', title: page.title, exists: true, revid: page.revisions?.[0]?.revid ?? null, before: fileText,
      after: `{{delete|reason=${escPipe(why)}|subpage=${sub}|day=${da}|month=${mo}|year=${y}}}\n${fileText}`, summary: `Nominating for deletion: [[${subTitle}]]`,
    },
    {
      kind: 'log', title: log.title, exists: log.exists, revid: log.revid, before: log.text,
      after: `${log.text.replace(/\s+$/, '')}${log.text.trim() ? '\n' : ''}{{${subTitle}}}\n`, summary: `Listing [[${subTitle}]]`,
    },
  ];
  if (talk) {
    steps.push({
      kind: 'notify', title: talk.title, exists: talk.exists, revid: talk.revid, before: talk.text,
      after: `${talk.text.replace(/\s+$/, '')}${talk.text.trim() ? '\n\n' : ''}{{subst:idw|1=${page.title}|2=${sub}}} ~~~~\n`, summary: `Notification of deletion request for [[${page.title}]]`,
    });
  }
  return { file: page.title, subpage: subTitle, uploader, steps };
}

export function drTitleAllowed(kind: DrStep['kind'], title: string, file: string): boolean {
  const t = title.replace(/_/g, ' ').trim();
  const f = `File:${normName(file.replace(/^(file|image)\s*:/i, ''))}`;
  if (kind === 'subpage') return t === `${DR_PREFIX}${f}` || new RegExp(`^${(DR_PREFIX + f).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} [2-9]$`).test(t);
  if (kind === 'tag') return t === f;
  if (kind === 'log') return /^Commons:Deletion requests\/\d{4}\/\d{2}\/\d{2}$/.test(t);
  return /^User talk:[^/#|[\]{}<>]+$/.test(t);
}
