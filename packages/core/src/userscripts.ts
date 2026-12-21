import { authedCall, csrfToken, type Token } from './auth';
import { call } from './http';
import type { SiteInfo } from './sites';

export interface UserScript { id: string; name: string; code: string | null; doc: string | null; desc: string; section: string[]; kind: 'js' | 'css' | 'other'; forkOf: string | null }
export interface ScriptRef { wiki: string; title: string }
export interface InstalledScript extends ScriptRef { key: string; line: number; enabled: boolean; kind: 'js' | 'css'; raw: string }
export interface ScriptChanges { add?: ScriptRef[]; remove?: string[]; disable?: string[]; enable?: string[] }
export interface ScriptChangeResult { text: string; added: string[]; removed: string[]; toggled: string[]; already: string[] }
export interface Gadget { id: string; name: string; desc: string; section: string; default: boolean; hidden: boolean; enabled: boolean; rights: string[] }

export const hostOf = (site: SiteInfo): string => site.server.replace(/^(?:https?:)?\/\//, '').replace(/\/.*$/, '');

function splitTop(body: string): string[] {
  const out: string[] = [];
  let curly = 0;
  let square = 0;
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const two = body.slice(i, i + 2);
    if (two === '{{' || two === '}}' || two === '[[' || two === ']]') {
      if (two === '{{') curly++;
      else if (two === '}}') curly--;
      else if (two === '[[') square++;
      else square--;
      cur += two;
      i++;
      continue;
    }
    if (body[i] === '|' && !curly && !square) { out.push(cur); cur = ''; continue; }
    cur += body[i];
  }
  out.push(cur);
  return out;
}

function closeOf(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === '{' && text[i + 1] === '{') { depth++; i++; continue; }
    if (text[i] === '}' && text[i + 1] === '}') {
      depth--;
      i++;
      if (!depth) return i + 1;
    }
  }
  return text.length;
}

export function scriptPlainText(s: string): string {
  let t = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/g, '');
  for (let n = 0; n < 10 && /\{\{/.test(t); n++) {
    t = t.replace(/\{\{([^{}]*)\}\}/g, (_m, inner: string) => {
      const parts = inner.split('|').map((p) => p.trim());
      const name = parts[0].toLowerCase();
      const pos = parts.slice(1).filter((p) => !/^[\w ]+=/.test(p));
      if (/^(keypress|key press|kbd)$/.test(name)) return pos.join('+');
      if (/^(tl|tlx|tlg|template link)$/.test(name)) return `{{${pos[0] ?? ''}}}`;
      return pos.join(' ');
    });
  }
  t = t.replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[(?:https?:)?\/\/[^\s\]]+\s+([^\]]+)\]/g, '$1').replace(/\[(?:https?:)?\/\/[^\s\]]+\]/g, '');
  t = t.replace(/'{2,5}/g, '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  return t.replace(/\s+/g, ' ').trim();
}

const baseName = (p: string) => p.replace(/^.*\//, '').replace(/\.(js|css)$/i, '').replace(/^.*:/, '');

export function parseScriptList(wikitext: string, rowTemplate = 'user script table row'): UserScript[] {
  const out: UserScript[] = [];
  const section: string[] = [];
  const name = rowTemplate.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ _]+/g, '[ _]+');
  const re = new RegExp(`^(={2,6})\\s*(.+?)\\s*\\1\\s*$|\\{\\{\\s*${name}\\s*\\|`, 'gim');
  const seen = new Map<string, number>();
  let top: UserScript | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(wikitext))) {
    if (m[1]) {
      const level = m[1].length - 2;
      section.length = level;
      section[level] = scriptPlainText(m[2]);
      continue;
    }
    const end = closeOf(wikitext, m.index);
    re.lastIndex = end;
    const params: Record<string, string> = {};
    for (const p of splitTop(wikitext.slice(m.index + 2, end - 2)).slice(1)) {
      const eq = p.indexOf('=');
      if (eq > 0) params[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).trim();
    }
    const code = params.code || null;
    const doc = params.doc || null;
    if (!code && !doc && !params.name) continue;
    const indent = Number(params.indent) > 0;
    const s: UserScript = {
      id: code || doc || `${section.join('/')}/${params.name}`,
      name: params.name || baseName(code || doc || '') || '?',
      code, doc,
      desc: scriptPlainText(params.desc || params.description || ''),
      section: section.filter(Boolean),
      kind: code ? (/\.css$/i.test(code) ? 'css' : /\.js$/i.test(code) ? 'js' : 'other') : 'other',
      forkOf: indent && top ? top.name : null,
    };
    const n = seen.get(s.id) || 0;
    seen.set(s.id, n + 1);
    if (n) s.id = `${s.id}#${n + 1}`;
    if (!indent) top = s;
    out.push(s);
  }
  return out;
}

