import { splitParams } from './analyze';
import { call, WikiError } from './http';
import { readPage } from './pages';
import { NS, splitTitle, type SiteInfo } from './sites';
import { templateKey } from './filebatch';

export type StudioKind = 'template' | 'module';
export interface StudioCaps { templateSandbox: boolean; console: boolean; scribunto: boolean }
export interface StudioPage { title: string; kind: StudioKind; exists: boolean; revid: number | null; code: string; doc: { title: string; exists: boolean; revid: number | null; text: string }; templateData: string | null; params: string[] }
export interface PreviewResult { mode: 'sandbox' | 'substituted'; html: string; templates: string[] }
export interface ConsoleResult { type: 'normal' | 'error'; print: string; result: string; message: string; line: number | null; session: number | null }

export type ParamRule =
  | { type: 'rename'; from: string; to: string }
  | { type: 'merge'; from: string[]; to: string; sep: string }
  | { type: 'remove'; name: string; onlyEmpty: boolean }
  | { type: 'default'; name: string; value: string };
export interface MigrateResult { text: string; calls: number; log: string[]; conflicts: string[] }

const ANON_TOKEN = '+\\';
const MAX_CODE = 2 * 1024 * 1024;

export function studioKind(site: SiteInfo, title: string): StudioKind {
  return splitTitle(site, title).ns === NS.module ? 'module' : 'template';
}

export async function studioCaps(site: SiteInfo): Promise<StudioCaps> {
  const d = await call(site.api, { action: 'paraminfo', modules: 'parse|scribunto-console' }).catch(() => null);
  const mods: any[] = d?.paraminfo?.modules || [];
  const parse = mods.find((m) => m.name === 'parse');
  return {
    templateSandbox: !!parse?.parameters?.some((p: any) => p.name === 'templatesandboxtext'),
    console: mods.some((m) => m.name === 'scribunto-console'),
    scribunto: site.namespaces.has(NS.module),
  };
}

export function templateDataBlock(text: string): string | null {
  const m = text.match(/<templatedata\s*>([\s\S]*?)<\/templatedata\s*>/i);
  return m ? m[1].trim() : null;
}

export function setTemplateDataBlock(text: string, json: string): string {
  const block = `<templatedata>\n${json.trim()}\n</templatedata>`;
  if (/<templatedata\s*>[\s\S]*?<\/templatedata\s*>/i.test(text)) return text.replace(/<templatedata\s*>[\s\S]*?<\/templatedata\s*>/i, () => block);
  return `${text.replace(/\s+$/, '')}${text.trim() ? '\n\n' : ''}${block}\n`;
}

