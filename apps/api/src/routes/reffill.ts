import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { applyRefs, diff, edit, findCiteTemplates, proposeRefs, readPage, siteInfo, WikiError, type CiteTemplates, type SiteInfo } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, revid, site, text, title, tokenOf } from '../http';

const SUMMARY: Record<string, string> = {
  en: `Filled {n} bare references with citation templates · ${SITE_NAME}`,
  bn: `{n}টি খালি ইউআরএল তথ্যসূত্র উদ্ধৃতি টেমপ্লেট দিয়ে পূরণ · ${SITE_NAME}`,
};

function refSummary(lang: string, n: number, note: string): string {
  const auto = (SUMMARY[lang] || SUMMARY.en).replace('{n}', String(n));
  return note ? `${auto} ${note}` : auto;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const cache = new Map<string, { at: number; value: Promise<CiteTemplates> }>();

async function templatesFor(target: SiteInfo): Promise<CiteTemplates> {
  const hit = cache.get(target.dbname);
  if (hit && Date.now() - hit.at < 3600_000) return hit.value;
  const value = siteInfo('enwiki').then((en) => findCiteTemplates(en, target));
  cache.set(target.dbname, { at: Date.now(), value });
  value.catch(() => cache.delete(target.dbname));
  return value;
}

function picks(v: unknown): { raw: string; replacement: string }[] {
  if (!Array.isArray(v) || !v.length) throw bad('Choose at least one reference.', 'nopicks');
  if (v.length > 100) throw bad('Choose at most 100 references.');
  return v.map((x) => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    const raw = typeof o.raw === 'string' ? o.raw : '';
    const replacement = typeof o.replacement === 'string' ? o.replacement.trim() : '';
    if (!raw || raw.length > 4000 || !replacement || replacement.length > 8000) throw bad('Bad reference change.');
    if (!/^<ref\b/i.test(replacement) || !/<\/ref\s*>$/i.test(replacement)) throw bad('A new reference must start with <ref> and end with </ref>.', 'badref');
    return { raw, replacement };
  });
}

export default async function reffillRoutes(app: FastifyInstance) {
  app.get('/api/reffill/templates', async (req) => {
    const target = await site((req.query as Record<string, unknown>).wiki);
    return templatesFor(target);
  });

  app.post('/api/reffill/scan', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const page = await readPage(target, t, b.follow === true);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    const templates = await templatesFor(target);
    const refs = await proposeRefs(target, page.text, templates, { accessDate: str(b.accessDate, 40) || null, max: 50 });
    return { title: page.title, revid: page.revid, oldText: page.text, refs, templates };
  });

  app.post('/api/reffill/apply', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const list = picks(b.picks);
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    const r = applyRefs(page.text, list);
    return { title: page.title, revid: page.revid, oldText: page.text, text: r.text, applied: r.applied, diff: r.applied ? await diff(target, page.title, r.text) : '' };
  });

  app.post('/api/reffill/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    const n = Number(b.n ?? 0);
    if (!Number.isInteger(n) || n < 1 || n > 100) throw bad('Bad reference count.');
    const token = await tokenOf(req);
    const sum = refSummary(target.lang, n, str(b.note, 200));
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid) });
    await logEdit(req, { tool: 'reffill', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: n, nochange: r.nochange });
    return { revid: r.revid, nochange: r.nochange, title: r.title || t };
  });
}
