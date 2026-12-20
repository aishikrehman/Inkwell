import { call, chunks, WikiError } from './http';
import { applyCatOps, catSyntax, normCat, parseCategories, type CatOp, type CatSyntax } from './categories';
import { fullTitle, splitTitle, NS, type SiteInfo } from './sites';

export interface FileInfo {
  title: string;
  missing: boolean;
  thumb: string | null;
  url: string | null;
  page: string | null;
  width: number;
  height: number;
  size: number;
  mime: string;
  user: string;
  timestamp: string;
  shared: boolean;
}

export type FileAction =
  | { type: 'addcat'; names: string[] }
  | { type: 'removecat'; names: string[] }
  | { type: 'replace'; find: string; replace: string; regex: boolean; flags: string }
  | { type: 'template'; text: string; mode: 'add' | 'replace'; replaces: string[]; position: 'top' | 'bottom' }
  | { type: 'append'; text: string; position: 'top' | 'bottom' }
  | { type: 'degrandparent'; category: string };

export interface FilePlan {
  title: string;
  revid: number | null;
  oldText: string;
  text: string;
  changed: boolean;
  notes: string[];
  error?: string;
}

export interface PlanContext { subcats: Map<string, Set<string>> }

export function fileTitle(site: SiteInfo, input: string): string {
  const t = input.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const { ns, rest } = splitTitle(site, t);
  if (ns === NS.file) return fullTitle(site, NS.file, rest);
  return fullTitle(site, NS.file, t);
}

export async function fileInfo(site: SiteInfo, titles: string[], width = 200): Promise<FileInfo[]> {
  const out = new Map<string, FileInfo>();
  const order: string[] = [];
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, {
      action: 'query',
      titles: part.join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size|mime|user|timestamp',
      iiurlwidth: width,
    });
    const alias = new Map<string, string>();
    for (const n of d.query?.normalized || []) alias.set(n.from, n.to);
    for (const p of d.query?.pages || []) {
      const ii = p.imageinfo?.[0];
      out.set(p.title, {
        title: p.title,
        missing: !ii,
        thumb: ii?.thumburl || null,
        url: ii?.url || null,
        page: ii?.descriptionurl || null,
        width: ii?.width || 0,
        height: ii?.height || 0,
        size: ii?.size || 0,
        mime: ii?.mime || '',
        user: ii?.user || '',
        timestamp: ii?.timestamp || '',
        shared: p.imagerepository === 'shared',
      });
    }
    for (const t of part) order.push(alias.get(t) || t);
  }
  return [...new Set(order)].map((t) => out.get(t)).filter((x): x is FileInfo => !!x);
}

export async function readTexts(site: SiteInfo, titles: string[]): Promise<Map<string, { title: string; revid: number; text: string } | null>> {
  const out = new Map<string, { title: string; revid: number; text: string } | null>();
  for (const part of chunks(titles, 50)) {
    const d = await call(site.api, { action: 'query', titles: part.join('|'), prop: 'revisions', rvprop: 'content|ids', rvslots: 'main' });
    const alias = new Map<string, string>();
    for (const n of d.query?.normalized || []) alias.set(n.from, n.to);
    const pages = new Map<string, any>();
    for (const p of d.query?.pages || []) pages.set(p.title, p);
    for (const t of part) {
      const p = pages.get(alias.get(t) || t);
      const rev = p?.revisions?.[0];
      out.set(t, p && !p.missing && rev ? { title: p.title, revid: rev.revid, text: rev.slots?.main?.content ?? '' } : null);
    }
  }
  return out;
}

export async function subcategories(site: SiteInfo, category: string, depth = 1): Promise<Set<string>> {
  const syn = catSyntax(site);
  const found = new Set<string>();
  const start = normCat(syn, category);
  let level = [start];
  const seen = new Set<string>([start]);
  for (let d = 0; d < Math.max(1, Math.min(depth, 5)) && level.length; d++) {
    const next: string[] = [];
    for (const name of level) {
      let cont: Record<string, string> = {};
      for (let page = 0; page < 20; page++) {
        const r = await call(site.api, { action: 'query', list: 'categorymembers', cmtitle: `${syn.prefix}:${name}`, cmtype: 'subcat', cmlimit: 'max', ...cont });
        for (const m of r.query?.categorymembers || []) {
          const sub = normCat(syn, m.title);
          found.add(sub);
          if (!seen.has(sub)) { seen.add(sub); next.push(sub); }
        }
        if (!r.continue) break;
        cont = r.continue;
      }
    }
    level = next;
  }
  found.delete(start);
  return found;
}

