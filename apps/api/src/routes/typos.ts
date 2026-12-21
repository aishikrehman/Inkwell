import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import {
  applyTypoPlan, BN_RULES, checkTypos, diff, edit, loadTypoList, readBnRules, readPage, readSpellingChoices, readTypoPicks, readUserTypoRules, siteInfo, typoSummary, WikiError,
  type BnRuleId, type TypoListSource, type TypoPlan,
} from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, revid, site, text as textOf, title, tokenOf } from '../http';

function lists(v: unknown): TypoListSource[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 5) throw bad('Give at most 5 typo lists.');
  return v.map((x) => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    const wiki = typeof o.wiki === 'string' ? o.wiki.trim() : '';
    if (!/^[a-z0-9_]{2,40}$/.test(wiki)) throw bad('Bad wiki in typo lists.');
    const page = typeof o.page === 'string' && o.page.trim() ? o.page.trim().slice(0, 255) : null;
    return { wiki, page };
  });
}

function userRules(v: unknown) {
  try {
    return readUserTypoRules(v);
  } catch (e) {
    throw bad((e as Error).message, 'badrules');
  }
}

function plan(v: unknown): TypoPlan {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  try {
    return { typos: readTypoPicks(o.typos), spelling: readSpellingChoices(o.spelling), localize: readBnRules(o.localize) };
  } catch (e) {
    throw bad((e as Error).message, 'badplan');
  }
}

function localizeOpt(v: unknown): BnRuleId[] | 'all' | null | undefined {
  if (v === 'all') return 'all';
  if (v === false || v === 'none') return null;
  if (Array.isArray(v)) return readBnRules(v);
  return undefined;
}

export default async function typosRoutes(app: FastifyInstance) {
  app.get('/api/typos/list', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const page = typeof q.page === 'string' && q.page.trim() ? q.page.trim() : null;
    const l = await loadTypoList(target, page, q.refresh === '1');
    if (!l) return { wiki: target.dbname, page, revid: null, rules: 0, skipped: [] };
    return { wiki: l.wiki, page: l.page, revid: l.revid, rules: l.compiled.length, skipped: l.skipped.slice(0, 50) };
  });

  app.get('/api/typos/rules', async () => ({ localize: BN_RULES }));

  app.post('/api/typos/check', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    let pageTitle: string | null = null;
    let base: number | null = null;
    let source: string;
    if (typeof b.title === 'string' && b.title.trim() && b.text === undefined) {
      const t = title(b.title);
      const page = await readPage(target, t, true);
      if (!page) throw new WikiError('missingtitle', `${t} does not exist.`);
      pageTitle = page.title;
      base = page.revid;
      source = page.text;
    } else source = textOf(b.text);
    const fold = b.fold && typeof b.fold === 'object' ? (b.fold as Record<string, unknown>) : {};
    const ignore = Array.isArray(b.ignore) ? b.ignore.filter((x): x is string => typeof x === 'string').slice(0, 2000) : [];
    const r = await checkTypos(target, source, {
      lists: lists(b.lists), userRules: userRules(b.rules), fold: { nukta: fold.nukta !== false, aggressive: fold.aggressive === true }, localize: localizeOpt(b.localize), ignore,
    }, siteInfo);
    return { title: pageTitle, revid: base, text: source, lang: target.lang, ...r };
  });

  app.post('/api/typos/preview', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const source = textOf(b.text);
    const r = applyTypoPlan(source, plan(b.plan));
    const t = typeof b.title === 'string' && b.title.trim() ? title(b.title) : null;
    const html = t && r.text !== source ? await diff(target, t, r.text) : '';
    return { ...r, diff: html, summary: typoSummary(target.lang, r) + SUMMARY_TAIL };
  });

  app.post('/api/typos/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} does not exist.`);
    const base = revid(b.baseRevid);
    if (base && base !== page.revid) throw new WikiError('editconflict', `${t} was changed after it was checked. Check it again.`);
    const r = applyTypoPlan(page.text, plan(b.plan));
    if (r.text === page.text) return { title: page.title, revid: page.revid, nochange: true, ...r, text: undefined };
    const extra = typeof b.note === 'string' ? b.note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    const s = typoSummary(target.lang, r);
    const summary = `${extra ? `${s}; ${extra}` : s}${SUMMARY_TAIL}`;
    const token = await tokenOf(req);
    const e = await edit(target.api, token, { title: page.title, text: r.text, summary, baseRevid: page.revid });
    const changes = r.typos + r.spelling + r.localized;
    await logEdit(req, { tool: 'typos', wiki: target.dbname, title: e.title || page.title, revid: e.revid, summary, changes, nochange: e.nochange });
    return { title: e.title || page.title, revid: e.revid, nochange: e.nochange, typos: r.typos, spelling: r.spelling, localized: r.localized, skipped: r.skipped };
  });
}
