import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { call, WikiError } from './http';
import { readSiteConfig } from './siteconfig';
import { fullTitle, type SiteInfo } from './sites';

export interface SpeedyCriterion { code: string; label: string; tag: string; notify: string; namespaces: number[] }
export interface ProcessBase { tag: string; notify: string; notifyHeading: string; category: string; tagNames: string[]; namespaces: number[] }
export interface SpeedyConfig extends ProcessBase { criteria: SpeedyCriterion[] }
export interface VenueConfig extends ProcessBase {
  id: string;
  label: string;
  discussion: string;
  repeat: string;
  text: string;
  log: string;
  logEntry: string;
  closeTop: string;
  closeBottom: string;
}
export interface DeletionConfig {
  speedy: SpeedyConfig | null;
  prod: ProcessBase | null;
  venues: VenueConfig[];
  logDate: string;
  monthNames: string[];
  localDigits: boolean;
}

export type DeletionKind = 'speedy' | 'prod' | 'discussion';
export type EditRole = 'tag' | 'discussion' | 'log' | 'notify' | 'userlog' | 'close' | 'untag';
export type EditMode = 'replace' | 'create' | 'append' | 'section';

export interface PlannedEdit { title: string; role: EditRole; mode: EditMode; exists: boolean; revid: number | null; before: string; after: string; add?: string; heading?: string }
export interface DeletionPlan { kind: DeletionKind; title: string; ns: number; creator: string | null; venue: string | null; discussion: string | null; edits: PlannedEdit[]; notes: string[] }

const MAX_TEXT = 4000;

export const emptyDeletionConfig = (): DeletionConfig => ({ speedy: null, prod: null, venues: [], logDate: '{year} {monthName} {day}', monthNames: [], localDigits: false });

