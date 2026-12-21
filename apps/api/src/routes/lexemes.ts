import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { addForm, addSense, buildEntry, createLexeme, DEFAULT_ENTRY, diff, edit, findSameLexemes, loadLexeme, LEXEME_ID, mergeEntry, readPage, searchEntities, type EntryPattern, type NewLexeme } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, revid, site, text, title, tokenOf } from '../http';

const LANG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;
const SUMMARY: Record<string, Record<'create' | 'form' | 'sense' | 'entry', string>> = {
  en: { create: 'New lexeme', form: 'Added a form', sense: 'Added a sense', entry: 'Entry from Wikidata lexeme [[d:Lexeme:{id}|{id}]]' },
  bn: { create: 'নতুন লেক্সিম', form: 'রূপ যোগ', sense: 'অর্থ যোগ', entry: 'উইকিউপাত্ত লেক্সিম [[d:Lexeme:{id}|{id}]] থেকে ভুক্তি' },
};

function summaryOf(lang: string, kind: keyof (typeof SUMMARY)['en'], note: unknown, id = ''): string {
  const s = (SUMMARY[lang] || SUMMARY.en)[kind].replace(/\{id\}/g, id);
  const extra = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  return `${extra ? `${s}; ${extra}` : s}${SUMMARY_TAIL}`;
}

const langOf = (v: unknown, fallback = 'en') => (typeof v === 'string' && LANG.test(v) ? v : fallback);
const idOf = (v: unknown) => {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
  if (!LEXEME_ID.test(s)) throw bad('Give a lexeme id like L1234.', 'badid');
  return s;
};
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function newLexeme(b: Record<string, unknown>): NewLexeme {
  return { lemma: str(b.lemma, 400), lemmaLang: str(b.lemmaLang, 20), language: str(b.language, 20).toUpperCase(), category: str(b.category, 20).toUpperCase() };
}

function patternOf(v: unknown): EntryPattern {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const one = (k: keyof EntryPattern, max: number) => (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).slice(0, max) : DEFAULT_ENTRY[k]);
  return { entry: one('entry', 20_000), sense: one('sense', 2000), form: one('form', 2000) };
}

export default async function lexemeRoutes(app: FastifyInstance) {
  app.get('/api/lexemes/search', async (req) => {
    const q = req.query as Record<string, unknown>;
    const type = q.type === 'item' ? 'item' : 'lexeme';
    return { hits: await searchEntities(str(q.q, 200), langOf(q.lang), type, 30) };
  });

  app.get('/api/lexemes/get', async (req) => {
    const q = req.query as Record<string, unknown>;
    return loadLexeme(idOf(q.id), langOf(q.lang));
  });

  app.post('/api/lexemes/same', async (req) => {
    const v = newLexeme(body(req));
    if (!v.lemma || !LANG.test(v.lemmaLang)) throw bad('Give the lemma and its language code.');
    return { hits: await findSameLexemes(v) };
  });

  app.post('/api/lexemes/create', { config: { login: true } }, async (req) => {
    const b = body(req);
    const v = newLexeme(b);
    const token = await tokenOf(req);
    const summary = summaryOf(langOf(b.uiLang), 'create', b.note);
    const r = await createLexeme(token, v, summary);
    await logEdit(req, { tool: 'lexemes', wiki: 'wikidatawiki', title: `Lexeme:${r.id}`, revid: r.revid, summary, changes: 1 });
    return r;
  });

  app.post('/api/lexemes/form', { config: { login: true } }, async (req) => {
    const b = body(req);
    const id = idOf(b.id);
    const features = Array.isArray(b.features) ? b.features.filter((x): x is string => typeof x === 'string').map((x) => x.trim().toUpperCase()).slice(0, 20) : [];
    const token = await tokenOf(req);
    const summary = summaryOf(langOf(b.uiLang), 'form', b.note);
    const r = await addForm(token, id, { lang: str(b.lang, 20), value: str(b.value, 400) }, features, summary, revid(b.baserevid));
    await logEdit(req, { tool: 'lexemes', wiki: 'wikidatawiki', title: `Lexeme:${id}`, revid: r.revid, summary, changes: 1 });
    return r;
  });

  app.post('/api/lexemes/sense', { config: { login: true } }, async (req) => {
    const b = body(req);
    const id = idOf(b.id);
    const token = await tokenOf(req);
    const summary = summaryOf(langOf(b.uiLang), 'sense', b.note);
    const r = await addSense(token, id, { lang: str(b.lang, 20), value: str(b.value, 1000) }, summary, revid(b.baserevid));
    await logEdit(req, { tool: 'lexemes', wiki: 'wikidatawiki', title: `Lexeme:${id}`, revid: r.revid, summary, changes: 1 });
    return r;
  });

  app.get('/api/lexemes/pattern', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const page = await readPage(target, title(q.title), true);
    if (!page) throw bad('This page does not exist.', 'missingtitle');
    return { title: page.title, text: page.text };
  });

  app.post('/api/lexemes/entry', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const lex = await loadLexeme(idOf(b.id), target.lang);
    const langs = [...new Set([langOf(b.lang, target.lang), target.lang, 'en'])];
    const entry = buildEntry(lex, patternOf(b.pattern), langs);
    const t = typeof b.title === 'string' && b.title.trim() ? title(b.title) : (lex.lemmas[langs[0]] || Object.values(lex.lemmas)[0] || '');
    if (!t) throw bad('Give the page title.');
    const page = await readPage(target, t);
    const after = mergeEntry(page?.text || '', entry);
    const d = page ? await diff(target, page.title, after) : '';
    return { title: page?.title || t, exists: !!page, revid: page?.revid ?? 0, before: page?.text || '', after, entry, diff: d, lexeme: lex.id };
  });

  app.post('/api/lexemes/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    if (content.length > 500_000) throw bad('The page text is too long.', 'toolong');
    const id = idOf(b.lexeme);
    const summary = summaryOf(target.lang, 'entry', b.note, id);
    const base = revid(b.baseRevid);
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: t, text: content, summary, baseRevid: base, createOnly: !base });
    await logEdit(req, { tool: 'lexemes', wiki: target.dbname, title: r.title || t, revid: r.revid, summary, changes: 1, nochange: r.nochange });
    return { title: r.title || t, revid: r.revid, nochange: r.nochange };
  });
}
