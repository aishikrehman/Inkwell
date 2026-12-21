import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import {
  appendTopic, diff, insertReply, locateAnchor, parseTalk, parseVoteGroups, readTalkPage, renderPreview, saveTalkText, talkLocale,
  tallyVotes, withTemplates, type ReplyAnchor, type SiteInfo,
} from '@wi/core';
import { logEdit } from '../edits';
import { HttpError, bad, body, site, title, tokenOf } from '../http';

const TPL = /^[^{}|[\]<>\n#]{1,120}$/u;
const WORDS: Record<string, { reply: string; topic: string }> = {
  en: { reply: 'Reply', topic: 'new section' },
  bn: { reply: 'উত্তর', topic: 'নতুন অনুচ্ছেদ' },
};
const tplList = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter((x) => TPL.test(x)).slice(0, 30);
const conflict = (msg: string) => new HttpError(409, msg, 'editconflict');
const MAX_COMMENT = 4000;

function anchorOf(v: unknown): ReplyAnchor {
  const a = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const heading = typeof a.heading === 'string' ? a.heading : '';
  if (!heading) throw bad('Choose a thread to reply to.');
  return {
    heading: heading.slice(0, 500),
    occurrence: Math.max(0, Math.floor(Number(a.occurrence) || 0)),
    commentIndex: a.commentIndex === undefined || a.commentIndex === null ? -1 : Math.floor(Number(a.commentIndex)),
    author: typeof a.author === 'string' ? a.author : null,
    timeText: typeof a.timeText === 'string' ? a.timeText : null,
  };
}

function topicOf(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > 250 || /\n|^=|=$/.test(s)) throw bad('The topic heading must be one line and must not start or end with "=".');
  return s;
}

function message(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw bad('Write something first.');
  if (v.length > 20000) throw bad('The message is too long.');
  return v;
}

async function compose(wiki: SiteInfo, b: Record<string, unknown>) {
  const page = title(b.page, 'page');
  const text = message(b.text);
  const sign = b.sign !== false;
  const topic = topicOf(b.newTopic);
  const cur = await readTalkPage(wiki, page);
  if (!cur && !topic) throw new HttpError(404, `${page} does not exist.`, 'missing');
  const base = Number(b.baseRevid) || 0;
  const changed = Boolean(cur && base && cur.revid !== base);
  const before = cur?.text ?? '';
  let after: string;
  let inserted: string;
  let section: string;
  if (topic) {
    ({ text: after, inserted } = appendTopic(before, topic, text, sign));
    section = topic;
  } else {
    const loc = withTemplates(await talkLocale(wiki), { unsigned: tplList(b.unsigned) });
    const p = parseTalk(before, loc);
    const at = locateAnchor(p, anchorOf(b.anchor));
    if (!at) throw conflict(changed ? 'The page changed and the comment you are replying to is gone. Load it again.' : 'That comment is not on the page any more. Load it again.');
    ({ text: after, inserted } = insertReply(p, at, text, sign));
    section = at.thread.heading;
  }
  const words = WORDS[wiki.lang] || WORDS.en;
  const anchor = section.replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/'{2,}/g, '').replace(/<[^>]+>/g, '').slice(0, 200);
  const own = typeof b.summary === 'string' ? b.summary.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  const summary = `/* ${anchor} */ ${own || (topic ? words.topic : words.reply)}${SUMMARY_TAIL}`;
  return { page, cur, before, after, inserted, summary, changed, topic };
}

export default async function discussionRoutes(app: FastifyInstance) {
  app.post('/api/discussion/load', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const page = title(b.page, 'page');
    const cur = await readTalkPage(wiki, page);
    if (!cur) return { title: page, exists: false, revid: 0, threads: [] };
    const loc = withTemplates(await talkLocale(wiki), { unsigned: tplList(b.unsigned) });
    const p = parseTalk(cur.text, loc);
    const groups = typeof b.votes === 'string' ? parseVoteGroups(b.votes.slice(0, 4000)).slice(0, 10) : [];
    return {
      title: cur.title, exists: true, revid: cur.revid, timestamp: cur.timestamp,
      threads: p.threads.map((t) => ({
        key: t.key, heading: t.heading, occurrence: t.occurrence, level: t.level, bytes: t.bytes, firstTime: t.firstTime, lastTime: t.lastTime,
        authors: t.authors,
        comments: t.comments.map((c) => ({
          prefix: c.prefix, depth: c.depth, author: c.author, time: c.time, timeText: c.timeText,
          text: c.text.length > MAX_COMMENT ? `${c.text.slice(0, MAX_COMMENT)}…` : c.text,
        })),
        votes: groups.length ? tallyVotes(t, groups) : null,
      })),
    };
  });

  app.post('/api/discussion/preview', async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const c = await compose(wiki, b);
    const target = c.cur?.title ?? c.page;
    const [html, d] = await Promise.all([
      renderPreview(wiki, target, c.inserted.replace(/~{3,5}/g, (s) => `<nowiki>${s}</nowiki>`)),
      c.cur ? diff(wiki, target, c.after).catch(() => null) : Promise.resolve(null),
    ]);
    return { title: target, revid: c.cur?.revid ?? 0, inserted: c.inserted, html, diff: d, summary: c.summary, changed: c.changed };
  });

  app.post('/api/discussion/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const wiki = await site(b.wiki);
    const token = await tokenOf(req);
    const c = await compose(wiki, b);
    const r = await saveTalkText(wiki, token, {
      title: c.cur?.title ?? c.page, text: c.after, summary: c.summary,
      baseTimestamp: c.cur?.timestamp, createOnly: !c.cur || undefined, nocreate: c.cur ? true : undefined,
    });
    await logEdit(req, { tool: 'discussion', wiki: wiki.dbname, title: r.title, revid: r.revid, summary: c.summary, changes: 1, nochange: r.nochange });
    return { title: r.title, revid: r.revid, nochange: r.nochange, inserted: c.inserted, changed: c.changed };
  });
}
