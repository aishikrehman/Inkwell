import { authedCall, csrfToken, type Token } from './auth';
import { pageChanged } from './cache';
import { call, chunks, WikiError } from './http';
import { splitTitle, type SiteInfo } from './sites';

export const CAMPAIGN_MAX_USERS = 300;
export const CAMPAIGN_MAX_CONTRIBS = 20_000;

export interface CampaignVars { name?: string; start?: string; end?: string; signup?: string; worklist?: string }

export function campaignFill(template: string, v: CampaignVars): string {
  const map: Record<string, string> = { name: v.name || '', start: v.start || '', end: v.end || '', signup: v.signup || '', worklist: v.worklist || '' };
  return String(template || '').replace(/\r\n?/g, '\n').replace(/\$(name|start|end|signup|worklist)\b/gi, (_m, k: string) => map[k.toLowerCase()]).trim();
}

const SIGNUP: Record<string, { heading: string; intro: string }> = {
  en: { heading: 'Participants', intro: 'Add your name below with # ~~~~' },
  bn: { heading: 'অংশগ্রহণকারী', intro: 'নিচে # ~~~~ দিয়ে আপনার নাম যোগ করুন' },
};

export function campaignSignupText(lang: string, o: { heading?: string; intro?: string; users?: string[]; userNs?: string } = {}): string {
  const d = SIGNUP[lang] || SIGNUP.en;
  const heading = (o.heading || d.heading).replace(/[\r\n=]+/g, ' ').trim();
  const intro = (o.intro ?? d.intro).trim();
  const ns = o.userNs || 'User';
  const list = (o.users || []).map((u) => `# [[${ns}:${u}|${u}]]`).join('\n');
  return [`== ${heading} ==`, intro, list].filter(Boolean).join('\n') + '\n';
}

const norm = (u: string) => {
  const s = u.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
};

