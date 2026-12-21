import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { checkRules, edit, loadStudio, migrateParams, NS, readPage, splitTitle, studioCaps, studioConsole, studioDiff, studioPreview, studioTemplateNames, WikiError, type ParamRule, type SiteInfo } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, HttpError, revid, site, title, titles, tokenOf } from '../http';

const MAX_CODE = 2 * 1024 * 1024;
const SUMMARY: Record<string, { save: string; migrate: string }> = {
  en: { save: 'Updated with the template studio', migrate: 'Parameters of {{{tpl}}}: {rules}' },
  bn: { save: 'টেমপ্লেট স্টুডিও দিয়ে হালনাগাদ', migrate: '{{{tpl}}}-এর প্যারামিটার: {rules}' },
};

function note(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
}

function withTail(s: string, extra: string): string {
  return `${extra ? (s ? `${s}; ${extra}` : extra) : s}${SUMMARY_TAIL}`;
}

function code(v: unknown, name = 'code'): string {
  if (typeof v !== 'string') throw bad(`Give the ${name}.`);
  if (v.length > MAX_CODE) throw bad(`The ${name} is too long.`, 'toolong');
  return v;
}

function editable(site: SiteInfo, t: string, username: string): void {
  const { ns, rest } = splitTitle(site, t);
  const base = rest.replace(/\/doc$/, '');
  if (ns === NS.template || ns === NS.module) return;
  if (ns === 2 && username && (base === username || base.startsWith(`${username}/`))) return;
  throw bad('Only templates, modules, their /doc pages and your own user pages can be saved here.', 'notallowed');
}

function rulesOf(v: unknown): ParamRule[] {
  if (!Array.isArray(v) || v.length > 30) throw bad('Give between 1 and 30 rules.');
  const s = (x: unknown) => (typeof x === 'string' ? x.slice(0, 200) : '');
  const out: ParamRule[] = v.map((r) => {
    const o = r && typeof r === 'object' ? (r as Record<string, unknown>) : {};
    if (o.type === 'rename') return { type: 'rename', from: s(o.from), to: s(o.to) };
    if (o.type === 'merge') return { type: 'merge', from: Array.isArray(o.from) ? o.from.map(s).slice(0, 10) : [], to: s(o.to), sep: typeof o.sep === 'string' ? o.sep.slice(0, 20) : ' ' };
    if (o.type === 'remove') return { type: 'remove', name: s(o.name), onlyEmpty: o.onlyEmpty !== false };
    if (o.type === 'default') return { type: 'default', name: s(o.name), value: typeof o.value === 'string' ? o.value.slice(0, 2000) : '' };
    throw bad('Unknown rule.');
  });
  const err = checkRules(out);
  if (err) throw bad(err, 'badrules');
  return out;
}

function ruleText(r: ParamRule): string {
  if (r.type === 'rename') return `${r.from} → ${r.to}`;
  if (r.type === 'merge') return `${r.from.join(' + ')} → ${r.to}`;
  if (r.type === 'remove') return `− ${r.name}`;
  return `+ ${r.name}`;
}

const modelOf = (site: SiteInfo, t: string) => (splitTitle(site, t).ns === NS.module && !/\/doc$/.test(t) ? 'Scribunto' : 'wikitext') as 'Scribunto' | 'wikitext';

async function migrateOne(target: SiteInfo, t: string, names: string[], rules: ParamRule[]) {
  const page = await readPage(target, t);
  if (!page) return { title: t, revid: 0, exists: false, changed: false, calls: 0, log: [] as string[], conflicts: [] as string[], before: '', after: '' };
  const r = migrateParams(target, page.text, names, rules);
  return { title: page.title, revid: page.revid, exists: true, changed: r.text !== page.text, calls: r.calls, log: r.log, conflicts: r.conflicts, before: page.text, after: r.text };
}

const userOf = (req: FastifyRequest) => req.session.username || '';