export function parseDeletionConfig(raw: unknown): { config: DeletionConfig; warnings: string[] } {
  const config = emptyDeletionConfig();
  const warnings: string[] = [];
  if (raw === undefined || raw === null) return { config, warnings };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { config, warnings: ['"deletion" must be an object.'] };
  const o = raw as Record<string, unknown>;
  const str = (v: unknown, where: string, max = MAX_TEXT): string => {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') { warnings.push(`"${where}" must be a string.`); return ''; }
    if (v.length > max) { warnings.push(`"${where}" is longer than ${max} characters.`); return ''; }
    return v.trim();
  };
  const strs = (v: unknown, where: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v)) { warnings.push(`"${where}" must be a list of strings.`); return []; }
    return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/_/g, ' ').trim()).filter((x) => x && x.length <= 255))].slice(0, 200);
  };
  const nums = (v: unknown, where: string): number[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v)) { warnings.push(`"${where}" must be a list of namespace numbers.`); return []; }
    return [...new Set(v.filter((x): x is number => Number.isInteger(x) && x >= 0 && x < 100000))];
  };
  const base = (v: Record<string, unknown>, where: string): ProcessBase => ({
    tag: str(v.tag, `${where}.tag`),
    notify: str(v.notify, `${where}.notify`),
    notifyHeading: str(v.notifyHeading, `${where}.notifyHeading`, 255),
    category: str(v.category, `${where}.category`, 255),
    tagNames: strs(v.tagNames, `${where}.tagNames`),
    namespaces: nums(v.namespaces, `${where}.namespaces`),
  });
  const obj = (v: unknown, where: string): Record<string, unknown> | null => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'object' || Array.isArray(v)) { warnings.push(`"${where}" must be an object.`); return null; }
    return v as Record<string, unknown>;
  };
  const sp = obj(o.speedy, 'deletion.speedy');
  if (sp) {
    const criteria: SpeedyCriterion[] = [];
    const list = Array.isArray(sp.criteria) ? sp.criteria : [];
    if (sp.criteria !== undefined && !Array.isArray(sp.criteria)) warnings.push('"deletion.speedy.criteria" must be a list.');
    list.slice(0, 200).forEach((c, i) => {
      const x = obj(c, `deletion.speedy.criteria[${i}]`);
      if (!x) return;
      const code = str(x.code, `deletion.speedy.criteria[${i}].code`, 40);
      if (!code) { warnings.push(`"deletion.speedy.criteria[${i}]" has no code.`); return; }
      criteria.push({ code, label: str(x.label, `deletion.speedy.criteria[${i}].label`, 200) || code, tag: str(x.tag, `deletion.speedy.criteria[${i}].tag`), notify: str(x.notify, `deletion.speedy.criteria[${i}].notify`), namespaces: nums(x.namespaces, `deletion.speedy.criteria[${i}].namespaces`) });
    });
    const b = base(sp, 'deletion.speedy');
    if (!b.tag && !criteria.some((c) => c.tag)) warnings.push('"deletion.speedy" needs a tag or criteria with tags.');
    else config.speedy = { ...b, criteria };
  }
  const pr = obj(o.prod, 'deletion.prod');
  if (pr) {
    const b = base(pr, 'deletion.prod');
    if (!b.tag) warnings.push('"deletion.prod" needs a tag.');
    else config.prod = b;
  }
  if (o.venues !== undefined && !Array.isArray(o.venues)) warnings.push('"deletion.venues" must be a list.');
  const ids = new Set<string>();
  (Array.isArray(o.venues) ? o.venues : []).slice(0, 30).forEach((v, i) => {
    const where = `deletion.venues[${i}]`;
    const x = obj(v, where);
    if (!x) return;
    const id = str(x.id, `${where}.id`, 40).toLowerCase();
    const discussion = str(x.discussion, `${where}.discussion`, 255);
    if (!id || !/^[a-z0-9_-]+$/.test(id)) { warnings.push(`"${where}.id" must be a short id like "afd".`); return; }
    if (ids.has(id)) { warnings.push(`"${where}.id" repeats "${id}".`); return; }
    if (!discussion.includes('{page}')) { warnings.push(`"${where}.discussion" must contain {page}.`); return; }
    ids.add(id);
    config.venues.push({
      ...base(x, where),
      id,
      label: str(x.label, `${where}.label`, 120) || id,
      discussion,
      repeat: str(x.repeat, `${where}.repeat`, 255),
      text: str(x.text, `${where}.text`) || '{reason} ~~~~',
      log: str(x.log, `${where}.log`, 255),
      logEntry: str(x.logEntry, `${where}.logEntry`) || '{{{discussion}}}',
      closeTop: str(x.closeTop, `${where}.closeTop`),
      closeBottom: str(x.closeBottom, `${where}.closeBottom`),
    });
  });
  const ld = str(o.logDate, 'deletion.logDate', 100);
  if (ld) config.logDate = ld;
  const months = strs(o.monthNames, 'deletion.monthNames');
  if (months.length === 12) config.monthNames = months;
  else if (o.monthNames !== undefined) warnings.push('"deletion.monthNames" must have 12 names.');
  config.localDigits = o.localDigits === true;
  return { config, warnings };
}

export async function readDeletionConfig(site: SiteInfo, opts: { fresh?: boolean } = {}): Promise<{ page: string; exists: boolean; config: DeletionConfig; warnings: string[] }> {
  const r = await readSiteConfig(site, opts);
  const { config, warnings } = parseDeletionConfig(r.extra?.deletion);
  return { page: r.page, exists: r.exists, config, warnings };
}

export interface DateVars { date: string; year: string; month: string; monthName: string; day: string }

export function dateVars(lang: string, cfg: Pick<DeletionConfig, 'monthNames' | 'localDigits'>, now = new Date()): DateVars {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  const num = (n: number) => {
    if (!cfg.localDigits) return String(n);
    try { return new Intl.NumberFormat(lang, { useGrouping: false }).format(n); } catch { return String(n); }
  };
  let monthName = cfg.monthNames[m] || '';
  if (!monthName) {
    try { monthName = new Intl.DateTimeFormat(lang, { month: 'long', timeZone: 'UTC' }).format(now); } catch { monthName = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(now); }
  }
  return { date: `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`, year: num(y), month: num(m + 1), monthName, day: num(d) };
}

