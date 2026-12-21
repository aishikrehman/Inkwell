import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import { analyzeDuplicates, applyLinkChoices, disambigLinkPages, disambigOptions, edit, findDisambigLinks, WikiError, type LinkChoice } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, names, revid, site, text, title, tokenOf } from '../http';

const SUFFIX = SUMMARY_TAIL;
const AUTO: Record<string, { dab: string; dup: string; retarget: string; unlink: string }> = {
  en: { dab: 'Fixed links to disambiguation pages {dabs}: {parts}', dup: 'Removed {n} duplicate links', retarget: '{n} retargeted', unlink: '{n} unlinked' },
  bn: { dab: 'দ্ব্যর্থতা নিরসন পাতার সংযোগ ঠিক করা হয়েছে {dabs}: {parts}', dup: '{n}টি পুনরাবৃত্ত সংযোগ সরানো হয়েছে', retarget: '{n}টি পুনর্নির্দেশিত', unlink: '{n}টি সংযোগমুক্ত' },
};

const count = (v: unknown): number => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : 0);

function dabSummary(lang: string, b: Record<string, unknown>): string {
  const own = typeof b.summary === 'string' ? b.summary.trim() : '';
  if (own.length > 400) throw bad('The summary is too long.');
  if (own) return own.endsWith(SUFFIX.trim()) ? own : own + SUFFIX;
  const s = AUTO[lang] || AUTO.en;
  if (b.mode === 'dup') return s.dup.replace('{n}', String(count(b.unlinked))) + SUFFIX;
  const dabs = names(b.dabs, 20).slice(0, 5).map((d) => `[[${d}]]`).join(', ');
  const parts = [count(b.retargeted) && s.retarget.replace('{n}', String(count(b.retargeted))), count(b.unlinked) && s.unlink.replace('{n}', String(count(b.unlinked)))].filter(Boolean).join(', ');
  return s.dab.replace('{dabs}', dabs).replace('{parts}', parts || '0').replace(/\s+:/, ':') + SUFFIX;
}

function choices(v: unknown): LinkChoice[] {
  if (!Array.isArray(v)) throw bad('Give a list of link choices.');
  if (v.length > 2000) throw bad('Too many link choices.');
  return v.map((raw): LinkChoice => {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const start = Number(o.start);
    const end = Number(o.end);
    const action = o.action === 'unlink' || o.action === 'retarget' ? o.action : 'keep';
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || typeof o.raw !== 'string') throw bad('Bad link choice.');
    if (action === 'retarget' && (typeof o.to !== 'string' || !o.to.trim() || o.to.length > 255)) throw bad('Give a target for each retargeted link.');
    return { start, end, raw: o.raw, action, to: typeof o.to === 'string' ? o.to : undefined };
  });
}

export default async function disambigRoutes(app: FastifyInstance) {
  app.post('/api/disambig/analyze', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    if (b.mode === 'dup') return { mode: 'dup', ...(await analyzeDuplicates(target, t, b.perSection === true)) };
    return { mode: 'dab', ...(await findDisambigLinks(target, t)) };
  });

  app.get('/api/disambig/options', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    return disambigOptions(target, title(q.title));
  });

  app.get('/api/disambig/pages', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const limit = Math.min(5000, Math.max(1, Number(q.limit) || 500));
    try {
      return await disambigLinkPages(target, limit);
    } catch (e) {
      if (e instanceof WikiError && /qppage|badvalue|unknown/i.test(e.code + e.message)) throw bad('This wiki has no Special:DisambiguationPageLinks report.', 'nodisambig');
      throw e;
    }
  });

  app.post('/api/disambig/apply', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return applyLinkChoices(text(b.text), choices(b.choices), target);
  });

  app.post('/api/disambig/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    const sum = dabSummary(target.lang, b);
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid), minor: b.minor === true });
    await logEdit(req, { tool: 'disambig', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: count(b.retargeted) + count(b.unlinked), nochange: r.nochange });
    return { revid: r.revid, nochange: r.nochange, title: r.title || t, summary: sum };
  });
}
