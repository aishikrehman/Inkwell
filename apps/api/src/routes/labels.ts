import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import {
  checkTerms, isLangCode, itemsOfPages, loadTerms, MAX_IDS, parseIds, planTermEdit, saveTerms, sitelinkSuggestions, termLanguages, translateTexts, WikiError, type TermChanges,
} from '@wi/core';
import { bad, body, engine, revid, site, titles, tokenOf } from '../http';
import { logEdit } from '../edits';

const MAX_LANGS = 60;

function languages(v: unknown): string[] {
  if (!Array.isArray(v)) throw bad('Give a list of languages.');
  const out = [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().toLowerCase()).filter(isLangCode))];
  if (!out.length) throw bad('Give at least one language.');
  if (out.length > MAX_LANGS) throw bad(`Give at most ${MAX_LANGS} languages.`);
  return out;
}

function lang(v: unknown, name = 'language'): string {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (!isLangCode(s)) throw bad(`Give a ${name} code.`);
  return s;
}

function ids(v: unknown): string[] {
  const out = parseIds(Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(' ') : typeof v === 'string' ? v : '');
  if (!out.length) throw bad('Give at least one item id.');
  if (out.length > MAX_IDS) throw bad(`Give at most ${MAX_IDS} items.`);
  return out;
}

function termMap(v: unknown): Record<string, string> | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw bad('Bad term list.');
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (!isLangCode(k) || typeof x !== 'string') throw bad('Bad term list.');
    out[k] = x.slice(0, 1000);
  }
  return out;
}

function aliasMap(v: unknown): Record<string, string[]> | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw bad('Bad alias list.');
  const out: Record<string, string[]> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (!isLangCode(k) || !Array.isArray(x) || x.length > 100) throw bad('Bad alias list.');
    out[k] = x.filter((a): a is string => typeof a === 'string').map((a) => a.slice(0, 1000));
  }
  return out;
}

function labelsSummary(count: number, langs: string[], note: string): string {
  const shown = langs.length > 8 ? `${langs.slice(0, 8).join(', ')}, +${langs.length - 8}` : langs.join(', ');
  const base = `Labels in many languages: ${count} term change${count === 1 ? '' : 's'} (${shown})`;
  return `${note ? `${base}; ${note}` : base} · ${SITE_NAME}`;
}

export default async function labelsRoutes(app: FastifyInstance) {
  app.get('/api/labels/languages', async (req) => {
    const q = req.query as Record<string, unknown>;
    const uselang = typeof q.uselang === 'string' && isLangCode(q.uselang) ? q.uselang : 'en';
    return { languages: await termLanguages(uselang) };
  });

  app.post('/api/labels/items', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    return { items: await itemsOfPages(wiki, titles(b.titles)) };
  });

  app.post('/api/labels/load', async (req) => {
    const b = body(req);
    const langs = languages(b.languages);
    const list = await loadTerms(ids(b.ids), langs);
    return { items: list.map((it) => ({ ...it, suggest: sitelinkSuggestions(it, langs) })) };
  });

  app.post('/api/labels/translate', async (req) => {
    const b = body(req);
    const from = lang(b.from, 'source language');
    const to = lang(b.to, 'target language');
    if (!Array.isArray(b.texts) || b.texts.length > 500) throw bad('Give at most 500 texts.');
    const texts = b.texts.map((x) => (typeof x === 'string' ? x.slice(0, 500) : ''));
    const mt = b.engine === undefined ? 'mint' : engine(b.engine);
    const out = await translateTexts(texts, from, to, mt);
    return { texts: out.map((x, i) => (x === texts[i] ? '' : x)) };
  });

  app.post('/api/labels/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const [id] = ids(typeof b.id === 'string' ? b.id : '');
    const changes: TermChanges = { labels: termMap(b.labels), descriptions: termMap(b.descriptions), aliases: aliasMap(b.aliases) };
    const langs = [...new Set([...Object.keys(changes.labels || {}), ...Object.keys(changes.descriptions || {}), ...Object.keys(changes.aliases || {})])];
    if (!langs.length) throw bad('Nothing to save.', 'nochange');
    if (langs.length > 400) throw bad('Too many languages in one edit.');
    const token = await tokenOf(req);
    const [current] = await loadTerms([id], langs);
    if (current.missing) throw new WikiError('missingtitle', `${id} was not found on Wikidata.`);
    const problems = checkTerms(current, changes);
    if (problems.length) {
      const p = problems[0];
      throw bad(p.problem === 'same' ? `Label and description are the same in ${p.lang}.` : `A value in ${p.lang} is longer than 250 characters.`, 'badterm');
    }
    const plan = planTermEdit(current, changes);
    if (!plan.count) return { id, revid: current.revid, nochange: true, count: 0, languages: [] };
    const note = typeof b.note === 'string' ? b.note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    const summary = labelsSummary(plan.count, plan.languages, note);
    const r = await saveTerms(token, id, revid(b.baserevid), plan, summary);
    await logEdit(req, { tool: 'labels', wiki: 'wikidatawiki', title: id, revid: r.revid, summary, changes: plan.count, nochange: r.nochange });
    return { id, revid: r.revid, nochange: r.nochange, count: plan.count, languages: plan.languages };
  });
}