const VAR_RE = /\{(page|reason|criterion|criteria|discussion|subpage|user|creator|date|year|month|monthName|day|n|result|rationale|label|logdate)\}/g;

export function fillVars(template: string, vars: Record<string, string | number | undefined>): string {
  return template.replace(VAR_RE, (m, k: string) => (vars[k] === undefined ? m : String(vars[k])));
}

export function escapePipes(reason: string): string {
  let out = '';
  let t = 0;
  let l = 0;
  for (let i = 0; i < reason.length; i++) {
    const two = reason.slice(i, i + 2);
    if (two === '{{') { t++; out += two; i++; continue; }
    if (two === '}}' && t) { t--; out += two; i++; continue; }
    if (two === '[[') { l++; out += two; i++; continue; }
    if (two === ']]' && l) { l--; out += two; i++; continue; }
    out += reason[i] === '|' && !t && !l ? '{{!}}' : reason[i];
  }
  return out;
}

const nameKey = (s: string) => {
  const x = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return x.charAt(0).toUpperCase() + x.slice(1);
};

function matchBraces(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === '{' && text[i + 1] === '{') { depth++; i++; continue; }
    if (text[i] === '}' && text[i + 1] === '}') { depth--; i++; if (depth === 0) return i + 1; }
  }
  return -1;
}

function templateNameAt(text: string, start: number): string {
  const m = /^\{\{\s*([^|{}<\n]+?)\s*(?:\||\}\}|\n)/.exec(text.slice(start, start + 300));
  return m ? m[1] : '';
}

function stripPrefix(name: string, prefixes: string[]): string {
  const i = name.indexOf(':');
  if (i > 0 && prefixes.includes(name.slice(0, i).trim().toLowerCase())) return name.slice(i + 1);
  return name;
}

export function templatePrefixes(site: SiteInfo): string[] {
  const out = new Set(['template']);
  const ns = site.namespaces.get(10);
  if (ns) { out.add(ns.name.toLowerCase()); out.add(ns.canonical.toLowerCase()); }
  for (const [k, v] of site.lookup) if (v === 10) out.add(k);
  return [...out];
}

export function findTemplateCalls(text: string, names: string[], prefixes: string[] = ['template']): { start: number; end: number; name: string }[] {
  const want = new Set(names.map((n) => nameKey(stripPrefix(n, prefixes))));
  const out: { start: number; end: number; name: string }[] = [];
  if (!want.size) return out;
  for (let i = text.indexOf('{{'); i >= 0; i = text.indexOf('{{', i + 2)) {
    if (text[i + 2] === '{') continue;
    const name = nameKey(stripPrefix(templateNameAt(text, i), prefixes));
    if (!name || !want.has(name)) continue;
    const end = matchBraces(text, i);
    if (end < 0) continue;
    out.push({ start: i, end, name });
    i = end - 2;
  }
  return out;
}

export function removeTemplates(text: string, names: string[], prefixes?: string[]): { text: string; removed: number } {
  const found = findTemplateCalls(text, names, prefixes);
  let out = text;
  for (const f of [...found].reverse()) {
    let end = f.end;
    if (out[end] === '\n') end++;
    out = out.slice(0, f.start) + out.slice(end);
  }
  return { text: found.length ? out.replace(/^\s*<noinclude>\s*<\/noinclude>\s*/, '') : text, removed: found.length };
}

export function addTag(text: string, tag: string, ns: number): string {
  const t = tag.trim();
  if (ns === 10) return `<noinclude>${t}</noinclude>${text}`;
  return `${t}\n${text}`;
}

interface PageState { title: string; ns: number; exists: boolean; revid: number | null; text: string }

async function pageStates(site: SiteInfo, titles: string[]): Promise<Map<string, PageState>> {
  const out = new Map<string, PageState>();
  if (!titles.length) return out;
  const d = await call(site.api, { action: 'query', titles: titles.join('|'), prop: 'revisions', rvprop: 'content|ids', rvslots: 'main' });
  const rename = new Map<string, string>();
  for (const n of d.query?.normalized || []) rename.set(n.to, n.from);
  for (const p of d.query?.pages || []) {
    if (p.invalid) throw new WikiError('badtitle', `${p.title || 'A title'} is not a valid title.`);
    const st: PageState = { title: p.title, ns: Number(p.ns || 0), exists: !p.missing, revid: p.revisions?.[0]?.revid ?? null, text: String(p.revisions?.[0]?.slots?.main?.content ?? '') };
    out.set(p.title, st);
    const from = rename.get(p.title);
    if (from) out.set(from, st);
  }
  return out;
}

