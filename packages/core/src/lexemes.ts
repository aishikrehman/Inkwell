import { authedCall, csrfToken, type Token } from './auth';
import { config } from './config';
import { call, chunks, WikiError } from './http';

export interface LexHit { id: string; label: string; description: string }
export interface LexForm { id: string; representations: Record<string, string>; features: string[] }
export interface LexSense { id: string; glosses: Record<string, string> }
export interface Lexeme {
  id: string; revid: number; lemmas: Record<string, string>; language: string; category: string;
  forms: LexForm[]; senses: LexSense[]; labels: Record<string, string>;
}
export interface NewLexeme { lemma: string; lemmaLang: string; language: string; category: string }
export interface EntryPattern { entry: string; sense: string; form: string }

export const LEXEME_ID = /^L[1-9]\d*$/;
const ITEM_ID = /^Q[1-9]\d*$/;
const LANG_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;

export const DEFAULT_ENTRY: EntryPattern = {
  entry: '== {language} ==\n\n=== {category} ===\n\'\'\'{lemma}\'\'\'\n\n{senses}\n\n{forms}\n',
  sense: '# {gloss}',
  form: '* {form} ({features})',
};

const terms = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === 'object') for (const [k, t] of Object.entries(v as Record<string, { value?: string }>)) if (t && typeof t.value === 'string') out[k] = t.value;
  return out;
};

export async function searchEntities(q: string, lang: string, type: 'lexeme' | 'item' | 'property' = 'lexeme', limit = 20): Promise<LexHit[]> {
  const s = q.trim();
  if (!s) return [];
  const d = await call(config.wikidataApi, { action: 'wbsearchentities', search: s, type, language: lang || 'en', uselang: lang || 'en', limit: Math.min(50, Math.max(1, limit)) });
  return (d.search || []).map((x: any) => ({ id: String(x.id), label: String(x.label || x.match?.text || x.id), description: String(x.description || '') }));
}

export async function entityLabelsIn(ids: string[], lang: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const want = [...new Set(ids.filter((x) => /^[QPL][1-9]\d*$/.test(x)))];
  for (const part of chunks(want, 50)) {
    const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: part.join('|'), props: 'labels', languages: lang === 'en' ? 'en' : `${lang}|en`, languagefallback: true });
    for (const id of part) {
      const l = d.entities?.[id]?.labels || {};
      out[id] = l[lang]?.value || l.en?.value || Object.values(l as Record<string, { value: string }>)[0]?.value || id;
    }
  }
  return out;
}

export function readLexeme(e: any): Omit<Lexeme, 'labels'> {
  if (!e || e.missing !== undefined || !LEXEME_ID.test(String(e.id))) throw new WikiError('missing', 'This lexeme does not exist.');
  return {
    id: e.id,
    revid: Number(e.lastrevid) || 0,
    lemmas: terms(e.lemmas),
    language: String(e.language || ''),
    category: String(e.lexicalCategory || ''),
    forms: (e.forms || []).map((f: any) => ({ id: String(f.id), representations: terms(f.representations), features: Array.isArray(f.grammaticalFeatures) ? f.grammaticalFeatures.map(String) : [] })),
    senses: (e.senses || []).map((s: any) => ({ id: String(s.id), glosses: terms(s.glosses) })),
  };
}

export async function loadLexeme(id: string, lang: string): Promise<Lexeme> {
  if (!LEXEME_ID.test(id)) throw new WikiError('badid', 'Give a lexeme id like L1234.');
  const d = await call(config.wikidataApi, { action: 'wbgetentities', ids: id });
  const lex = readLexeme(d.entities?.[id]);
  const ids = [lex.language, lex.category, ...lex.forms.flatMap((f) => f.features)];
  return { ...lex, labels: await entityLabelsIn(ids, lang) };
}

export function checkNewLexeme(v: NewLexeme): string | null {
  if (!v.lemma.trim()) return 'Give the lemma.';
  if (v.lemma.length > 400) return 'The lemma is too long.';
  if (!LANG_CODE.test(v.lemmaLang)) return 'Give the spelling language code, like bn.';
  if (!ITEM_ID.test(v.language)) return 'Give the language as a Wikidata item.';
  if (!ITEM_ID.test(v.category)) return 'Give the lexical category as a Wikidata item.';
  return null;
}

