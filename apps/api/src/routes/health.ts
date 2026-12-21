import type { FastifyInstance, FastifyRequest } from 'fastify';
import { checkHealth, combineSummaries, diff, edit, readPage, TRANSFORM_IDS, transformText, TransformInputError, WikiError, type SiteInfo, type TransformId } from '@wi/core';
import { logEdit } from '../edits';
import { bad, body, revid, site, text, title, tokenOf } from '../http';
import { cors, limited } from './public';

const MAX_TEXT = 2 * 1024 * 1024;
const optionalSite = async (v: unknown): Promise<SiteInfo | null> => (typeof v === 'string' && v.trim() ? site(v) : null);

async function check(req: FastifyRequest) {
  const b = body(req);
  const [target, source] = await Promise.all([site(b.wiki), optionalSite(b.source)]);
  const stub = Number(b.stubChars);
  return checkHealth(target, title(b.title), { source, stubChars: Number.isFinite(stub) && stub > 0 ? Math.min(stub, 100_000) : undefined });
}

export default async function healthRoutes(app: FastifyInstance) {
  app.post('/api/health/check', async (req) => check(req));

  app.post('/api/health/fix', async (req) => {
    const b = body(req);
    const id = String(b.transform || '');
    if (!(TRANSFORM_IDS as readonly string[]).includes(id)) throw bad('Unknown fix.', 'notool');
    const [target, source] = await Promise.all([site(b.wiki), optionalSite(b.source)]);
    const t = title(b.title);
    const page = await readPage(target, t);
    if (!page) throw new WikiError('missingtitle', `${t} was not found on ${target.dbname}.`);
    const options = b.options && typeof b.options === 'object' && !Array.isArray(b.options) ? (b.options as Record<string, unknown>) : {};
    let r;
    try {
      r = await transformText(id as TransformId, { target, source, title: page.title, text: page.text, options });
    } catch (e) {
      if (e instanceof TransformInputError) throw bad(e.message, e.code);
      throw e;
    }
    const changed = r.text !== page.text;
    return { title: page.title, revid: page.revid, oldText: page.text, text: r.text, changed, changes: r.changes, summary: r.summary, notes: r.notes, diff: changed ? await diff(target, page.title, r.text) : '' };
  });

  app.post('/api/health/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    if (content.length > MAX_TEXT) throw bad('The page text is too long.', 'toolong');
    const sum = combineSummaries([typeof b.summary === 'string' ? b.summary.slice(0, 400) : ''], typeof b.note === 'string' ? b.note : '');
    const changes = Math.max(0, Math.min(10_000, Math.floor(Number(b.changes) || 0)));
    const token = await tokenOf(req);
    const r = await edit(target.api, token, { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid) });
    await logEdit(req, { tool: 'health', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes, nochange: r.nochange });
    return { revid: r.revid, nochange: r.nochange, title: r.title || t, summary: sum };
  });

  app.post('/api/v1/health', { config: limited(20) }, async (req, reply) => {
    cors(req, reply);
    return check(req);
  });
}