async function pageState(site: SiteInfo, title: string): Promise<PageState> {
  const m = await pageStates(site, [title]);
  return m.get(title) || [...m.values()][0];
}

export async function pageCreator(site: SiteInfo, title: string): Promise<string | null> {
  const d = await call(site.api, { action: 'query', titles: title, prop: 'revisions', rvprop: 'user', rvdir: 'newer', rvlimit: 1 });
  return d.query?.pages?.[0]?.revisions?.[0]?.user || null;
}

export interface NominateInput {
  kind: DeletionKind;
  title: string;
  venue?: string;
  criteria?: string[];
  reason: string;
  notify: boolean;
  user: string;
  userLog?: string;
  now?: Date;
}

export async function planNomination(site: SiteInfo, cfg: DeletionConfig, input: NominateInput): Promise<DeletionPlan> {
  const now = input.now || new Date();
  const reason = input.reason.replace(/\s+/g, ' ').trim();
  const page = await pageState(site, input.title);
  if (!page?.exists || page.revid === null) throw new WikiError('missingtitle', `${input.title} does not exist.`);
  if (page.ns === 828) throw new WikiError('badns', 'Module pages cannot hold a tag; nominate them by hand.');
  const creator = await pageCreator(site, page.title);
  const notes: string[] = [];
  const edits: PlannedEdit[] = [];
  const dv = dateVars(site.lang, cfg, now);
  const prefixes = templatePrefixes(site);
  let proc: ProcessBase;
  let tag: string;
  let notify: string;
  let venue: VenueConfig | null = null;
  let discussion: string | null = null;
  let label = '';
  const vars: Record<string, string | number | undefined> = { page: page.title, reason: escapePipes(reason), user: input.user, creator: creator || '', ...dv };
  vars.logdate = fillVars(cfg.logDate, vars);

  if (input.kind === 'speedy') {
    if (!cfg.speedy) throw new WikiError('noconfig', 'This wiki has no speedy deletion setup.');
    proc = cfg.speedy;
    const picked = (input.criteria || []).map((c) => cfg.speedy!.criteria.find((x) => x.code === c)).filter((x): x is SpeedyCriterion => !!x);
    if (cfg.speedy.criteria.length && !picked.length) throw new WikiError('badinput', 'Pick at least one criterion.');
    for (const c of picked) if (c.namespaces.length && !c.namespaces.includes(page.ns)) notes.push(`Criterion ${c.code} is not meant for this namespace.`);
    vars.criterion = picked[0]?.code || '';
    vars.criteria = picked.map((c) => c.code).join('|');
    label = picked.map((c) => c.code).join(', ');
    tag = picked.length === 1 && picked[0].tag ? fillVars(picked[0].tag, vars) : fillVars(cfg.speedy.tag || picked[0]?.tag || '', vars);
    notify = picked.length === 1 && picked[0].notify ? picked[0].notify : cfg.speedy.notify;
    if (!tag.trim()) throw new WikiError('noconfig', 'No tag is set for this choice.');
  } else if (input.kind === 'prod') {
    if (!cfg.prod) throw new WikiError('noconfig', 'This wiki has no proposed deletion setup.');
    if (!reason) throw new WikiError('badinput', 'Give a reason.');
    proc = cfg.prod;
    tag = fillVars(cfg.prod.tag, vars);
    notify = cfg.prod.notify;
  } else {
    venue = cfg.venues.find((v) => v.id === input.venue) || null;
    if (!venue) throw new WikiError('badinput', 'Pick a discussion venue.');
    if (!reason) throw new WikiError('badinput', 'Give a reason.');
    proc = venue;
    label = venue.label;
    const first = fillVars(venue.discussion, vars);
    const candidates = [first, ...(venue.repeat ? [2, 3, 4, 5, 6, 7, 8, 9].map((n) => fillVars(fillVars(venue!.repeat, { n: cfg.localDigits ? dateVarsNum(site.lang, n) : n }), vars)) : [])];
    const states = await pageStates(site, candidates);
    discussion = candidates.find((c) => !states.get(c)?.exists) || null;
    if (!discussion) throw new WikiError('discussionexists', venue.repeat ? 'Too many earlier discussions for this page; nominate it by hand.' : `${first} already exists.`);
    if (discussion !== first) notes.push(`An earlier discussion exists; this one will be ${discussion}.`);
    const prefixEnd = venue.discussion.indexOf('{page}');
    const prefix = fillVars(venue.discussion.slice(0, prefixEnd), vars);
    vars.discussion = discussion;
    vars.subpage = discussion.startsWith(prefix) ? discussion.slice(prefix.length) : page.title;
    tag = fillVars(venue.tag, vars);
    notify = venue.notify;
  }
  if (proc.namespaces.length && !proc.namespaces.includes(page.ns)) notes.push('This process is not meant for pages in this namespace.');
  const already = findTemplateCalls(page.text, [...(cfg.speedy?.tagNames || []), ...(cfg.prod?.tagNames || []), ...cfg.venues.flatMap((v) => v.tagNames)], prefixes);
  if (already.length) notes.push(`The page already has a deletion tag: ${already.map((a) => a.name).join(', ')}.`);

  if (tag.trim()) edits.push({ title: page.title, role: 'tag', mode: 'replace', exists: true, revid: page.revid, before: page.text, after: addTag(page.text, tag, page.ns) });

  if (venue && discussion) {
    edits.push({ title: discussion, role: 'discussion', mode: 'create', exists: false, revid: null, before: '', after: fillVars(venue.text, vars) });
    if (venue.log) {
      const logTitle = fillVars(venue.log, vars);
      const st = await pageState(site, logTitle);
      const line = fillVars(venue.logEntry, vars);
      if (st?.exists && st.text.includes(line)) notes.push(`${logTitle} already lists this discussion.`);
      else edits.push(appendEdit(st, logTitle, 'log', line));
    }
  }

  if (input.notify && notify) {
    if (!creator) notes.push('The creator could not be found; nobody will be notified.');
    else if (creator === input.user) notes.push('You created the page, so nobody is notified.');
    else {
      const talk = fullTitle(site, 3, creator);
      const st = await pageState(site, talk);
      const body = fillVars(notify, vars);
      const heading = fillVars(proc.notifyHeading || '{page}', vars);
      edits.push({ title: st?.title || talk, role: 'notify', mode: 'section', exists: !!st?.exists, revid: st?.revid ?? null, before: st?.text || '', after: `${st?.text ? `${st.text.replace(/\s+$/, '')}\n\n` : ''}== ${heading} ==\n${body}`, add: body, heading });
    }
  }

  if (input.userLog?.trim()) {
    const logTitle = input.userLog.trim();
    const st = await pageState(site, logTitle);
    const what = input.kind === 'speedy' ? `speedy${label ? ` (${label})` : ''}` : input.kind === 'prod' ? 'PROD' : `${label}: [[${discussion}]]`;
    const line = `# ${dv.date}: [[:${page.title}]] — ${what}${creator ? `; {{user|${creator}}}` : ''} ~~~~~`;
    edits.push(appendEdit(st, logTitle, 'userlog', line));
  }

  return { kind: input.kind, title: page.title, ns: page.ns, creator, venue: venue?.id || null, discussion, edits, notes };
}

