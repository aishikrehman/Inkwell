import { call, chunks, WikiError } from './http';
import { readPage } from './pages';
import { resolve } from './resolve';
import { fullTitle, NS, splitTitle, type SiteInfo } from './sites';

export interface TagDef { key: string; label: string; name: string; dated: boolean; params: string }
export interface TagSet { tags: TagDef[]; multiple: string; dateParam: string; above: string[] }
export interface TagSeed { key: string; label: string; en: string; dated: boolean }
export interface FoundTag { key: string; label: string; en: string; qid: string | null; name: string | null; dated: boolean }
export interface FoundTagSet { tags: FoundTag[]; multiple: string | null; set: TagSet }
export interface PresentTag { key: string | null; name: string; inMultiple: boolean }
export interface TagChange { text: string; added: string[]; removed: string[]; skipped: string[]; present: PresentTag[]; grouped: boolean }
export interface TagOptions { add: string[]; remove: string[]; date: string; group: boolean }

export const MULTIPLE_ISSUES_EN = 'Template:Multiple issues';

export const TAG_SEEDS: TagSeed[] = [
  { key: 'unreferenced', label: 'No references', en: 'Template:Unreferenced', dated: true },
  { key: 'refimprove', label: 'More citations needed', en: 'Template:More citations needed', dated: true },
  { key: 'nofootnotes', label: 'No footnotes', en: 'Template:No footnotes', dated: true },
  { key: 'primarysources', label: 'Primary sources', en: 'Template:Primary sources', dated: true },
  { key: 'orphan', label: 'Orphan', en: 'Template:Orphan', dated: true },
  { key: 'deadend', label: 'Dead end', en: 'Template:Dead end', dated: true },
  { key: 'underlinked', label: 'Underlinked', en: 'Template:Underlinked', dated: true },
  { key: 'uncategorized', label: 'Uncategorized', en: 'Template:Uncategorized', dated: true },
  { key: 'cleanup', label: 'Cleanup', en: 'Template:Cleanup', dated: true },
  { key: 'copyedit', label: 'Copy edit', en: 'Template:Copy edit', dated: true },
  { key: 'notability', label: 'Notability', en: 'Template:Notability', dated: true },
  { key: 'expand', label: 'Expand', en: 'Template:Expand', dated: true },
  { key: 'leadtooshort', label: 'Lead too short', en: 'Template:Lead too short', dated: true },
  { key: 'advert', label: 'Advertisement', en: 'Template:Advert', dated: true },
  { key: 'pov', label: 'Neutrality', en: 'Template:POV', dated: true },
  { key: 'originalresearch', label: 'Original research', en: 'Template:Original research', dated: true },
  { key: 'peacock', label: 'Peacock terms', en: 'Template:Peacock', dated: true },
  { key: 'update', label: 'Needs update', en: 'Template:Update', dated: true },
  { key: 'roughtranslation', label: 'Rough translation', en: 'Template:Rough translation', dated: true },
];

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '');

export function tagName(site: Pick<SiteInfo, 'lookup'> | null, input: string): string {
  let t = input.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\{\{\s*|\s*\}\}$/g, '');
  const i = t.indexOf(':');
  if (i > 0) {
    const prefix = t.slice(0, i).trim().toLowerCase();
    const ns = site?.lookup.get(prefix);
    if (ns === NS.template || (!site && prefix === 'template')) t = t.slice(i + 1).trim();
  }
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function normalizeTagSet(raw: unknown): TagSet {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(o.tags) ? o.tags : [];
  const seen = new Set<string>();
  const tags: TagDef[] = [];
  for (const item of list.slice(0, 200)) {
    const r = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const name = tagName(null, clip(r.name, 255));
    if (!name) continue;
    let key = clip(r.key, 60) || name.toLowerCase();
    while (seen.has(key)) key += '_';
    seen.add(key);
    tags.push({ key, label: clip(r.label, 120) || name, name, dated: r.dated !== false, params: clip(r.params, 300) });
  }
  const above = Array.isArray(o.above) ? o.above.map((x) => tagName(null, clip(x, 255))).filter(Boolean).slice(0, 50) : [];
  return { tags, multiple: tagName(null, clip(o.multiple, 255)), dateParam: clip(o.dateParam, 60) || 'date', above };
}

