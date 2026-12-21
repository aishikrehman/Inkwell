import { config } from './config';
import { WikiError } from './http';
import type { SiteInfo } from './sites';

export interface ParsoidOriginal { html: string; wikitext: string }

const HOUR = 3600_000;
const checks = new Map<string, { at: number; v: Promise<{ available: boolean; reason?: string }> }>();

export const restOf = (site: SiteInfo): string => site.api.replace(/api\.php$/, 'rest.php');

const pathTitle = (title: string): string => encodeURIComponent(title.replace(/ /g, '_').trim() || 'Sandbox');

async function transform(site: SiteInfo, path: string, payload: unknown, accept: string, timeout = 90_000): Promise<string> {
  const url = `${restOf(site)}/v1/transform/${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'User-Agent': config.userAgent, 'Api-User-Agent': config.userAgent, 'Content-Type': 'application/json', Accept: accept },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    throw new WikiError('parsoid', `${new URL(url).host}: ${(err as Error).message}`);
  }
  const out = await res.text();
  if (!res.ok) {
    let info = `HTTP ${res.status}`;
    try {
      const j = JSON.parse(out);
      info = j.messageTranslations?.en || j.message || j.errorKey || j.httpReason || info;
    } catch {}
    throw new WikiError(res.status === 404 ? 'noparsoid' : 'parsoid', `Parsoid: ${info}`);
  }
  return out;
}

export function bodyOf(doc: string): string {
  const open = /<body\b[^>]*>/i.exec(doc);
  if (!open) return doc;
  const start = open.index + open[0].length;
  const end = doc.toLowerCase().lastIndexOf('</body>');
  return doc.slice(start, end >= start ? end : doc.length);
}

export function withBody(doc: string, body: string): string {
  const open = /<body\b[^>]*>/i.exec(doc);
  if (!open) return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"/></head><body>${body}</body></html>`;
  const start = open.index + open[0].length;
  const end = doc.toLowerCase().lastIndexOf('</body>');
  return doc.slice(0, start) + body + (end >= start ? doc.slice(end) : '</body></html>');
}

export function wikitextToHtml(site: SiteInfo, title: string, wikitext: string): Promise<string> {
  return transform(site, `wikitext/to/html/${pathTitle(title)}`, { wikitext, body_only: false }, 'text/html; charset=utf-8');
}

export async function htmlToWikitext(site: SiteInfo, title: string, html: string, original?: ParsoidOriginal): Promise<string> {
  const full = /<body\b/i.test(html) ? html : withBody(original?.html || '', html);
  const payload: Record<string, unknown> = { html: full };
  if (original?.html) payload.original = { html: { body: original.html }, wikitext: { body: original.wikitext } };
  return transform(site, `html/to/wikitext/${pathTitle(title)}`, payload, 'text/plain; charset=utf-8');
}

export function parsoidAvailable(site: SiteInfo): Promise<{ available: boolean; reason?: string }> {
  const hit = checks.get(site.dbname);
  if (hit && Date.now() - hit.at < HOUR) return hit.v;
  const v = transform(site, `wikitext/to/html/${pathTitle('Sandbox')}`, { wikitext: "''x''", body_only: true }, 'text/html; charset=utf-8', 20_000)
    .then((html) => (/<i\b/i.test(html) ? { available: true } : { available: false, reason: 'Unexpected answer from Parsoid.' }))
    .catch((e: WikiError) => ({ available: false, reason: e.code === 'noparsoid' ? 'This wiki has no Parsoid REST API.' : e.message }));
  checks.set(site.dbname, { at: Date.now(), v });
  v.then((r) => { if (!r.available && !/no Parsoid/.test(r.reason || '')) checks.delete(site.dbname); });
  return v;
}