export function codeParams(code: string): string[] {
  const out: string[] = [];
  const clean = code.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<noinclude>[\s\S]*?(?:<\/noinclude>|$)/gi, '');
  for (const m of clean.matchAll(/\{\{\{([^{}|]*?)(?=[|}])/g)) {
    const n = m[1].trim();
    if (n && !out.includes(n)) out.push(n);
  }
  for (const m of clean.matchAll(/args\s*(?:\.\s*([A-Za-z_][\w]*)|\[\s*(['"])([^'"]+)\2\s*\])/g)) {
    const n = (m[1] || m[3] || '').trim();
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

export async function loadStudio(site: SiteInfo, title: string): Promise<StudioPage> {
  const kind = studioKind(site, title);
  const main = await readPage(site, title);
  const name = main?.title || title;
  const docTitle = `${name}/doc`;
  const doc = await readPage(site, docTitle);
  const code = main?.text || '';
  return {
    title: name, kind, exists: !!main, revid: main?.revid ?? null, code,
    doc: { title: doc?.title || docTitle, exists: !!doc, revid: doc?.revid ?? null, text: doc?.text || '' },
    templateData: templateDataBlock(doc?.text || '') ?? templateDataBlock(code),
    params: codeParams(code),
  };
}

export function parseCall(text: string): { name: string; args: Record<string, string> } | null {
  const t = text.trim();
  if (!t.startsWith('{{') || !t.endsWith('}}')) return null;
  const parts = splitParams(t.slice(2, -2));
  const name = parts.shift()!.trim();
  if (!name) return null;
  const args: Record<string, string> = {};
  let n = 0;
  for (const p of parts) {
    const eq = p.indexOf('=');
    const brace = p.search(/\{\{|\[\[/);
    if (eq > 0 && (brace < 0 || eq < brace)) args[p.slice(0, eq).trim()] = p.slice(eq + 1).trim();
    else args[String(++n)] = p;
  }
  return { name, args };
}

export function substituteParams(code: string, args: Record<string, string>): string {
  let body = code
    .replace(/<noinclude>[\s\S]*?(?:<\/noinclude>|$)/gi, '')
    .replace(/<\/?includeonly>/gi, '');
  const only = [...body.matchAll(/<onlyinclude>([\s\S]*?)<\/onlyinclude>/gi)].map((m) => m[1]);
  if (only.length) body = only.join('');
  const re = /\{\{\{([^{}|]*)(?:\|([^{}]*))?\}\}\}/;
  for (let guard = 0; guard < 5000 && re.test(body); guard++) {
    body = body.replace(re, (_m, raw: string, def: string | undefined) => {
      const k = raw.trim();
      if (Object.prototype.hasOwnProperty.call(args, k)) return args[k];
      return def !== undefined ? def : `&#123;&#123;&#123;${k}&#125;&#125;&#125;`;
    });
  }
  return body;
}

export function errorLine(message: string): number | null {
  const ascii = message.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6)).replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  const nums = ascii.split(': ')[0].match(/\d+/g);
  return nums ? Number(nums[nums.length - 1]) || null : null;
}

const fixLinks = (site: SiteInfo, html: string) => {
  const server = site.server.startsWith('//') ? 'https:' + site.server : site.server;
  return html.replace(/(href|src)="\/(?!\/)/g, `$1="${server}/`).replace(/<a /g, '<a target="_blank" rel="noopener" ');
};

export async function studioPreview(site: SiteInfo, input: { title: string; code: string; call: string; sandbox: boolean }): Promise<PreviewResult> {
  if (input.code.length > MAX_CODE) throw new WikiError('toolong', 'The code is too long.');
  const kind = studioKind(site, input.title);
  const base = { action: 'parse', title: 'Preview', contentmodel: 'wikitext', prop: 'text|templates', disablelimitreport: true, disableeditsection: true, pst: true } as const;
  if (input.sandbox) {
    const d = await call(site.api, { ...base, text: input.call, templatesandboxtitle: input.title, templatesandboxtext: input.code, templatesandboxcontentmodel: kind === 'module' ? 'Scribunto' : 'wikitext' }, { post: true });
    return { mode: 'sandbox', html: fixLinks(site, String(d.parse?.text || '')), templates: (d.parse?.templates || []).map((x: any) => x.title) };
  }
  if (kind === 'module') throw new WikiError('nosandbox', 'This wiki cannot run unsaved module code in a preview. Use the console.');
  const parsed = parseCall(input.call);
  if (!parsed) throw new WikiError('badcall', 'Write the test call as {{Name|param=value}}.');
  const d = await call(site.api, { ...base, text: substituteParams(input.code, parsed.args) }, { post: true });
  return { mode: 'substituted', html: fixLinks(site, String(d.parse?.text || '')), templates: (d.parse?.templates || []).map((x: any) => x.title) };
}

export async function studioConsole(site: SiteInfo, input: { title: string; code: string; question: string; session?: number | null }): Promise<ConsoleResult> {
  if (input.code.length > MAX_CODE) throw new WikiError('toolong', 'The code is too long.');
  let d: any;
  try {
    d = await call(site.api, { action: 'scribunto-console', title: input.title, content: input.code, question: input.question, token: ANON_TOKEN, ...(input.session ? { session: input.session } : {}) }, { post: true });
  } catch (e) {
    if (e instanceof WikiError && /badvalue|unknown_action|unrecognized/i.test(e.code)) throw new WikiError('noconsole', 'This wiki has no Lua console.');
    throw e;
  }
  const message = String(d.message || '');
  return { type: d.type === 'error' ? 'error' : 'normal', print: String(d.print ?? ''), result: String(d.return ?? ''), message, line: d.type === 'error' ? errorLine(message) : null, session: typeof d.session === 'number' ? d.session : null };
}

export async function studioDiff(site: SiteInfo, title: string, text: string, model: 'wikitext' | 'Scribunto'): Promise<string> {
  const d = await call(site.api, { action: 'compare', fromtitle: title, totext: text, tocontentmodel: model, topst: true, prop: 'diff' }, { post: true });
  return d.compare?.body || '';
}

export async function studioTemplateNames(site: SiteInfo, title: string): Promise<string[]> {
  const d = await call(site.api, { action: 'query', list: 'backlinks', bltitle: title, blfilterredir: 'redirects', bllimit: 'max', blnamespace: NS.template });
  const names = [title, ...(d.query?.backlinks || []).map((b: any) => String(b.title))];
  return [...new Set(names.map((n) => templateKey(site, n)))];
}

export function checkRules(rules: ParamRule[]): string | null {
  if (!rules.length) return 'Add at least one rule.';
  for (const r of rules) {
    if (r.type === 'rename' && (!r.from.trim() || !r.to.trim() || r.from.trim() === r.to.trim())) return 'A rename needs two different names.';
    if (r.type === 'merge' && (!r.to.trim() || r.from.filter((x) => x.trim()).length < 1)) return 'A merge needs the parameters to join and a new name.';
    if (r.type === 'remove' && !r.name.trim()) return 'Give the parameter to remove.';
    if (r.type === 'default' && (!r.name.trim() || !r.value.trim())) return 'A default needs a name and a value.';
  }
  return null;
}

interface Part { key: string | null; raw: string; value: string; pos: number }

function readParts(inner: string): { head: string; parts: Part[] } {
  const raw = splitParams(inner);
  const head = raw.shift() || '';
  let pos = 0;
  const parts = raw.map((r) => {
    const eq = r.indexOf('=');
    const brace = r.search(/\{\{|\[\[/);
    if (eq > 0 && (brace < 0 || eq < brace)) return { key: r.slice(0, eq).trim(), raw: r, value: r.slice(eq + 1), pos: 0 };
    pos++;
    return { key: null, raw: r, value: r, pos };
  });
  return { head, parts };
}

const keyOf = (p: Part) => p.key ?? String(p.pos);

function setKey(p: Part, key: string): Part {
  const m = p.raw.match(/^(\s*)([^=]*?)(\s*=)/);
  const raw = m ? `${m[1]}${key}${m[3]}${p.value}` : `${key}=${p.value}`;
  return { ...p, key, raw };
}

function withValue(p: Part, value: string): Part {
  const lead = p.value.match(/^\s*/)![0];
  const tail = p.value.match(/\s*$/)![0];
  const v = `${lead}${value}${tail || ''}`;
  return { ...p, value: v, raw: p.key === null ? v : `${p.raw.slice(0, p.raw.indexOf('=') + 1)}${v}` };
}

function newPart(parts: Part[], key: string, value: string): Part {
  const sample = [...parts].reverse().find((p) => p.key !== null);
  const multiline = !!sample && /\n\s*$/.test(sample.raw);
  const lead = sample ? sample.raw.match(/^\s*/)![0] : '';
  const raw = `${lead}${key} = ${value}${multiline ? '\n' : ''}`;
  return { key, raw, value: ` ${value}${multiline ? '\n' : ''}`, pos: 0 };
}

function applyRulesToCall(inner: string, rules: ParamRule[], log: string[], conflicts: string[]): string {
  const { head, parts: start } = readParts(inner);
  const before = log.length;
  let parts = start;
  const find = (k: string) => parts.findIndex((p) => keyOf(p) === k);
  for (const r of rules) {
    if (r.type === 'rename') {
      const i = find(r.from.trim());
      if (i < 0) continue;
      const j = find(r.to.trim());
      if (j >= 0) {
        if (parts[j].value.trim() && parts[i].value.trim() && parts[j].value.trim() !== parts[i].value.trim()) { conflicts.push(`${r.from} → ${r.to}`); continue; }
        if (!parts[j].value.trim()) parts[j] = withValue(parts[j], parts[i].value.trim());
        parts = parts.filter((_, k) => k !== i);
      } else parts[i] = setKey(parts[i], r.to.trim());
      log.push(`${r.from} → ${r.to}`);
    } else if (r.type === 'merge') {
      const names = r.from.map((x) => x.trim()).filter(Boolean);
      const found = names.map((n) => find(n)).filter((i) => i >= 0);
      if (!found.length) continue;
      const values = found.map((i) => parts[i].value.trim()).filter(Boolean);
      const j = find(r.to.trim());
      if (j >= 0 && !names.includes(r.to.trim()) && parts[j].value.trim()) { conflicts.push(`${names.join(' + ')} → ${r.to}`); continue; }
      const value = values.join(r.sep);
      const first = Math.min(...found);
      const keep = j >= 0 ? j : first;
      const target = j >= 0 ? parts[j] : setKey(parts[first], r.to.trim());
      parts[keep] = withValue(target, value);
      const drop = new Set(found.filter((i) => i !== keep));
      parts = parts.filter((_, k) => !drop.has(k));
      log.push(`${names.join(' + ')} → ${r.to}`);
    } else if (r.type === 'remove') {
      const i = find(r.name.trim());
      if (i < 0) continue;
      if (r.onlyEmpty && parts[i].value.trim()) continue;
      parts = parts.filter((_, k) => k !== i);
      log.push(`− ${r.name}`);
    } else {
      const i = find(r.name.trim());
      if (i >= 0 && parts[i].value.trim()) continue;
      if (i >= 0) parts[i] = withValue(parts[i], r.value);
      else parts.push(newPart(parts, r.name.trim(), r.value));
      log.push(`+ ${r.name}`);
    }
  }
  if (log.length === before) return inner;
  return [head, ...parts.map((p) => p.raw)].join('|');
}

function walk(text: string, names: Set<string>, site: SiteInfo, rules: ParamRule[], out: { calls: number; log: string[]; conflicts: string[] }): string {
  let result = '';
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{{', i);
    if (open < 0) break;
    if (text.startsWith('{{{', open)) {
      const close = text.indexOf('}}}', open);
      result += text.slice(i, close < 0 ? text.length : close + 3);
      i = close < 0 ? text.length : close + 3;
      continue;
    }
    let depth = 0;
    let j = open;
    let end = -1;
    while (j < text.length) {
      if (text.startsWith('{{', j)) { depth++; j += 2; continue; }
      if (text.startsWith('}}', j)) { depth--; j += 2; if (depth === 0) { end = j; break; } continue; }
      j++;
    }
    if (end < 0) break;
    result += text.slice(i, open);
    const inner = walk(text.slice(open + 2, end - 2), names, site, rules, out);
    const name = inner.split(/[|\n]/)[0].trim();
    if (name && !name.startsWith('#') && names.has(templateKey(site, name))) {
      out.calls++;
      result += `{{${applyRulesToCall(inner, rules, out.log, out.conflicts)}}}`;
    } else result += `{{${inner}}}`;
    i = end;
  }
  return result + text.slice(i);
}

export function migrateParams(site: SiteInfo, text: string, names: string[], rules: ParamRule[]): MigrateResult {
  const set = new Set(names.map((n) => templateKey(site, n)));
  const masked: string[] = [];
  const safe = text.replace(/<!--[\s\S]*?(?:-->|$)|<nowiki\b[^>]*>[\s\S]*?<\/nowiki>|<pre\b[^>]*>[\s\S]*?<\/pre>/gi, (m) => {
    masked.push(m);
    return `\u0000${masked.length - 1}\u0000`;
  });
  const out = { calls: 0, log: [] as string[], conflicts: [] as string[] };
  const done = walk(safe, set, site, rules, out);
  return { text: done.replace(/\u0000(\d+)\u0000/g, (_m, n: string) => masked[Number(n)]), ...out };
}
