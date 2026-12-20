import { call, WikiError } from './http';
import { authedCall, csrfToken, type Token } from './auth';
import { fullTitle, splitTitle, type SiteInfo } from './sites';
import { movePageStates } from './batchmove';

export interface DraftSpace { id: number; name: string; talk: number }

export type DraftStatus = 'ok' | 'missing' | 'notarticle' | 'redirect' | 'draftexists' | 'invalid';

export interface DraftCheck {
  title: string;
  draft: string;
  status: DraftStatus;
  creator: string | null;
  created: string | null;
  protection: string[];
}

export function draftSpace(site: SiteInfo): DraftSpace | null {
  const byCanonical = [...site.namespaces.values()].find((n) => n.canonical.toLowerCase() === 'draft');
  const ns = byCanonical || site.namespaces.get(118);
  if (!ns || ns.id < 1 || ns.id % 2) return null;
  return { id: ns.id, name: ns.name, talk: ns.id + 1 };
}

export function draftTitle(site: SiteInfo, space: DraftSpace, title: string): string {
  return fullTitle(site, space.id, splitTitle(site, title).rest);
}

export function fillDraftMessage(text: string, title: string, draft: string): string {
  return text.replace(/\$1/g, title).replace(/\$2/g, draft);
}

export async function firstRevisionUser(site: SiteInfo, title: string): Promise<{ user: string | null; timestamp: string | null }> {
  const d = await call(site.api, { action: 'query', prop: 'revisions', rvprop: 'user|timestamp', rvdir: 'newer', rvlimit: 1, titles: title });
  const r = d.query?.pages?.[0]?.revisions?.[0];
  if (!r) return { user: null, timestamp: null };
  return { user: r.userhidden !== undefined || !r.user ? null : String(r.user), timestamp: r.timestamp || null };
}

async function pool<T, R>(list: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  }));
  return out;
}

export async function checkDrafts(site: SiteInfo, titles: string[]): Promise<DraftCheck[]> {
  const space = draftSpace(site);
  if (!space) throw new WikiError('nodraft', 'This wiki has no Draft namespace.');
  const drafts = titles.map((t) => draftTitle(site, space, t));
  const states = await movePageStates(site, [...titles, ...drafts]);
  const rows = titles.map((t, i): DraftCheck => {
    const a = states.get(t)!;
    const b = states.get(drafts[i])!;
    const row: DraftCheck = { title: a.title, draft: b.title, status: 'ok', creator: null, created: null, protection: a.protection };
    if (a.invalid || b.invalid) row.status = 'invalid';
    else if (!a.exists) row.status = 'missing';
    else if (a.ns !== 0) row.status = 'notarticle';
    else if (a.redirect) row.status = 'redirect';
    else if (b.exists) row.status = 'draftexists';
    return row;
  });
  await pool(rows.filter((r) => r.status === 'ok'), 6, async (r) => {
    const f = await firstRevisionUser(site, r.title);
    r.creator = f.user;
    r.created = f.timestamp;
  });
  return rows;
}

export function userTalkTitle(site: SiteInfo, user: string): string {
  return fullTitle(site, 3, user);
}

export async function addTalkSection(api: string, token: Token, title: string, heading: string, text: string, summary: string): Promise<{ revid: number | null; title: string }> {
  const csrf = await csrfToken(api, token);
  const d = await authedCall(api, {
    action: 'edit',
    title,
    section: 'new',
    sectiontitle: heading,
    text,
    summary,
    assert: 'user',
    token: csrf,
  }, token, true);
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  return { revid: e.newrevid ?? null, title: e.title || title };
}

export function draftWithTemplate(text: string, template: string): string {
  const t = template.trim();
  const wiki = /^\{\{[\s\S]*\}\}$/.test(t) ? t : `{{${t}}}`;
  return text.startsWith(wiki) ? text : `${wiki}\n${text}`;
}