function appendEdit(st: PageState | undefined, title: string, role: EditRole, line: string): PlannedEdit {
  const before = st?.text || '';
  const add = before ? `${before.endsWith('\n') ? '' : '\n'}${line}` : line;
  return { title: st?.title || title, role, mode: 'append', exists: !!st?.exists, revid: st?.revid ?? null, before, after: before + add, add };
}

function dateVarsNum(lang: string, n: number): string {
  try { return new Intl.NumberFormat(lang, { useGrouping: false }).format(n); } catch { return String(n); }
}

export interface OpenDiscussion { title: string; page: string | null }

export async function openDiscussions(site: SiteInfo, cfg: DeletionConfig, venueId: string, o: { days?: number; now?: Date } = {}): Promise<OpenDiscussion[]> {
  const venue = cfg.venues.find((v) => v.id === venueId);
  if (!venue) throw new WikiError('badinput', 'Pick a discussion venue.');
  const now = o.now || new Date();
  const prefixVars: Record<string, string> = { ...dateVars(site.lang, cfg, now) };
  const prefix = fillVars(venue.discussion.slice(0, venue.discussion.indexOf('{page}')), prefixVars);
  const pageOf = (t: string) => (prefix && t.startsWith(prefix) ? t.slice(prefix.length).replace(/\s*\([^()]*\)$/, '') : null);
  const titles: string[] = [];
  if (venue.category) {
    let cont: Record<string, string> = {};
    for (let i = 0; i < 5; i++) {
      const d = await call(site.api, { action: 'query', list: 'categorymembers', cmtitle: venue.category, cmlimit: 500, cmprop: 'title', ...cont });
      for (const m of d.query?.categorymembers || []) titles.push(m.title);
      if (!d.continue) break;
      cont = d.continue;
    }
  } else if (venue.log) {
    const days = Math.min(14, Math.max(1, o.days || 7));
    const logs = [...new Set(Array.from({ length: days }, (_, i) => {
      const dv = dateVars(site.lang, cfg, new Date(now.getTime() - i * 86400_000));
      const v: Record<string, string> = { ...dv };
      v.logdate = fillVars(cfg.logDate, v);
      return fillVars(venue.log, v);
    }))];
    const states = await pageStates(site, logs);
    for (const l of logs) {
      const st = states.get(l);
      if (!st?.exists) continue;
      for (const m of st.text.matchAll(/\{\{\s*([^{}|\n]+?)\s*\}\}/g)) {
        const t = m[1].replace(/_/g, ' ').trim();
        if (prefix && t.startsWith(prefix)) titles.push(t);
      }
    }
  }
  return [...new Set(titles)].slice(0, 1000).map((t) => ({ title: t, page: pageOf(t) }));
}