export async function findTagTemplates(source: SiteInfo, target: SiteInfo, seeds: TagSeed[] = TAG_SEEDS): Promise<FoundTagSet> {
  const titles = [...seeds.map((s) => s.en), MULTIPLE_ISSUES_EN];
  const res = await resolve(source, target, titles);
  const local = (en: string) => {
    const r = res.get(en);
    return r?.target ? splitTitle(target, r.target).rest : null;
  };
  const tags = seeds.map((s) => ({ key: s.key, label: s.label, en: s.en, qid: res.get(s.en)?.qid || null, name: local(s.en), dated: s.dated }));
  const multiple = local(MULTIPLE_ISSUES_EN);
  const set: TagSet = {
    tags: tags.filter((t) => t.name).map((t) => ({ key: t.key, label: t.label, name: t.name!, dated: t.dated, params: '' })),
    multiple: multiple || '',
    dateParam: 'date',
    above: [],
  };
  return { tags, multiple, set };
}

export async function templateAliases(site: SiteInfo, names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const given = [...new Set(names.map((n) => tagName(site, n)).filter(Boolean))];
  for (const n of given) out.set(n, n);
  for (const part of chunks(given)) {
    const byFull = new Map(part.map((n) => [fullTitle(site, NS.template, n), n]));
    let cont: Record<string, string> = {};
    for (let round = 0; round < 10; round++) {
      const d = await call(site.api, { action: 'query', titles: [...byFull.keys()].join('|'), redirects: true, prop: 'redirects', rdlimit: 'max', rdnamespace: NS.template, ...cont });
      const q = d.query || {};
      const norm = new Map<string, string>((q.normalized || []).map((x: any) => [x.from, x.to]));
      const redir = new Map<string, string>((q.redirects || []).map((x: any) => [x.from, x.to]));
      const finalToName = new Map<string, string>();
      for (const [full, name] of byFull) {
        let f = norm.get(full) || full;
        for (let i = 0; i < 5 && redir.has(f); i++) f = redir.get(f)!;
        finalToName.set(f, name);
        out.set(splitTitle(site, f).rest, name);
      }
      for (const p of q.pages || []) {
        const name = finalToName.get(p.title);
        if (!name) continue;
        for (const r of p.redirects || []) {
          const alias = splitTitle(site, r.title).rest;
          if (!out.has(alias)) out.set(alias, name);
        }
      }
      if (!d.continue) break;
      cont = d.continue;
    }
  }
  return out;
}

interface Tpl { start: number; end: number; name: string; inner: number }