export function campaignParseUsers(site: SiteInfo, text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (n: string) => {
    const u = norm(n);
    if (!u || u.length > 85 || seen.has(u)) return;
    seen.add(u);
    out.push(u);
  };
  const clean = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(nowiki|pre)\b[\s\S]*?<\/\1>/gi, '');
  for (const line of clean.split('\n')) {
    let first: string | null = null;
    for (const m of line.matchAll(/\[\[\s*:?\s*([^\]|#]+?)\s*(?:\|[^\]]*)?\]\]/g)) {
      const target = m[1];
      const { ns, rest } = splitTitle(site, target);
      if ((ns === 2 || ns === 3) && rest && !rest.includes('/')) { first = rest; break; }
      const sp = /^(?:special|বিশেষ)\s*:\s*(?:contributions|contribs|অবদান)\s*\/\s*(.+)$/i.exec(target.replace(/_/g, ' ').trim());
      if (sp) { first = sp[1]; break; }
    }
    if (first) add(first);
  }
  return out;
}

export function campaignPastedUsers(site: SiteInfo, text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\n/)) {
    let s = raw.replace(/^[#*:\s]+/, '').trim();
    if (!s) continue;
    if (s.includes('[[')) { for (const u of campaignParseUsers(site, s)) if (!seen.has(u)) { seen.add(u); out.push(u); } continue; }
    const { ns, rest } = splitTitle(site, s);
    if (ns === 2 || ns === 3) s = rest;
    const u = norm(s);
    if (u && u.length <= 85 && !seen.has(u)) { seen.add(u); out.push(u); }
  }
  return out;
}

export interface CampaignContrib { user: string; title: string; ns: number; revid: number; timestamp: string; sizediff: number; size: number; isNew: boolean }

export function campaignRange(start: string, end: string): { start: string; end: string } {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(start) || !day.test(end)) throw new WikiError('baddate', 'Give dates as YYYY-MM-DD.');
  const s = `${start}T00:00:00Z`;
  const e = `${end}T23:59:59Z`;
  if (Number.isNaN(Date.parse(s)) || Number.isNaN(Date.parse(e)) || Date.parse(s) > Date.parse(e)) throw new WikiError('baddate', 'The start date must be before the end date.');
  return { start: s, end: e };
}

export async function campaignContribs(site: SiteInfo, users: string[], range: { start: string; end: string }, o: { namespaces?: number[] } = {}): Promise<{ contribs: CampaignContrib[]; truncated: boolean }> {
  const out: CampaignContrib[] = [];
  let truncated = false;
  for (const part of chunks(users, 25)) {
    let cont: Record<string, string> = {};
    for (let page = 0; page < 40; page++) {
      const d = await call(site.api, {
        action: 'query', list: 'usercontribs', ucuser: part.join('|'), ucstart: range.end, ucend: range.start, uclimit: 'max',
        ucprop: 'ids|title|timestamp|size|sizediff|flags', ucnamespace: o.namespaces?.length ? o.namespaces.join('|') : undefined, ...cont,
      });
      for (const c of d.query?.usercontribs || []) {
        out.push({ user: c.user, title: c.title, ns: Number(c.ns), revid: Number(c.revid), timestamp: c.timestamp, sizediff: typeof c.sizediff === 'number' ? c.sizediff : 0, size: Number(c.size || 0), isNew: c.new !== undefined && c.new !== false });
      }
      if (out.length >= CAMPAIGN_MAX_CONTRIBS) { truncated = true; break; }
      if (!d.continue) break;
      cont = d.continue;
      if (page === 39) truncated = true;
    }
    if (truncated && out.length >= CAMPAIGN_MAX_CONTRIBS) break;
  }
  out.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
  return { contribs: out, truncated };
}

export interface CampaignUserRow { user: string; edits: number; pages: number; created: number; added: number; net: number; last: string | null }
export interface CampaignCreated { title: string; user: string; timestamp: string; size: number }
export interface CampaignStats { rows: CampaignUserRow[]; totals: { edits: number; pages: number; created: number; added: number; net: number; active: number; participants: number }; created: CampaignCreated[] }

export function campaignStats(contribs: CampaignContrib[], users: string[]): CampaignStats {
  const by = new Map<string, { row: CampaignUserRow; pages: Set<string> }>();
  for (const u of users) by.set(u, { row: { user: u, edits: 0, pages: 0, created: 0, added: 0, net: 0, last: null }, pages: new Set() });
  const allPages = new Set<string>();
  const created: CampaignCreated[] = [];
  for (const c of contribs) {
    let e = by.get(c.user);
    if (!e) { e = { row: { user: c.user, edits: 0, pages: 0, created: 0, added: 0, net: 0, last: null }, pages: new Set() }; by.set(c.user, e); }
    const r = e.row;
    r.edits++;
    e.pages.add(c.title);
    allPages.add(c.title);
    if (c.isNew) { r.created++; created.push({ title: c.title, user: c.user, timestamp: c.timestamp, size: c.size }); }
    if (c.sizediff > 0) r.added += c.sizediff;
    r.net += c.sizediff;
    if (!r.last || c.timestamp > r.last) r.last = c.timestamp;
  }
  const rows = [...by.values()].map((x) => ({ ...x.row, pages: x.pages.size })).sort((a, b) => b.edits - a.edits || b.added - a.added || a.user.localeCompare(b.user));
  const sum = (k: 'edits' | 'created' | 'added' | 'net') => rows.reduce((n, r) => n + r[k], 0);
  created.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  return {
    rows,
    totals: { edits: sum('edits'), pages: allPages.size, created: sum('created'), added: sum('added'), net: sum('net'), active: rows.filter((r) => r.edits > 0).length, participants: users.length },
    created,
  };
}

export interface CampaignDigest { from: string; to: string; edits: number; created: CampaignCreated[]; added: number; net: number; active: string[]; top: { user: string; edits: number; added: number }[] }

export function campaignDigest(contribs: CampaignContrib[], from: string, to: string): CampaignDigest {
  const inside = contribs.filter((c) => c.timestamp >= from && c.timestamp <= to);
  const s = campaignStats(inside, []);
  return {
    from, to, edits: s.totals.edits, created: s.created, added: s.totals.added, net: s.totals.net,
    active: s.rows.filter((r) => r.edits > 0).map((r) => r.user),
    top: s.rows.slice(0, 10).map((r) => ({ user: r.user, edits: r.edits, added: r.added })),
  };
}

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const DIGEST: Record<string, { title: string; edits: string; created: string; bytes: string; active: string; newList: string; top: string; none: string; digits?: boolean }> = {
  en: { title: 'Digest {from}–{to}', edits: 'Edits', created: 'New articles', bytes: 'Bytes added', active: 'Active participants', newList: 'New articles', top: 'Most active', none: 'None' },
  bn: { title: 'সারসংক্ষেপ {from}–{to}', edits: 'সম্পাদনা', created: 'নতুন নিবন্ধ', bytes: 'যোগ হওয়া বাইট', active: 'সক্রিয় অংশগ্রহণকারী', newList: 'নতুন নিবন্ধ', top: 'সবচেয়ে সক্রিয়', none: 'নেই', digits: true },
};

export function campaignDigestHeading(lang: string, d: CampaignDigest): string {
  const L = DIGEST[lang] || DIGEST.en;
  const num = (s: string) => (L.digits ? s.replace(/[0-9]/g, (x) => BN_DIGITS[Number(x)]) : s);
  const from = d.from.slice(0, 10);
  const to = d.to.slice(0, 10);
  return L.title.replace('{from}', num(from)).replace('–{to}', from === to ? '' : `–${num(to)}`);
}

export function campaignDigestText(lang: string, d: CampaignDigest, o: { userNs?: string; maxList?: number } = {}): string {
  const L = DIGEST[lang] || DIGEST.en;
  const num = (n: number | string) => (L.digits ? String(n).replace(/[0-9]/g, (x) => BN_DIGITS[Number(x)]) : String(n));
  const ns = o.userNs || 'User';
  const max = o.maxList ?? 50;
  const lines = [
    `* ${L.edits}: ${num(d.edits)}`,
    `* ${L.created}: ${num(d.created.length)}`,
    `* ${L.bytes}: ${num(d.added)}`,
    `* ${L.active}: ${num(d.active.length)}`,
    '',
    `'''${L.newList}'''`,
    ...(d.created.length ? d.created.slice(0, max).map((c) => `# [[${c.title}]] — [[${ns}:${c.user}|${c.user}]]`) : [`: ${L.none}`]),
    '',
    `'''${L.top}'''`,
    ...(d.top.length ? d.top.map((r) => `# [[${ns}:${r.user}|${r.user}]] — ${num(r.edits)} ${L.edits.toLowerCase()}, ${num(r.added)} B`) : [`: ${L.none}`]),
  ];
  return lines.join('\n');
}

export interface CampaignPostInput { title: string; text: string; summary: string; mode: 'create' | 'section'; heading?: string }

export async function campaignPost(site: SiteInfo, token: Token, p: CampaignPostInput): Promise<{ title: string; revid: number | null; nochange: boolean; exists: boolean }> {
  const csrf = await csrfToken(site.api, token);
  const params: Record<string, string | number | boolean | undefined> = { action: 'edit', title: p.title, summary: p.summary, assert: 'user', token: csrf };
  if (p.mode === 'create') {
    params.text = p.text;
    params.createonly = true;
  } else {
    params.section = 'new';
    params.sectiontitle = (p.heading || '').replace(/[\r\n]+/g, ' ').trim() || undefined;
    params.text = p.text;
  }
  let d;
  try {
    d = await authedCall(site.api, params, token, true);
  } catch (e) {
    if (e instanceof WikiError && e.code === 'articleexists') return { title: p.title, revid: null, nochange: true, exists: true };
    throw e;
  }
  const e = d.edit || {};
  if (e.result !== 'Success') throw new WikiError(e.captcha ? 'captcha' : 'editfailed', e.info || 'Edit failed');
  pageChanged(site.api, e.title || p.title);
  return { title: e.title || p.title, revid: e.newrevid ?? null, nochange: e.nochange !== undefined, exists: false };
}