export async function taggedPages(site: SiteInfo, category: string, limit = 500): Promise<{ title: string; ns: number; timestamp: string }[]> {
  const d = await call(site.api, { action: 'query', list: 'categorymembers', cmtitle: category, cmlimit: Math.min(500, Math.max(1, limit)), cmprop: 'title|timestamp', cmsort: 'timestamp' });
  return (d.query?.categorymembers || []).map((m: any) => ({ title: String(m.title), ns: Number(m.ns || 0), timestamp: String(m.timestamp || '') }));
}

export interface CloseInput { venue: string; discussion: string; result: string; rationale: string; untag: boolean; page?: string; user: string; now?: Date }

export async function planClose(site: SiteInfo, cfg: DeletionConfig, input: CloseInput): Promise<DeletionPlan> {
  const venue = cfg.venues.find((v) => v.id === input.venue);
  if (!venue) throw new WikiError('badinput', 'Pick a discussion venue.');
  if (!venue.closeTop) throw new WikiError('noconfig', 'This venue has no closing template set.');
  const result = input.result.replace(/\s+/g, ' ').trim();
  if (!result) throw new WikiError('badinput', 'Give the result.');
  const disc = await pageState(site, input.discussion);
  if (!disc?.exists || disc.revid === null) throw new WikiError('missingtitle', `${input.discussion} does not exist.`);
  const notes: string[] = [];
  const vars: Record<string, string | number | undefined> = { page: input.page || '', discussion: disc.title, result: escapePipes(result), rationale: input.rationale.trim(), user: input.user, ...dateVars(site.lang, cfg, input.now) };
  const top = fillVars(venue.closeTop, vars).trim();
  if (disc.text.trimStart().startsWith(top.split('\n')[0].slice(0, 30))) notes.push('This discussion looks closed already.');
  const bottom = venue.closeBottom ? `\n${fillVars(venue.closeBottom, vars).trim()}` : '';
  const edits: PlannedEdit[] = [{ title: disc.title, role: 'close', mode: 'replace', exists: true, revid: disc.revid, before: disc.text, after: `${top}\n${disc.text.replace(/\s+$/, '')}${bottom}\n` }];
  if (input.untag && input.page) {
    const p = await pageState(site, input.page);
    if (!p?.exists || p.revid === null) notes.push(`${input.page} does not exist, so no tag was removed.`);
    else {
      const r = removeTemplates(p.text, venue.tagNames, templatePrefixes(site));
      if (!r.removed) notes.push(`No tag of this venue was found on ${p.title}.`);
      else edits.push({ title: p.title, role: 'untag', mode: 'replace', exists: true, revid: p.revid, before: p.text, after: r.text });
    }
  }
  return { kind: 'discussion', title: input.page || disc.title, ns: disc.ns, creator: null, venue: venue.id, discussion: disc.title, edits, notes };
}