interface TplHit { name: string; start: number; end: number }

function maskText(text: string): string {
  return text.replace(/<!--[\s\S]*?(?:-->|$)|<nowiki\b[^>]*>[\s\S]*?<\/nowiki>/gi, (m) => ' '.repeat(m.length));
}

export function findTemplates(text: string): TplHit[] {
  const masked = maskText(text);
  const out: TplHit[] = [];
  const stack: number[] = [];
  let params = 0;
  let i = 0;
  while (i < masked.length) {
    if (masked.startsWith('{{{', i) && !masked.startsWith('{{{{', i)) { params++; i += 3; continue; }
    if (masked.startsWith('}}}', i) && params > 0) { params--; i += 3; continue; }
    if (masked.startsWith('{{', i)) { stack.push(i); i += 2; continue; }
    if (masked.startsWith('}}', i) && stack.length) {
      const start = stack.pop()!;
      const end = i + 2;
      if (stack.length === 0) {
        const inner = masked.slice(start + 2, end - 2);
        const name = inner.split(/[|\n]/)[0].trim();
        if (name) out.push({ name, start, end });
      }
      i = end;
      continue;
    }
    i++;
  }
  return out.filter((h) => !h.name.startsWith('#') && !h.name.includes('{'));
}

export function templateKey(site: Pick<SiteInfo, 'namespaces' | 'lookup'>, name: string): string {
  let n = name.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/^:/, '');
  n = n.replace(/^(subst|safesubst|msg)\s*:/i, '');
  const i = n.indexOf(':');
  if (i > 0 && site.lookup.get(n.slice(0, i).trim().toLowerCase()) === NS.template) n = n.slice(i + 1).trim();
  else if (i > 0 && n.slice(0, i).trim().toLowerCase() === 'template') n = n.slice(i + 1).trim();
  return n ? n[0].toUpperCase() + n.slice(1) : n;
}

