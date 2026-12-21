import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { diff, pageStates, parseBlocks, parseTable, placeholders, plannedText, readPage, tablePages, writePage, type TitleMode, type WriteMode } from '@wi/core';
import { logEdit } from '../edits';
import { recordBatch } from '../batches';
import { bad, body, revid, site, text, title, titles, tokenOf } from '../http';

const SUFFIX = SUMMARY_TAIL;
const MAX_INPUT = 6_000_000;
const MAX_PAGE = 2_000_000;
const AUTO: Record<WriteMode, Record<string, string>> = {
  create: { en: 'Bulk page creator: new page', bn: 'গণ পাতা তৈরি: নতুন পাতা' },
  append: { en: 'Bulk page creator: text added at the end', bn: 'গণ পাতা তৈরি: শেষে লেখা যোগ' },
  prepend: { en: 'Bulk page creator: text added at the top', bn: 'গণ পাতা তৈরি: শুরুতে লেখা যোগ' },
  overwrite: { en: 'Bulk page creator: page text replaced', bn: 'গণ পাতা তৈরি: পাতার লেখা প্রতিস্থাপন' },
};

function summaryOf(lang: string, mode: WriteMode, given: unknown): string {
  const own = typeof given === 'string' ? given.replace(/\s+/g, ' ').trim() : '';
  if (own.length > 400) throw bad('The summary is too long.');
  const base = own || AUTO[mode][lang] || AUTO[mode].en;
  return base.endsWith(SUFFIX.trim()) ? base : base + SUFFIX;
}

function mode(v: unknown): WriteMode {
  if (v === undefined || v === null || v === '') return 'create';
  if (v === 'create' || v === 'append' || v === 'prepend' || v === 'overwrite') return v;
  throw bad('Unknown write mode.');
}

function str(v: unknown, max = 200): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function sized(v: unknown, max: number): string {
  const s = text(v);
  if (s.length > max) throw bad('The text is too long.');
  return s;
}

function separator(v: unknown): string {
  if (v === undefined || v === null) return '\n\n';
  if (typeof v !== 'string' || v.length > 20) throw bad('Bad separator.');
  return v;
}

export default async function pagecreatorRoutes(app: FastifyInstance) {
  app.post('/api/pagecreator/parse', async (req) => {
    const b = body(req);
    const input = sized(b.text, MAX_INPUT);
    if (b.format === 'table') {
      const table = parseTable(input, str(b.delimiter, 4) || undefined);
      const template = sized(b.template ?? '', MAX_PAGE);
      const pages = tablePages(table, str(b.titleColumn), template, str(b.titleTemplate, 300) || undefined);
      const cols = new Set(table.headers.map((h) => h.toLowerCase()));
      return { pages, headers: table.headers, delimiter: table.delimiter, unknown: placeholders(template).filter((p) => !cols.has(p.toLowerCase())) };
    }
    const tm = str(b.titleMode, 10);
    const titleMode: TitleMode = tm === 'heading' || tm === 'line' ? tm : 'bold';
    return { pages: parseBlocks(input, { start: str(b.start, 100) || undefined, end: str(b.end, 100) || undefined, titleMode, stripTitle: b.stripTitle === true, keepMarkers: b.keepMarkers === true }) };
  });

  app.post('/api/pagecreator/status', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    return { pages: await pageStates(wiki, titles(b.titles)) };
  });

  app.post('/api/pagecreator/plan', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const t = title(b.title);
    const m = mode(b.mode);
    const content = sized(b.text, MAX_PAGE);
    const cur = await readPage(wiki, t);
    const next = plannedText(m, cur ? cur.text : null, content, separator(b.separator));
    const html = next !== null && cur ? await diff(wiki, cur.title, next) : '';
    return { exists: !!cur, revid: cur?.revid ?? 0, title: cur?.title || t, skip: next === null, text: next, diff: html };
  });

  app.post('/api/pagecreator/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const t = title(b.title);
    const m = mode(b.mode);
    if (m === 'overwrite' && b.confirmOverwrite !== true) throw bad('Overwriting pages needs confirmation.', 'confirm');
    const content = sized(b.text, MAX_PAGE);
    if (!content.trim()) throw bad('The page text is empty.');
    const summary = summaryOf(wiki.lang, m, b.summary);
    const token = await tokenOf(req);
    const r = await writePage(wiki, token, { title: t, text: content, mode: m, summary, baseRevid: revid(b.baseRevid), minor: b.minor === true, separator: separator(b.separator) });
    if (!r.skipped) await logEdit(req, { tool: 'pagecreator', wiki: wiki.dbname, title: r.title, revid: r.revid, summary, changes: 1, nochange: r.nochange });
    if (!r.skipped) await recordBatch(req, { tool: 'pagecreator', wiki: wiki.dbname, op: 'edit', title: r.title, revid: r.revid, baseRevid: revid(b.baseRevid), created: r.created, nochange: r.nochange, summary });
    return { ...r, summary };
  });
}