export async function planUntag(site: SiteInfo, cfg: DeletionConfig, title: string): Promise<DeletionPlan> {
  const p = await pageState(site, title);
  if (!p?.exists || p.revid === null) throw new WikiError('missingtitle', `${title} does not exist.`);
  const names = [...(cfg.speedy?.tagNames || []), ...(cfg.prod?.tagNames || [])];
  const r = removeTemplates(p.text, names, templatePrefixes(site));
  if (!r.removed) throw new WikiError('notag', `No speedy or PROD tag was found on ${p.title}.`);
  return { kind: 'speedy', title: p.title, ns: p.ns, creator: null, venue: null, discussion: null, edits: [{ title: p.title, role: 'untag', mode: 'replace', exists: true, revid: p.revid, before: p.text, after: r.text }], notes: [] };
}

export async function applyPlannedEdit(site: SiteInfo, token: Token, e: PlannedEdit, summary: string): Promise<{ title: string; revid: number | null; nochange: boolean }> {
  const csrf = await csrfToken(site.api, token);
  const params: Record<string, string | number | boolean | undefined> = { action: 'edit', title: e.title, summary, assert: 'user', token: csrf };
  if (e.mode === 'replace') Object.assign(params, { text: e.after, baserevid: e.revid ?? undefined, nocreate: true });
  else if (e.mode === 'create') Object.assign(params, { text: e.after, createonly: true });
  else if (e.mode === 'append') Object.assign(params, { appendtext: e.add ?? '' });
  else Object.assign(params, { section: 'new', sectiontitle: e.heading || '', text: e.add ?? '' });
  const d = await authedCall(site.api, params, token, true);
  const r = d.edit || {};
  if (r.result !== 'Success') throw new WikiError(r.captcha ? 'captcha' : 'editfailed', r.info || 'Edit failed');
  pageChanged(site.api, r.title || e.title);
  return { title: r.title || e.title, revid: r.newrevid ?? null, nochange: r.nochange !== undefined };
}

export async function checkPlanFresh(site: SiteInfo, plan: DeletionPlan, expect: { title: string; revid: number | null }[]): Promise<void> {
  const want = new Map(expect.map((x) => [x.title, x.revid]));
  for (const e of plan.edits) {
    if (!want.has(e.title)) throw new WikiError('editconflict', `The plan changed (${e.title}). Preview it again.`);
    if ((want.get(e.title) ?? null) !== e.revid) throw new WikiError('editconflict', `${e.title} was changed after the preview. Preview it again.`);
  }
}

export async function deletePage(site: SiteInfo, token: Token, o: { title: string; reason: string; talk?: boolean }): Promise<{ title: string; logid: number | null }> {
  const csrf = await csrfToken(site.api, token);
  const d = await authedCall(site.api, { action: 'delete', title: o.title, reason: o.reason, deletetalk: o.talk || undefined, token: csrf }, token, true);
  pageChanged(site.api, o.title);
  return { title: d.delete?.title || o.title, logid: d.delete?.logid ?? null };
}
