import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import {
  applyKeep, archiveKind, buildArchivePlan, diff, existingTemplates, findArchives, pageTexts, parseTalk, pinnedRe, readTalkPage,
  saveTalkText, talkLocale, threadStatuses, withTemplates, localDigits, type ArchiveNaming, type SiteInfo,
} from '@wi/core';
import { logEdit } from '../edits';
import { HttpError, bad, body, site, title, tokenOf } from '../http';

const TPL = /^[^{}|[\]<>\n#]{1,120}$/u;

const TEXTS: Record<string, { pattern: string; header: string; links: string; summary: (n: number, page: string, targets: string, days: number | null) => string }> = {
  en: {
    pattern: '{page}/Archive {n}',
    header: "{{Talk archive}}\n''Previous archive: {prev}''",
    links: "'''Archives:'''",
    summary: (n, page, targets, days) => `Archiving ${n} thread${n === 1 ? '' : 's'} from [[${page}]] to ${targets}${days ? ` (older than ${days} days)` : ''}`,
  },
  bn: {
    pattern: '{page}/সংগ্রহশালা {n}',
    header: "''এটি [[{page}]] পাতার পুরনো আলোচনার সংগ্রহশালা। এই পাতার আলোচনা সম্পাদনা করবেন না।''\n''আগের সংগ্রহশালা: {prev}''",
    links: "'''সংগ্রহশালা:'''",
    summary: (n, page, targets, days) => `[[${page}]] থেকে ${localDigits(n, '০১২৩৪৫৬৭৮৯')}টি আলোচনা ${targets}-এ সংগ্রহশালাভুক্ত${days ? ` (${localDigits(days, '০১২৩৪৫৬৭৮৯')} দিনের পুরনো)` : ''}`,
  },
};
const textsOf = (lang: string) => TEXTS[lang] || TEXTS.en;

const int = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : dflt;
};
const tplList = (v: unknown, max = 30) => (Array.isArray(v) ? v : [])
  .filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter((x) => TPL.test(x)).slice(0, max);
const tplName = (v: unknown) => (typeof v === 'string' && TPL.test(v.trim()) ? v.trim() : null);
const keys = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string').slice(0, 1000);
const conflict = (msg: string) => new HttpError(409, msg, 'editconflict');

interface Opts {
  olderThanDays: number; keepAtLeast: number; pinTemplates: string[]; minComments: number; unsigned: string[];
  pattern: string; localDigits: boolean; maxBytes: number; boxTemplate: string | null; boxNames: string[]; counterTemplates: string[];
  header: string | null; linksLabel: string | null;
}

function options(v: unknown, lang: string): Opts {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const pattern = typeof o.pattern === 'string' && o.pattern.trim() ? o.pattern.trim() : textsOf(lang).pattern;
  if (!archiveKind(pattern)) throw bad('The archive name must start with {page}/ and have {n} once, or {year} (with {month} or {monthname} if you like).', 'badpattern');
  const header = typeof o.header === 'string' ? o.header.slice(0, 2000) : null;
  const linksLabel = typeof o.linksLabel === 'string' ? o.linksLabel.replace(/[\r\n]+/g, ' ').slice(0, 200) : null;
  return {
    olderThanDays: int(o.olderThanDays, 0, 3650, 90),
    keepAtLeast: int(o.keepAtLeast, 0, 100, 0),
    pinTemplates: tplList(o.pinTemplates),
    minComments: int(o.minComments, 0, 50, 0),
    unsigned: tplList(o.unsigned),
    pattern,
    localDigits: o.localDigits !== false,
    maxBytes: int(o.maxKB, 10, 2000, 150) * 1024,
    boxTemplate: tplName(o.boxTemplate),
    boxNames: tplList(o.boxNames),
    counterTemplates: tplList(o.counterTemplates),
    header,
    linksLabel,
  };
}

async function load(wiki: SiteInfo, page: string, o: Opts) {
  const cur = await readTalkPage(wiki, page);
  if (!cur) throw new HttpError(404, `${page} does not exist.`, 'missing');
  if (cur.ns % 2 !== 1 && cur.ns !== 4 && cur.ns !== 2) throw bad(`${cur.title} is not a talk, user or project page.`, 'notalk');
  const loc = withTemplates(await talkLocale(wiki), { unsigned: o.unsigned });
  return { cur, loc, talk: parseTalk(cur.text, loc) };
}

