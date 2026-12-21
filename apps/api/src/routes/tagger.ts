import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { applyTags, diff, edit, findTagTemplates, loadTagSetPage, normalizeTagSet, readPage, siteInfo, tagSummaryDetail, templateAliases, WikiError, type SiteInfo, type TagSet } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, names, revid, site, text, title, tokenOf } from '../http';

const SUMMARY: Record<string, string> = {
  en: `Maintenance tags: {changes} · ${SITE_NAME}`,
  bn: `রক্ষণাবেক্ষণ ট্যাগ: {changes} · ${SITE_NAME}`,
};

function tagSummary(lang: string, changes: string, note: string): string {
  const auto = (SUMMARY[lang] || SUMMARY.en).replace('{changes}', changes);
  return note ? `${auto} ${note}` : auto;
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const aliasCache = new Map<string, { at: number; map: Promise<Map<string, string>> }>();

function aliasesFor(target: SiteInfo, set: TagSet): Promise<Map<string, string>> {
  const list = [...new Set([...set.tags.map((t) => t.name), set.multiple, ...set.above].filter(Boolean))].sort();
  const key = `${target.dbname}|${list.join('|')}`;
  const hit = aliasCache.get(key);
  if (hit && Date.now() - hit.at < 3600_000) return hit.map;
  if (aliasCache.size > 200) aliasCache.clear();
  const map = templateAliases(target, list);
  aliasCache.set(key, { at: Date.now(), map });
  map.catch(() => aliasCache.delete(key));
  return map;
}

function tagSet(v: unknown): TagSet {
  const set = normalizeTagSet(v);
  if (!set.tags.length) throw bad('The tag set is empty.', 'emptyset');
  return set;
}

export default async function taggerRoutes(app: FastifyInstance) {
  app.post('/api/tagger/find', async (req) => {
    const b = body(req);
    const [target, source] = await Promise.all([site(b.wiki), siteInfo('enwiki')]);
    return findTagTemplates(source, target);
  });

  app.post('/api/tagger/load', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const set = await loadTagSetPage(target, t);
    if (!set) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    return { set };
  });

  app.post('/api/tagger/check', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const set = tagSet(b.set);
    const page = await readPage(target, t, b.follow === true);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    const aliases = await aliasesFor(target, set);
    const r = applyTags(target, page.text, set, aliases, { add: names(b.add, 200), remove: names(b.remove, 200), date: str(b.date, 100), group: b.group !== false });
    const changed = r.text !== page.text;
    return {
      title: page.title,
      revid: page.revid,
      oldText: page.text,
      text: r.text,
      present: r.present,
      added: r.added,
      removed: r.removed,
      skipped: r.skipped,
      grouped: r.grouped,
      diff: changed && b.diff !== false ? await diff(target, page.title, r.text) : '',
    };
  });

  app.post('/api/tagger/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    const added = names(b.added, 200);
    const removed = names(b.removed, 200);
    if (!added.length && !removed.length) throw bad('Nothing to change.', 'nochange');
    const token = await tokenOf(req);
    const sum = tagSummary(target.lang, tagSummaryDetail(added, removed), str(b.note, 200));
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid) });
    await logEdit(req, { tool: 'tagger', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: added.length + removed.length, nochange: r.nochange });
    return { revid: r.revid, nochange: r.nochange, title: r.title || t };
  });
}