function nameOfCall(text: string): string {
  const m = text.trim().match(/^\{\{\s*([^|}\n]+)/);
  return m ? m[1].trim() : '';
}

function removeSpan(text: string, start: number, end: number): string {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const nl = text.indexOf('\n', end);
  const lineEnd = nl === -1 ? text.length : nl;
  if (!text.slice(lineStart, start).trim() && !text.slice(end, lineEnd).trim()) {
    return nl === -1 ? text.slice(0, lineStart).replace(/\n$/, '') : text.slice(0, lineStart) + text.slice(nl + 1);
  }
  return text.slice(0, start) + text.slice(end);
}

function placeText(syn: CatSyntax, text: string, add: string, position: 'top' | 'bottom'): string {
  if (!text.trim()) return add;
  if (position === 'top') return `${add}\n${text.replace(/^\n+/, '')}`;
  const cats = parseCategories(syn, text);
  if (cats.length) {
    const first = cats[0];
    const lineStart = text.lastIndexOf('\n', first.start - 1) + 1;
    if (!text.slice(lineStart, first.start).trim()) {
      const before = text.slice(0, lineStart).replace(/\s+$/, '');
      return `${before}${before ? '\n' : ''}${add}\n\n${text.slice(lineStart)}`;
    }
  }
  return `${text.replace(/\s+$/, '')}\n${add}`;
}

export function regexOf(find: string, flags: string): RegExp {
  const f = [...new Set(flags.replace(/[^imsu]/g, '').split(''))].join('');
  return new RegExp(find, `g${f}`);
}

export function applyFileActions(site: Pick<SiteInfo, 'namespaces' | 'lookup'>, text: string, actions: FileAction[], ctx: PlanContext = { subcats: new Map() }): { text: string; notes: string[] } {
  const syn = catSyntax(site);
  let out = text;
  const notes: string[] = [];
  for (const a of actions) {
    if (a.type === 'addcat' || a.type === 'removecat') {
      const ops: CatOp[] = a.names.map((name) => (a.type === 'addcat' ? { op: 'add', name } : { op: 'remove', name }));
      const r = applyCatOps(syn, out, ops);
      out = r.text;
      for (const op of r.applied) notes.push(`${op.op === 'add' ? '+' : '−'}${syn.prefix}:${normCat(syn, (op as { name: string }).name)}`);
    } else if (a.type === 'replace') {
      if (!a.find) continue;
      const before = out;
      if (a.regex) {
        out = out.replace(regexOf(a.find, a.flags), a.replace.replace(/\\n/g, '\n'));
      } else {
        out = out.split(a.find).join(a.replace);
      }
      if (out !== before) notes.push(`replace: ${a.find.slice(0, 40)}`);
    } else if (a.type === 'template') {
      const body = a.text.trim();
      const name = templateKey(site, nameOfCall(body));
      if (!body || !name) continue;
      const keys = new Set([name, ...a.replaces.map((r) => templateKey(site, r)).filter(Boolean)]);
      const hits = findTemplates(out).filter((h) => keys.has(templateKey(site, h.name)));
      if (a.mode === 'add') {
        if (hits.some((h) => templateKey(site, h.name) === name)) continue;
        out = placeText(syn, out, body, a.position);
        notes.push(`+{{${name}}}`);
      } else if (hits.length) {
        const [first, ...rest] = hits;
        for (const h of [...rest].reverse()) out = removeSpan(out, h.start, h.end);
        if (out.slice(first.start, first.end) !== body) {
          out = out.slice(0, first.start) + body + out.slice(first.end);
          notes.push(`{{${templateKey(site, first.name)}}} → {{${name}}}`);
        } else if (rest.length) {
          notes.push(`−{{${name}}} ×${rest.length}`);
        }
      } else {
        out = placeText(syn, out, body, a.position);
        notes.push(`+{{${name}}}`);
      }
    } else if (a.type === 'append') {
      const add = a.text.replace(/\s+$/, '');
      if (!add.trim() || out.includes(add.trim())) continue;
      out = a.position === 'top' ? `${add}\n${out.replace(/^\n+/, '')}` : `${out.replace(/\s+$/, '')}\n${add}`;
      notes.push(a.position === 'top' ? 'prepend' : 'append');
    } else {
      const parent = normCat(syn, a.category);
      const subs = ctx.subcats.get(parent);
      if (!parent || !subs?.size) continue;
      const cats = parseCategories(syn, out).map((c) => c.name);
      if (!cats.includes(parent)) continue;
      const child = cats.find((c) => subs.has(c));
      if (!child) continue;
      out = applyCatOps(syn, out, [{ op: 'remove', name: parent }]).text;
      notes.push(`−${syn.prefix}:${parent} (${syn.prefix}:${child})`);
    }
  }
  return { text: out, notes };
}

export async function planContext(site: SiteInfo, actions: FileAction[], depth = 3): Promise<PlanContext> {
  const subcats = new Map<string, Set<string>>();
  const syn = catSyntax(site);
  for (const a of actions) {
    if (a.type !== 'degrandparent') continue;
    const name = normCat(syn, a.category);
    if (name && !subcats.has(name)) subcats.set(name, await subcategories(site, name, depth));
  }
  return { subcats };
}

export async function planFiles(site: SiteInfo, titles: string[], actions: FileAction[], ctx?: PlanContext): Promise<FilePlan[]> {
  if (!actions.length) throw new WikiError('noactions', 'Choose at least one change.');
  const context = ctx || (await planContext(site, actions));
  const texts = await readTexts(site, titles);
  return titles.map((t): FilePlan => {
    const page = texts.get(t);
    if (!page) return { title: t, revid: null, oldText: '', text: '', changed: false, notes: [], error: 'missing' };
    try {
      const r = applyFileActions(site, page.text, actions, context);
      return { title: page.title, revid: page.revid, oldText: page.text, text: r.text, changed: r.text !== page.text, notes: r.notes };
    } catch (err) {
      return { title: page.title, revid: page.revid, oldText: page.text, text: page.text, changed: false, notes: [], error: (err as Error).message };
    }
  });
}