function mask(text: string): string {
  return text.replace(/<!--[\s\S]*?(?:-->|$)|<(nowiki|pre|syntaxhighlight|source|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (m) => ' '.repeat(m.length));
}

function scan(masked: string, from: number, to: number): Tpl[] {
  const out: Tpl[] = [];
  let i = from;
  while (i < to) {
    const open = masked.indexOf('{{', i);
    if (open < 0 || open >= to) break;
    if (masked.startsWith('{{{', open)) {
      const close = masked.indexOf('}}}', open + 3);
      i = close < 0 ? to : close + 3;
      continue;
    }
    let depth = 0;
    let j = open;
    let end = -1;
    while (j < to) {
      if (masked.startsWith('{{', j)) { depth++; j += 2; continue; }
      if (masked.startsWith('}}', j)) {
        depth--;
        j += 2;
        if (depth === 0) { end = j; break; }
        continue;
      }
      j++;
    }
    if (end < 0) break;
    const body = masked.slice(open + 2, end - 2);
    const m = /^\s*([^|{}<>\[\]\n#]+?)\s*(?=\||$)/.exec(body);
    if (m) out.push({ start: open, end, name: m[1], inner: open + 2 + m[0].length });
    i = end;
  }
  return out;
}

function leadEnd(masked: string, tpls: Tpl[]): number {
  let pos = 0;
  for (const t of tpls) {
    if (masked.slice(pos, t.start).trim()) break;
    pos = t.end;
  }
  return pos;
}

function dropSpan(text: string, start: number, end: number): string {
  let e = end;
  if (text[e] === '\n') e++;
  return text.slice(0, start) + text.slice(e);
}

export function readTags(site: Pick<SiteInfo, 'lookup'>, text: string, set: TagSet, aliases: Map<string, string>): PresentTag[] {
  const masked = mask(text);
  const keyOf = keyLookup(set, aliases);
  const mi = miNames(set, aliases);
  const out: PresentTag[] = [];
  for (const t of scan(masked, 0, masked.length)) {
    const name = tagName(site, t.name);
    if (mi.has(name)) {
      for (const n of scan(masked, t.inner, t.end - 2)) {
        const nn = tagName(site, n.name);
        out.push({ key: keyOf.get(nn) || null, name: nn, inMultiple: true });
      }
      continue;
    }
    const key = keyOf.get(name);
    if (key) out.push({ key, name, inMultiple: false });
  }
  return out;
}

function keyLookup(set: TagSet, aliases: Map<string, string>): Map<string, string> {
  const byName = new Map(set.tags.map((t) => [t.name, t.key]));
  const out = new Map<string, string>();
  for (const t of set.tags) out.set(t.name, t.key);
  for (const [alias, name] of aliases) {
    const key = byName.get(name);
    if (key && !out.has(alias)) out.set(alias, key);
  }
  return out;
}

function miNames(set: TagSet, aliases: Map<string, string>): Set<string> {
  const out = new Set<string>();
  if (!set.multiple) return out;
  out.add(set.multiple);
  for (const [alias, name] of aliases) if (name === set.multiple) out.add(alias);
  return out;
}

function tagCall(def: TagDef, set: TagSet, date: string): string {
  const d = def.dated && date.trim() ? `|${set.dateParam}=${date.trim()}` : '';
  const extra = def.params ? (def.params.startsWith('|') ? def.params : `|${def.params}`) : '';
  return `{{${def.name}${d}${extra}}}`;
}

export function applyTags(site: Pick<SiteInfo, 'lookup'>, text: string, set: TagSet, aliases: Map<string, string>, opts: TagOptions): TagChange {
  const masked = mask(text);
  const keyOf = keyLookup(set, aliases);
  const mi = miNames(set, aliases);
  const defs = new Map(set.tags.map((t) => [t.key, t]));
  const top = scan(masked, 0, masked.length);
  const lead = leadEnd(masked, top);
  const above = new Set(set.above.flatMap((n) => [n, ...[...aliases].filter(([, v]) => v === n).map(([a]) => a)]));

  const miTpl = top.find((t) => mi.has(tagName(site, t.name))) || null;
  const inMi: { key: string | null; raw: string; name: string }[] = [];
  let miRest = '';
  if (miTpl) {
    const nested = scan(masked, miTpl.inner, miTpl.end - 2);
    for (const n of nested) {
      const name = tagName(site, n.name);
      inMi.push({ key: keyOf.get(name) || null, raw: text.slice(n.start, n.end), name });
    }
    let rest = text.slice(miTpl.inner, miTpl.end - 2);
    for (const n of [...nested].reverse()) rest = rest.slice(0, n.start - miTpl.inner) + rest.slice(n.end - miTpl.inner);
    miRest = rest.split('|').map((p) => p.trim()).filter(Boolean).map((p) => `|${p}`).join('');
  }
  const loose = top.filter((t) => t !== miTpl && keyOf.has(tagName(site, t.name)));
  const present: PresentTag[] = [
    ...inMi.map((x) => ({ key: x.key, name: x.name, inMultiple: true })),
    ...loose.map((t) => ({ key: keyOf.get(tagName(site, t.name))!, name: tagName(site, t.name), inMultiple: false })),
  ];
  const have = new Set(present.map((p) => p.key).filter((k): k is string => !!k));
  const removeKeys = new Set(opts.remove.filter((k) => have.has(k)));
  const addKeys = [...new Set(opts.add)].filter((k) => defs.has(k) && !have.has(k) && !removeKeys.has(k));
  const skipped = [...new Set([...opts.add.filter((k) => !addKeys.includes(k)), ...opts.remove.filter((k) => !removeKeys.has(k))])];
  const added = addKeys.map((k) => defs.get(k)!.name);
  const removed = present.filter((p) => p.key && removeKeys.has(p.key)).map((p) => p.name);
  if (!addKeys.length && !removeKeys.size) return { text, added: [], removed: [], skipped, present, grouped: false };

  const newCalls = addKeys.map((k) => tagCall(defs.get(k)!, set, opts.date));
  const keptMi = inMi.filter((x) => !(x.key && removeKeys.has(x.key))).map((x) => x.raw);
  const leadLoose = loose.filter((t) => t.end <= lead);
  const canGroup = !!set.multiple && (opts.group || !!miTpl);
  const pullLoose = canGroup && opts.group ? leadLoose.filter((t) => !removeKeys.has(keyOf.get(tagName(site, t.name))!)) : [];
  const grouped = canGroup && keptMi.length + pullLoose.length + newCalls.length >= 2 && (!!miTpl || opts.group);

  const edits: { start: number; end: number; with: string }[] = [];
  for (const t of loose) {
    const key = keyOf.get(tagName(site, t.name))!;
    if (removeKeys.has(key) || pullLoose.includes(t)) edits.push({ start: t.start, end: t.end, with: '' });
  }

  let block = '';
  if (grouped) {
    const inner = [...keptMi, ...pullLoose.map((t) => text.slice(t.start, t.end)), ...newCalls];
    block = `{{${miTpl ? miTpl.name.trim() : set.multiple}${miRest}|\n${inner.join('\n')}\n}}`;
    if (miTpl) edits.push({ start: miTpl.start, end: miTpl.end, with: block });
  } else {
    if (miTpl) {
      const repl = keptMi.length ? keptMi.join('\n') : '';
      edits.push({ start: miTpl.start, end: miTpl.end, with: repl });
    }
    block = newCalls.join('\n');
  }

  let insertAt = 0;
  const firstTag = [miTpl, ...leadLoose].filter((t): t is Tpl => !!t && t.end <= lead).sort((a, b) => a.start - b.start)[0];
  if (firstTag) insertAt = firstTag.start;
  else for (const t of top) if (t.end <= lead && above.has(tagName(site, t.name))) insertAt = Math.max(insertAt, t.end);
  const insert = grouped && miTpl ? '' : block;

  let out = text;
  const all = [...edits];
  if (insert) all.push({ start: insertAt, end: insertAt, with: '\u0000' });
  all.sort((a, b) => b.start - a.start || b.end - a.end);
  for (const e of all) {
    if (e.with === '\u0000') {
      const before = out.slice(0, e.start);
      const pre = before && !before.endsWith('\n') ? '\n' : '';
      const after = out.slice(e.start);
      out = `${before}${pre}${insert}${after.startsWith('\n') || !after ? '' : '\n'}${after}`;
    } else if (e.with) out = out.slice(0, e.start) + e.with + out.slice(e.end);
    else out = dropSpan(out, e.start, e.end);
  }
  return { text: out, added, removed, skipped, present, grouped };
}

export function tagSummaryDetail(added: string[], removed: string[]): string {
  const parts: string[] = [];
  if (added.length) parts.push(`+${added.map((n) => `{{${n}}}`).join(', ')}`);
  if (removed.length) parts.push(`−${removed.map((n) => `{{${n}}}`).join(', ')}`);
  return parts.join('; ');
}

export async function loadTagSetPage(site: SiteInfo, title: string): Promise<TagSet | null> {
  const page = await readPage(site, title, true);
  if (!page) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(page.text);
  } catch {
    throw new WikiError('badjson', `${page.title} does not hold valid JSON.`);
  }
  return normalizeTagSet(raw);
}