async function plan(wiki: SiteInfo, b: Record<string, unknown>) {
  const page = title(b.page, 'page');
  const o = options(b.options, wiki.lang);
  const { cur, loc, talk } = await load(wiki, page, o);
  const base = Number(b.baseRevid) || 0;
  if (base && cur.revid !== base) throw conflict(`${cur.title} was edited after you loaded it. Load it again and check the threads.`);
  const asked = keys(b.threads);
  const skipped: { key: string; reason: string }[] = [];
  let picked: number[];
  if (asked.length) {
    const byKey = new Map(talk.threads.map((t, i) => [t.key, i]));
    const gone = asked.filter((k) => !byKey.has(k));
    if (gone.length) throw conflict(`These threads are no longer on the page: ${gone.slice(0, 5).join('; ')}. Load it again.`);
    const pin = pinnedRe(o.pinTemplates);
    picked = [];
    for (const k of asked) {
      const i = byKey.get(k)!;
      const t = talk.threads[i];
      if (t.level !== 2) skipped.push({ key: k, reason: 'notlevel2' });
      else if (pin.test(t.text)) skipped.push({ key: k, reason: 'pinned' });
      else picked.push(i);
    }
  } else {
    picked = threadStatuses(talk, o).map((s, i) => (s === 'old' ? i : -1)).filter((i) => i >= 0);
  }
  const set = new Set(picked);
  const st = applyKeep(talk, talk.threads.map((_, i) => (set.has(i) ? 'go' : 'stay')), o.keepAtLeast, (i) => set.has(i), 'stay');
  for (const i of picked) if (st[i] === 'stay') skipped.push({ key: talk.threads[i].key, reason: 'keep' });
  picked = picked.filter((i) => st[i] === 'go');
  if (archiveKind(o.pattern) === 'dated') {
    for (const i of picked) if (talk.threads[i].lastTime === null) skipped.push({ key: talk.threads[i].key, reason: 'undated' });
    picked = picked.filter((i) => talk.threads[i].lastTime !== null);
  }
  if (!picked.length) throw bad('No threads to archive with these settings.', 'nochange');

  const naming: ArchiveNaming = { pattern: o.pattern, page: cur.title, digits: o.localDigits && loc.digits !== '0123456789' ? loc.digits : null, months: loc.months };
  const archives = await findArchives(wiki, naming);
  const tx = textsOf(wiki.lang);
  const have = await existingTemplates(wiki, [o.boxTemplate || '']);
  const draft = buildArchivePlan({
    talk, title: cur.title, selected: picked, naming, archives, texts: {}, maxBytes: o.maxBytes,
    header: { newHeader: o.header ?? tx.header, linksLabel: o.linksLabel ?? tx.links },
    boxTemplate: o.boxTemplate && have.has(o.boxTemplate) ? o.boxTemplate : null, boxNames: o.boxNames, counterTemplates: o.counterTemplates,
  });
  const targets = draft.targets;
  const texts = await pageTexts(wiki, targets);
  const result = buildArchivePlan({
    talk, title: cur.title, selected: picked, naming, archives: archives.concat(targets.filter((t) => texts[t] !== null && !archives.some((a) => a.title === t)).map((t) => ({ title: t, key: 0, bytes: 0 }))),
    texts, maxBytes: o.maxBytes,
    header: { newHeader: o.header ?? tx.header, linksLabel: o.linksLabel ?? tx.links },
    boxTemplate: o.boxTemplate && have.has(o.boxTemplate) ? o.boxTemplate : null, boxNames: o.boxNames, counterTemplates: o.counterTemplates,
  });
  const own = typeof b.summary === 'string' ? b.summary.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  const base0 = own || tx.summary(result.assignments.length, cur.title, result.targets.map((t) => `[[${t}]]`).join(', '), asked.length && b.byAge !== true ? null : o.olderThanDays || null);
  const summary = base0.endsWith(SUMMARY_TAIL.trim()) ? base0 : base0.slice(0, 450) + SUMMARY_TAIL;
  return { cur, result, skipped, summary, archives };
}

export default async function archiverRoutes(app: FastifyInstance) {
  app.post('/api/archiver/scan', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const page = title(b.page, 'page');
    const o = options(b.options, wiki.lang);
    const { cur, loc, talk } = await load(wiki, page, o);
    const status = threadStatuses(talk, o);
    const naming: ArchiveNaming = { pattern: o.pattern, page: cur.title, digits: o.localDigits && loc.digits !== '0123456789' ? loc.digits : null, months: loc.months };
    const archives = await findArchives(wiki, naming).catch(() => []);
    return {
      title: cur.title, revid: cur.revid, timestamp: cur.timestamp, bytes: talk.text.length,
      threads: talk.threads.map((t, i) => ({
        key: t.key, heading: t.heading, level: t.level, bytes: t.bytes, comments: t.comments.filter((c) => c.time !== null).length,
        firstTime: t.firstTime, lastTime: t.lastTime, authors: t.authors.slice(0, 20), status: status[i],
      })),
      archives,
      defaults: { pattern: textsOf(wiki.lang).pattern, header: textsOf(wiki.lang).header, linksLabel: textsOf(wiki.lang).links },
    };
  });

  app.post('/api/archiver/plan', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const { cur, result, skipped, summary, archives } = await plan(wiki, b);
    const edits = await Promise.all(result.edits.map(async (e) => ({
      title: e.title, isNew: e.isNew, threads: e.threads, bytes: e.after.length,
      diff: e.isNew ? null : await diff(wiki, e.title, e.after).catch(() => null),
      text: e.isNew ? e.after : null,
    })));
    return { title: cur.title, revid: cur.revid, assignments: result.assignments, targets: result.targets, skipped, edits, summary, archives: archives.length };
  });

  app.post('/api/archiver/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    if (!Number(b.baseRevid)) throw bad('Load the page and review the plan first.');
    const token = await tokenOf(req);
    const { cur, result, summary } = await plan(wiki, b);
    const saved: { title: string; revid: number | null; isNew: boolean }[] = [];
    const archivesFirst = [...result.edits.filter((e) => e.title !== cur.title), ...result.edits.filter((e) => e.title === cur.title)];
    for (const e of archivesFirst) {
      const isTalk = e.title === cur.title;
      try {
        const r = await saveTalkText(wiki, token, {
          title: e.title, text: e.after, summary, createOnly: e.isNew || undefined, nocreate: !e.isNew || undefined,
          baseTimestamp: isTalk ? cur.timestamp : undefined,
        });
        saved.push({ title: r.title, revid: r.revid, isNew: e.isNew });
        await logEdit(req, { tool: 'archiver', wiki: wiki.dbname, title: r.title, revid: r.revid, summary, changes: e.threads, nochange: r.nochange });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new HttpError(409, saved.length
          ? `Saving ${e.title} failed (${msg}). Already saved: ${saved.map((s) => s.title).join(', ')}. The talk page was not changed; check the archives before trying again.`
          : `Saving ${e.title} failed: ${msg}`, isTalk ? 'talkfailed' : 'savefailed');
      }
    }
    return { saved, count: result.assignments.length, targets: result.targets, summary };
  });
}