const PROJECT_HOSTS: Record<string, string> = {
  m: 'meta.wikimedia.org', meta: 'meta.wikimedia.org', mw: 'www.mediawiki.org', mediawiki: 'www.mediawiki.org',
  c: 'commons.wikimedia.org', commons: 'commons.wikimedia.org', d: 'www.wikidata.org', wikidata: 'www.wikidata.org',
};

export function scriptLocation(page: string, home: string, nsNames: string[] = []): ScriptRef {
  const p = page.trim().replace(/^:/, '');
  const m = p.match(/^([a-z][a-z-]{0,11}):(.+)$/i);
  if (!m) return { wiki: home, title: p };
  const pre = m[1].toLowerCase();
  if (PROJECT_HOSTS[pre]) return { wiki: PROJECT_HOSTS[pre], title: m[2] };
  if (pre === 'w') return { wiki: home, title: m[2] };
  const ns = new Set(['user', 'mediawiki', 'wikipedia', 'project', 'template', 'module', 'help', 'file', 'category', 'special', 'draft', 'portal', ...nsNames.map((x) => x.toLowerCase())]);
  if (ns.has(pre)) return { wiki: home, title: p };
  const family = home.replace(/^[^.]+\./, '');
  return /^[a-z]{2,3}(?:-[a-z]+)?$/.test(pre) ? { wiki: `${pre}.${family}`, title: m[2] } : { wiki: home, title: p };
}

export const scriptKey = (r: ScriptRef) => `${r.wiki}|${r.title.replace(/_/g, ' ').trim()}`;

