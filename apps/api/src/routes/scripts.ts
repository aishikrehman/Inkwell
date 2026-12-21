import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { applyScriptChanges, call, diff, edit, hostOf, parseImports, readPage, scriptDirectory, scriptLocation, setGadgets, siteGadgets, siteInfo, wikis, WikiError, type ScriptChanges, type ScriptRef, type SiteInfo } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, HttpError, revid, site, title, tokenOf } from '../http';

const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const SUMMARY: Record<string, { add: string; remove: string; toggle: string }> = {
  en: { add: 'Installed {list}', remove: 'Removed {list}', toggle: 'Switched {list}' },
  bn: { add: 'ইনস্টল: {list}', remove: 'সরানো: {list}', toggle: 'চালু/বন্ধ: {list}' },
};

const userOf = (req: FastifyRequest) => {
  const u = req.session.username;
  if (!u) throw new HttpError(401, 'Log in first.', 'login');
  return u;
};

async function siteByHost(host: string): Promise<SiteInfo> {
  if (!HOST.test(host)) throw bad('Unknown wiki.', 'unknownwiki');
  for (const w of (await wikis()).values()) if (w.url.replace(/^https?:\/\//, '') === host) return siteInfo(w.dbname);
  throw bad('Unknown wiki.', 'unknownwiki');
}

async function scopeSite(req: FastifyRequest, wikiName: unknown, scope: unknown): Promise<{ site: SiteInfo; page: string }> {
  const user = userOf(req);
  if (scope === 'global') return { site: await site('metawiki'), page: `User:${user}/global.js` };
  return { site: await site(wikiName), page: `User:${user}/common.js` };
}

function refs(v: unknown): ScriptRef[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 50).map((x) => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    const wiki = typeof o.wiki === 'string' ? o.wiki.trim().toLowerCase() : '';
    const t = typeof o.title === 'string' ? o.title.replace(/_/g, ' ').trim() : '';
    if (!HOST.test(wiki) || !t || t.length > 255 || /[\n'"\\]/.test(t)) throw bad('Bad script page.');
    if (!/\.(js|css)$/i.test(t)) throw bad('Only .js and .css pages can be installed.', 'notscript');
    return { wiki, title: t };
  });
}

function keys(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 400).slice(0, 100) : [];
}

function changesOf(b: Record<string, unknown>): ScriptChanges {
  const ch = { add: refs(b.add), remove: keys(b.remove), disable: keys(b.disable), enable: keys(b.enable) };
  if (!ch.add.length && !ch.remove.length && !ch.disable.length && !ch.enable.length) throw bad('Nothing to change.', 'nochange');
  return ch;
}

const short = (key: string) => key.split('|').pop() || key;

function summaryOf(lang: string, r: { added: string[]; removed: string[]; toggled: string[] }): string {
  const s = SUMMARY[lang] || SUMMARY.en;
  const parts = [
    r.added.length ? s.add.replace('{list}', r.added.map(short).join(', ')) : '',
    r.removed.length ? s.remove.replace('{list}', r.removed.map(short).join(', ')) : '',
    r.toggled.length ? s.toggle.replace('{list}', r.toggled.map(short).join(', ')) : '',
  ].filter(Boolean);
  return `${parts.join('; ').slice(0, 400)}${SUMMARY_TAIL}`;
}

async function plan(req: FastifyRequest) {
  const b = body(req);
  const { site: s, page } = await scopeSite(req, b.wiki, b.scope);
  const current = await readPage(s, page);
  const before = current?.text || '';
  const r = applyScriptChanges(before, hostOf(s), changesOf(b));
  return { site: s, page: current?.title || page, revid: current?.revid ?? 0, before, ...r };
}

export default async function scriptRoutes(app: FastifyInstance) {
  app.get('/api/scripts/directory', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const s = await site(q.wiki);
    const row = typeof q.row === 'string' && q.row.trim() ? q.row.slice(0, 100) : undefined;
    reply.header('Cache-Control', 'public, max-age=3600');
    const r = await scriptDirectory(s.api, title(q.page, 'directory page'), row);
    const home = hostOf(s);
    return { title: r.title, home, scripts: r.scripts.map((x) => ({ ...x, ref: x.code ? scriptLocation(x.code, home) : null })) };
  });

  app.get('/api/scripts/source', async (req) => {
    const q = req.query as Record<string, unknown>;
    const s = await siteByHost(typeof q.host === 'string' ? q.host : '');
    const t = title(q.title);
    const d = await call(s.api, { action: 'query', titles: t, prop: 'revisions|info', rvprop: 'content|timestamp|user', rvslots: 'main' });
    const p = d.query?.pages?.[0];
    if (!p || p.missing || p.invalid) throw new WikiError('missingtitle', `${t} does not exist on ${s.dbname}.`);
    const rev = p.revisions?.[0];
    const text = String(rev?.slots?.main?.content || '');
    return { title: p.title, host: hostOf(s), size: text.length, text: text.slice(0, 200_000), lastEdit: rev?.timestamp || null, lastUser: rev?.user || null, model: p.contentmodel || '' };
  });

  app.get('/api/scripts/installed', { config: { login: true } }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const user = userOf(req);
    const [local, meta] = await Promise.all([site(q.wiki), site('metawiki')]);
    const read = async (s: SiteInfo, page: string) => {
      const p = await readPage(s, page);
      return { wiki: s.dbname, host: hostOf(s), title: p?.title || page, exists: !!p, revid: p?.revid ?? 0, scripts: parseImports(p?.text || '', hostOf(s)) };
    };
    const [a, g] = await Promise.all([read(local, `User:${user}/common.js`), read(meta, `User:${user}/global.js`)]);
    return { local: a, global: g };
  });

  app.post('/api/scripts/plan', { config: { login: true } }, async (req) => {
    const p = await plan(req);
    const d = p.revid ? await diff(p.site, p.page, p.text).catch(() => '') : '';
    return { title: p.page, wiki: p.site.dbname, revid: p.revid, before: p.before, after: p.text, diff: d, added: p.added, removed: p.removed, toggled: p.toggled, already: p.already };
  });

  app.post('/api/scripts/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const p = await plan(req);
    const base = revid(b.baseRevid);
    if ((base || 0) !== p.revid) throw new WikiError('editconflict', `${p.page} was changed after it was checked. Check it again.`);
    if (p.text === p.before) return { title: p.page, revid: null, nochange: true };
    const summary = summaryOf(p.site.lang, p);
    const token = await tokenOf(req);
    const r = await edit(p.site.api, token, { title: p.page, text: p.text, summary, baseRevid: p.revid || undefined, createOnly: !p.revid });
    await logEdit(req, { tool: 'scripts', wiki: p.site.dbname, title: r.title || p.page, revid: r.revid, summary, changes: p.added.length + p.removed.length + p.toggled.length, nochange: r.nochange });
    return { title: r.title || p.page, revid: r.revid, nochange: r.nochange };
  });

  app.get('/api/scripts/gadgets', async (req) => {
    const q = req.query as Record<string, unknown>;
    const s = await site(q.wiki);
    const lang = typeof q.lang === 'string' && /^[a-z-]{2,12}$/.test(q.lang) ? q.lang : s.lang;
    const token = req.session.userId && req.session.token ? await tokenOf(req) : undefined;
    try {
      return { gadgets: await siteGadgets(s, lang, token), mine: !!token };
    } catch (e) {
      if (e instanceof WikiError && /badvalue|unknown/i.test(e.code)) throw bad('This wiki has no gadgets.', 'nogadgets');
      throw e;
    }
  });

  app.post('/api/scripts/gadgets', { config: { login: true } }, async (req) => {
    const b = body(req);
    const s = await site(b.wiki);
    const raw = b.changes && typeof b.changes === 'object' && !Array.isArray(b.changes) ? (b.changes as Record<string, unknown>) : {};
    const changes = Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'boolean').slice(0, 100)) as Record<string, boolean>;
    if (!Object.keys(changes).length) throw bad('Nothing to change.', 'nochange');
    const token = await tokenOf(req);
    return { changed: await setGadgets(s, token, changes) };
  });
}
