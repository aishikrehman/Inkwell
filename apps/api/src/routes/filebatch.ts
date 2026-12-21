import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { catSyntax, edit, fileInfo, fileTitle, normCat, planContext, planFiles, regexOf, subcategories, type FileAction, type PlanContext, type SiteInfo } from '@wi/core';
import { logEdit } from '../edits';
import { recordBatch } from '../batches';
import { bad, body, names, revid, site, text, title, titles, tokenOf } from '../http';

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const pos = (v: unknown): 'top' | 'bottom' => (v === 'top' ? 'top' : 'bottom');

function actions(v: unknown): FileAction[] {
  if (!Array.isArray(v) || !v.length) throw bad('Choose at least one change.');
  if (v.length > 20) throw bad('Give at most 20 changes.');
  return v.map((raw): FileAction => {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    switch (o.type) {
      case 'addcat':
      case 'removecat': {
        const list = names(o.names, 50);
        if (!list.length) throw bad('Give at least one category.');
        return { type: o.type, names: list };
      }
      case 'replace': {
        const find = str(o.find, 2000);
        if (!find) throw bad('Give the text to find.');
        const regex = o.regex === true;
        const flags = str(o.flags, 10);
        if (regex) {
          try {
            regexOf(find, flags);
          } catch {
            throw bad('The pattern is not a valid regular expression.', 'badregex');
          }
        }
        return { type: 'replace', find, replace: str(o.replace, 5000), regex, flags };
      }
      case 'template': {
        const t = str(o.text, 5000).trim();
        if (!/^\{\{[^{}|]+/.test(t) || !t.endsWith('}}')) throw bad('Give the template call, like {{Name|…}}.');
        return { type: 'template', text: t, mode: o.mode === 'add' ? 'add' : 'replace', replaces: names(o.replaces, 20), position: pos(o.position) };
      }
      case 'append': {
        const t = str(o.text, 5000);
        if (!t.trim()) throw bad('Give the text to add.');
        return { type: 'append', text: t, position: pos(o.position) };
      }
      case 'degrandparent':
        return { type: 'degrandparent', category: title(o.category, 'category') };
      default:
        throw bad('Unknown change.');
    }
  });
}

function givenContext(target: SiteInfo, v: unknown): PlanContext | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const syn = catSyntax(target);
  const subcats = new Map<string, Set<string>>();
  for (const [parent, list] of Object.entries(v as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    subcats.set(normCat(syn, parent), new Set(list.filter((x): x is string => typeof x === 'string').slice(0, 5000).map((x) => normCat(syn, x))));
  }
  return { subcats };
}

const SUMMARY: Record<string, string> = {
  en: `Batch file change: {changes} · ${SITE_NAME}`,
  bn: `একাধিক ফাইলে পরিবর্তন: {changes} · ${SITE_NAME}`,
};

function fileSummary(lang: string, changes: string): string {
  return (SUMMARY[lang] || SUMMARY.en).replace('{changes}', changes);
}

export default async function filebatchRoutes(app: FastifyInstance) {
  app.post('/api/filebatch/info', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const list = titles(b.titles).map((t) => fileTitle(target, t));
    return { files: await fileInfo(target, list) };
  });

  app.post('/api/filebatch/subcats', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const depth = Math.max(1, Math.min(5, Number(b.depth) || 3));
    const syn = catSyntax(target);
    const name = normCat(syn, title(b.category, 'category'));
    return { category: name, prefix: syn.prefix, subcats: [...(await subcategories(target, name, depth))].sort() };
  });

  app.post('/api/filebatch/plan', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const list = titles(b.titles);
    if (list.length > 100) throw bad('Give at most 100 files at a time.');
    const acts = actions(b.actions);
    const ctx = givenContext(target, b.subcats) || (await planContext(target, acts));
    return { plans: await planFiles(target, list, acts, ctx) };
  });

  app.post('/api/filebatch/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    const given = typeof b.summary === 'string' ? b.summary.trim() : '';
    if (given.length > 500) throw bad('The summary is too long.');
    const detail = str(b.detail, 300).trim();
    const note = str(b.note, 200).trim();
    const auto = fileSummary(target.lang, detail || '…');
    const sum = given || (note ? `${auto} ${note}` : auto);
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid) });
    const n = Number(b.changes);
    await logEdit(req, { tool: 'filebatch', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: Number.isInteger(n) && n > 0 ? n : 1, nochange: r.nochange });
    await recordBatch(req, { tool: 'filebatch', wiki: target.dbname, op: 'edit', title: r.title || t, revid: r.revid, baseRevid: revid(b.baseRevid), nochange: r.nochange, summary: sum });
    return { revid: r.revid, nochange: r.nochange, title: r.title || t };
  });
}