export default async function studioRoutes(app: FastifyInstance) {
  app.get('/api/studio/caps', async (req) => {
    const q = req.query as Record<string, unknown>;
    return studioCaps(await site(q.wiki));
  });

  app.get('/api/studio/page', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return loadStudio(target, title(q.title));
  });

  app.post('/api/studio/preview', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const call = typeof b.call === 'string' ? b.call.slice(0, 20_000) : '';
    if (!call.trim()) throw bad('Give a sample call.');
    const caps = await studioCaps(target);
    return studioPreview(target, { title: title(b.title), code: code(b.code), call, sandbox: caps.templateSandbox });
  });

  app.post('/api/studio/console', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const question = typeof b.question === 'string' ? b.question.slice(0, 20_000) : '';
    if (!question.trim()) throw bad('Give a Lua line to run.');
    const session = typeof b.session === 'number' && Number.isInteger(b.session) && b.session > 0 ? b.session : null;
    return studioConsole(target, { title: title(b.title), code: code(b.code), question, session });
  });

  app.post('/api/studio/diff', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 2) throw bad('Give one or two pages.');
    const items = [];
    for (const x of b.items) {
      const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
      const t = title(o.title);
      const page = await readPage(target, t);
      const text = code(o.text, 'text');
      items.push({ title: page?.title || t, exists: !!page, revid: page?.revid ?? 0, same: !!page && page.text === text, diff: page && page.text !== text ? await studioDiff(target, page.title, text, modelOf(target, page.title)) : '' });
    }
    return { items };
  });

  app.post('/api/studio/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    editable(target, t, userOf(req));
    const text = code(b.text, 'text');
    const summary = withTail((SUMMARY[target.lang] || SUMMARY.en).save, note(b.note));
    const base = revid(b.baseRevid);
    const token = await tokenOf(req);
    try {
      const r = await edit(target.api, token, { title: t, text, summary, baseRevid: base, createOnly: !base });
      await logEdit(req, { tool: 'studio', wiki: target.dbname, title: r.title || t, revid: r.revid, summary, changes: 1, nochange: r.nochange });
      return { title: r.title || t, revid: r.revid, nochange: r.nochange };
    } catch (e) {
      if (e instanceof WikiError && /protectedpage|cascadeprotected|protectednamespace|editinterface|permissiondenied/.test(e.code)) throw new HttpError(403, `${t}: ${e.message}`, e.code);
      throw e;
    }
  });

  app.get('/api/studio/names', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return { names: await studioTemplateNames(target, title(q.title)) };
  });

  app.post('/api/studio/migrate', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const rules = rulesOf(b.rules);
    const names = await studioTemplateNames(target, title(b.template, 'template'));
    const list = titles(b.titles);
    if (list.length > 50) throw bad('Check at most 50 pages at a time.');
    const rows = [];
    for (const t of list) rows.push(await migrateOne(target, t, names, rules));
    return { names, rows: rows.map(({ before, ...r }) => ({ ...r, before: r.changed ? before : '', after: r.changed ? r.after : '' })) };
  });

  app.post('/api/studio/migrate/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const rules = rulesOf(b.rules);
    const tpl = title(b.template, 'template');
    const names = await studioTemplateNames(target, tpl);
    const r = await migrateOne(target, title(b.title), names, rules);
    if (!r.exists) throw new WikiError('missingtitle', `${r.title} does not exist.`);
    const base = revid(b.baseRevid);
    if (base && base !== r.revid) throw new WikiError('editconflict', `${r.title} was changed after it was checked. Check it again.`);
    if (!r.changed) return { title: r.title, revid: null, nochange: true, conflicts: r.conflicts };
    const summary = withTail((SUMMARY[target.lang] || SUMMARY.en).migrate.replace('{tpl}', splitTitle(target, tpl).rest).replace('{rules}', rules.map(ruleText).join(', ')).slice(0, 400), note(b.note));
    const token = await tokenOf(req);
    const e = await edit(target.api, token, { title: r.title, text: r.after, summary, baseRevid: r.revid });
    await logEdit(req, { tool: 'studio', wiki: target.dbname, title: e.title || r.title, revid: e.revid, summary, changes: r.log.length, nochange: e.nochange });
    return { title: e.title || r.title, revid: e.revid, nochange: e.nochange, conflicts: r.conflicts };
  });
}
