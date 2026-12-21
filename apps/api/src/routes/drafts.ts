import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import {
  addTalkSection, checkDrafts, draftSpace, draftTitle, edit, fillDraftMessage, firstRevisionUser, movePage, readPage, userTalkTitle, moveRights, draftWithTemplate, WikiError,
} from '@wi/core';
import { logEdit } from '../edits';
import { recordBatch } from '../batches';
import { bad, body, site, title, titles, tokenOf } from '../http';

const SUFFIX = SUMMARY_TAIL;
const AUTO: Record<string, { move: string; tag: string; notify: string }> = {
  en: { move: 'Moved to draft space', tag: 'Added {{{tag}}} to the draft', notify: 'Notice: [[{from}]] was moved to [[{to}]]' },
  bn: { move: 'খসড়া নামস্থানে স্থানান্তর', tag: 'খসড়ায় {{{tag}}} যোগ করা হয়েছে', notify: 'বিজ্ঞপ্তি: [[{from}]] পাতাটি [[{to}]]-এ স্থানান্তরিত হয়েছে' },
};

const words = (lang: string) => AUTO[lang] || AUTO.en;
const withSuffix = (s: string) => (s.endsWith(SUFFIX.trim()) ? s : s + SUFFIX);

function str(v: unknown, max: number, name: string): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > max) throw bad(`The ${name} is too long.`);
  return s;
}

export default async function draftsRoutes(app: FastifyInstance) {
  app.get('/api/drafts/space', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return { space: draftSpace(target) };
  });

  app.get('/api/drafts/rights', { config: { login: true } }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return moveRights(target.api, await tokenOf(req));
  });

  app.post('/api/drafts/check', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    try {
      return { rows: await checkDrafts(target, titles(b.titles)) };
    } catch (e) {
      if (e instanceof WikiError && e.code === 'nodraft') throw bad(e.message, 'nodraft');
      throw e;
    }
  });

  app.post('/api/drafts/move', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const space = draftSpace(target);
    if (!space) throw bad('This wiki has no Draft namespace.', 'nodraft');
    const t = title(b.title);
    const to = draftTitle(target, space, t);
    const w = words(target.lang);
    const reason = withSuffix(str(b.reason, 400, 'reason').replace(/\s+/g, ' ') || w.move);
    const template = str(b.template, 500, 'template');
    const n = b.notify && typeof b.notify === 'object' ? (b.notify as Record<string, unknown>) : null;
    const heading = n ? str(n.heading, 255, 'heading') : '';
    const message = n ? str(n.text, 10000, 'message') : '';
    if (n && !message) throw bad('Give the message for the creator.');
    const token = await tokenOf(req);

    const moved = await movePage(target.api, token, { from: t, to, reason, noredirect: b.noredirect === true, movetalk: true, watch: b.watch === true });
    await logEdit(req, { tool: 'drafts', wiki: target.dbname, title: `${moved.from} → ${moved.to}`, revid: null, summary: reason, changes: 1 });
    await recordBatch(req, { tool: 'drafts', wiki: target.dbname, op: 'move', title: moved.from, target: moved.to, summary: reason });
    const errors: string[] = [...moved.errors];

    let templateRevid: number | null = null;
    if (template) {
      try {
        const page = await readPage(target, moved.to);
        if (!page) throw new WikiError('missingtitle', `${moved.to} was not found after the move.`);
        const text = draftWithTemplate(page.text, template);
        if (text !== page.text) {
          const summary = withSuffix(w.tag.replace('{tag}', template.replace(/^\{\{|\}\}$/g, '').split('|')[0].trim()));
          const r = await edit(target.api, token, { title: page.title, text, summary, baseRevid: page.revid });
          templateRevid = r.revid;
          await logEdit(req, { tool: 'drafts', wiki: target.dbname, title: page.title, revid: r.revid, summary, changes: 1, nochange: r.nochange });
          await recordBatch(req, { tool: 'drafts', wiki: target.dbname, op: 'edit', title: page.title, revid: r.revid, baseRevid: page.revid, nochange: r.nochange, summary });
        }
      } catch (e) {
        errors.push(`template: ${(e as Error).message}`);
      }
    }

    let notified: { title: string; revid: number | null; user: string } | null = null;
    if (n) {
      try {
        const creator = (await firstRevisionUser(target, moved.to)).user;
        if (!creator) throw new WikiError('nocreator', 'The creator could not be found.');
        const talk = userTalkTitle(target, creator);
        const summary = withSuffix(w.notify.replace('{from}', moved.from).replace('{to}', moved.to));
        const r = await addTalkSection(target.api, token, talk, fillDraftMessage(heading, moved.from, moved.to), fillDraftMessage(message, moved.from, moved.to), summary);
        notified = { title: r.title, revid: r.revid, user: creator };
        await logEdit(req, { tool: 'drafts', wiki: target.dbname, title: r.title, revid: r.revid, summary, changes: 1 });
        await recordBatch(req, { tool: 'drafts', wiki: target.dbname, op: 'edit', title: r.title, revid: r.revid, summary });
      } catch (e) {
        errors.push(`notice: ${(e as Error).message}`);
      }
    }

    return { from: moved.from, to: moved.to, talkTo: moved.talkTo, redirect: moved.redirect, templateRevid, notified, errors };
  });
}