const unquote = (s: string) => s.replace(/^\s*['"]|['"]\s*$/g, '');

function refFromUrl(url: string, home: string): ScriptRef | null {
  let u: URL;
  try { u = new URL(url.trim().replace(/^\/\//, 'https://'), `https://${home}`); } catch { return null; }
  const title = u.searchParams.get('title') || (u.pathname.startsWith('/wiki/') ? decodeURIComponent(u.pathname.slice(6)) : '');
  return title ? { wiki: u.host, title: title.replace(/_/g, ' ') } : null;
}

export function parseImports(text: string, home: string): InstalledScript[] {
  const out: InstalledScript[] = [];
  text.split('\n').forEach((raw, line) => {
    const off = /^\s*\/\//.test(raw);
    const code = raw.replace(/^\s*(\/\/\s*)+/, '');
    let ref: ScriptRef | null = null;
    let kind: 'js' | 'css' = 'js';
    let m = code.match(/^\s*(?:window\.)?importScript\s*\(\s*(['"][^'"]+['"])\s*\)/);
    if (m) ref = { wiki: home, title: unquote(m[1]).replace(/_/g, ' ') };
    if (!ref && (m = code.match(/^\s*(?:window\.)?importStylesheet\s*\(\s*(['"][^'"]+['"])\s*\)/))) {
      ref = { wiki: home, title: unquote(m[1]).replace(/_/g, ' ') };
      kind = 'css';
    }
    if (!ref && (m = code.match(/^\s*(?:mw\.loader\.load|importScriptURI|importStylesheetURI)\s*\(\s*(['"][^'"]+['"])\s*(?:,\s*(['"][^'"]+['"]))?\s*\)/))) {
      ref = refFromUrl(unquote(m[1]), home);
      if (/text\/css/.test(m[2] || '') || /ctype=text\/css/.test(m[1]) || /^\s*importStylesheetURI/.test(code)) kind = 'css';
    }
    if (!ref) return;
    if (/\.css$/i.test(ref.title)) kind = 'css';
    out.push({ ...ref, key: scriptKey(ref), line, enabled: !off, kind, raw });
  });
  return out;
}

export function importLine(ref: ScriptRef): string {
  const title = encodeURIComponent(ref.title.replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':');
  const css = /\.css$/i.test(ref.title);
  const url = `//${ref.wiki}/w/index.php?title=${title}&action=raw&ctype=text/${css ? 'css' : 'javascript'}`;
  return css ? `mw.loader.load('${url}', 'text/css'); // [[${ref.title}]] @ ${ref.wiki}` : `mw.loader.load('${url}'); // [[${ref.title}]] @ ${ref.wiki}`;
}

const uncomment = (s: string) => s.replace(/^(\s*)(\/\/\s*)+/, '$1');

export function applyScriptChanges(text: string, home: string, ch: ScriptChanges): ScriptChangeResult {
  const lines = text.split('\n');
  const installed = parseImports(text, home);
  const remove = new Set(ch.remove || []);
  const disable = new Set(ch.disable || []);
  const enable = new Set(ch.enable || []);
  const removed: string[] = [];
  const toggled: string[] = [];
  const drop = new Set<number>();
  for (const s of installed) {
    if (remove.has(s.key)) { drop.add(s.line); removed.push(s.key); continue; }
    if (disable.has(s.key) && s.enabled) { lines[s.line] = `// ${lines[s.line]}`; toggled.push(s.key); }
    if (enable.has(s.key) && !s.enabled) { lines[s.line] = uncomment(lines[s.line]); toggled.push(s.key); }
  }
  const have = new Map(installed.filter((s) => !remove.has(s.key)).map((s) => [s.key, s]));
  const added: string[] = [];
  const already: string[] = [];
  const extra: string[] = [];
  for (const ref of ch.add || []) {
    const key = scriptKey(ref);
    const s = have.get(key);
    if (s) {
      if (!s.enabled && !toggled.includes(key)) { lines[s.line] = uncomment(lines[s.line]); toggled.push(key); }
      else already.push(key);
      continue;
    }
    extra.push(importLine(ref));
    have.set(key, { ...ref, key, line: -1, enabled: true, kind: 'js', raw: '' });
    added.push(key);
  }
  const kept = lines.filter((_, i) => !drop.has(i));
  if (extra.length) {
    while (kept.length && kept[kept.length - 1].trim() === '') kept.pop();
    kept.push(...extra);
  }
  let out = kept.join('\n');
  if (out && !out.endsWith('\n') && (extra.length || text.endsWith('\n'))) out += '\n';
  return { text: out, added, removed, toggled, already };
}

export async function scriptDirectory(api: string, page: string, rowTemplate?: string): Promise<{ title: string; scripts: UserScript[] }> {
  const d = await call(api, { action: 'query', titles: page, prop: 'revisions', rvprop: 'content', rvslots: 'main', redirects: true });
  const p = d.query?.pages?.[0];
  const text = p?.revisions?.[0]?.slots?.main?.content;
  if (!p || p.missing || typeof text !== 'string') return { title: page, scripts: [] };
  return { title: p.title, scripts: parseScriptList(text, rowTemplate) };
}

export async function siteGadgets(site: SiteInfo, lang: string, token?: Token): Promise<Gadget[]> {
  const d = await call(site.api, { action: 'query', list: 'gadgets', gaprop: 'id|desc|metadata', uselang: lang });
  let options: Record<string, unknown> = {};
  if (token) {
    const u = await authedCall(site.api, { action: 'query', meta: 'userinfo', uiprop: 'options' }, token).catch(() => null);
    options = u?.query?.userinfo?.options || {};
  }
  const cats = await call(site.api, { action: 'query', list: 'gadgetcategories', gcprop: 'name|members', uselang: lang }).catch(() => null);
  const sectionOf = new Map<string, string>();
  for (const c of cats?.query?.gadgetcategories || []) for (const id of c.members || []) sectionOf.set(id, String(c.name || ''));
  return (d.query?.gadgets || []).map((g: any) => {
    const id = String(g.id);
    const set = g.metadata?.settings || {};
    const on = options[`gadget-${id}`];
    const isDefault = !!set.default;
    return {
      id,
      name: id.replace(/[-_]/g, ' '),
      desc: String(g.desc || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
      section: sectionOf.get(id) || String(set.category || ''),
      default: isDefault,
      hidden: !!set.hidden,
      enabled: on === undefined ? isDefault : on === true || on === 1 || on === '1',
      rights: Array.isArray(set.rights) ? set.rights.map(String) : [],
    };
  });
}

export async function setGadgets(site: SiteInfo, token: Token, changes: Record<string, boolean>): Promise<number> {
  const list = Object.entries(changes).filter(([id]) => /^[\w.-]{1,100}$/.test(id));
  if (!list.length) return 0;
  const csrf = await csrfToken(site.api, token);
  await authedCall(site.api, { action: 'options', change: list.map(([id, on]) => `gadget-${id}=${on ? 1 : 0}`).join('|'), token: csrf }, token, true);
  return list.length;
}