export async function findSameLexemes(v: NewLexeme): Promise<LexHit[]> {
  const hits = await searchEntities(v.lemma, v.lemmaLang, 'lexeme', 20);
  return hits.filter((h) => h.label === v.lemma.trim());
}

async function wd(token: Token, params: Record<string, string | number | undefined>): Promise<any> {
  const csrf = await csrfToken(config.wikidataApi, token);
  return authedCall(config.wikidataApi, { ...params, assert: 'user', token: csrf }, token, true);
}

export async function createLexeme(token: Token, v: NewLexeme, summary: string): Promise<{ id: string; revid: number | null }> {
  const err = checkNewLexeme(v);
  if (err) throw new WikiError('badinput', err);
  const data = { lemmas: { [v.lemmaLang]: { language: v.lemmaLang, value: v.lemma.trim() } }, language: v.language, lexicalCategory: v.category };
  const d = await wd(token, { action: 'wbeditentity', new: 'lexeme', data: JSON.stringify(data), summary });
  const id = d.entity?.id;
  if (!id) throw new WikiError('wikidata', 'Wikidata did not return a new lexeme.');
  return { id, revid: Number(d.entity?.lastrevid) || null };
}

export async function addForm(token: Token, lexeme: string, rep: { lang: string; value: string }, features: string[], summary: string, baserevid?: number): Promise<{ id: string; revid: number | null }> {
  if (!LEXEME_ID.test(lexeme)) throw new WikiError('badid', 'Bad lexeme id.');
  if (!rep.value.trim() || !LANG_CODE.test(rep.lang)) throw new WikiError('badinput', 'Give the form and its language code.');
  if (features.some((f) => !ITEM_ID.test(f))) throw new WikiError('badinput', 'Grammatical features must be Wikidata items.');
  const data = { representations: { [rep.lang]: { language: rep.lang, value: rep.value.trim() } }, grammaticalFeatures: features };
  const d = await wd(token, { action: 'wbladdform', lexemeId: lexeme, data: JSON.stringify(data), summary, baserevid });
  return { id: String(d.form?.id || ''), revid: Number(d.lastrevid) || null };
}

export async function addSense(token: Token, lexeme: string, gloss: { lang: string; value: string }, summary: string, baserevid?: number): Promise<{ id: string; revid: number | null }> {
  if (!LEXEME_ID.test(lexeme)) throw new WikiError('badid', 'Bad lexeme id.');
  if (!gloss.value.trim() || !LANG_CODE.test(gloss.lang)) throw new WikiError('badinput', 'Give the gloss and its language code.');
  const data = { glosses: { [gloss.lang]: { language: gloss.lang, value: gloss.value.trim() } } };
  const d = await wd(token, { action: 'wbladdsense', lexemeId: lexeme, data: JSON.stringify(data), summary, baserevid });
  return { id: String(d.sense?.id || ''), revid: Number(d.lastrevid) || null };
}

const pick = (m: Record<string, string>, langs: string[]): string => {
  for (const l of langs) if (m[l]) return m[l];
  return Object.values(m)[0] || '';
};

const fill = (pattern: string, vars: Record<string, string>): string =>
  pattern.replace(/\{(\w+)\}/g, (all, k: string) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : all));

export function buildEntry(lex: Lexeme, pattern: EntryPattern, langs: string[]): string {
  const label = (id: string) => lex.labels[id] || id;
  const lemma = pick(lex.lemmas, langs);
  const senses = lex.senses
    .map((s) => pick(s.glosses, langs))
    .filter(Boolean)
    .map((gloss, i) => fill(pattern.sense, { gloss, n: String(i + 1) }))
    .join('\n');
  const forms = lex.forms
    .map((f) => ({ form: pick(f.representations, langs), features: f.features.map(label).join(', ') }))
    .filter((f) => f.form)
    .map((f) => fill(pattern.form, f))
    .join('\n');
  const text = fill(pattern.entry, {
    lemma, lexeme: lex.id, language: label(lex.language), languageId: lex.language, category: label(lex.category), categoryId: lex.category,
    langcode: Object.keys(lex.lemmas)[0] || '', senses, forms,
  });
  return text.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function mergeEntry(existing: string, entry: string): string {
  if (!existing.trim()) return entry;
  return `${existing.replace(/\s+$/, '')}\n\n${entry}`;
}
