import { fullTitle, splitTitle, type Namespace, type SiteInfo } from '../sites';

export type Handler = (params: URLSearchParams, init?: RequestInit) => unknown;
export interface Call { url: string; method: string; params: URLSearchParams; body?: string }

export function stubFetch(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    const method = init?.method || 'GET';
    const formBody = init?.body instanceof URLSearchParams ? init.body : null;
    const params = method === 'POST' && formBody ? new URLSearchParams(formBody) : new URLSearchParams(u.search);
    const base = u.origin + u.pathname;
    calls.push({ url: base, method, params, body: typeof init?.body === 'string' ? init.body : formBody?.toString() });
    const h = routes[base] || routes['*'];
    if (!h) throw new Error(`No route for ${base}`);
    const out = await h(params, init);
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

type NsSpec = [number, string, string, string[]?];

export function makeSite(o: { dbname: string; lang: string; host: string; ns: NsSpec[]; interwiki?: { prefix: string; url: string }[] }): SiteInfo {
  const namespaces = new Map<number, Namespace>([[0, { id: 0, name: '', canonical: '', firstLetter: true }]]);
  const lookup = new Map<string, number>();
  for (const [id, name, canonical, aliases = []] of o.ns) {
    namespaces.set(id, { id, name, canonical, firstLetter: true });
    for (const n of [name, canonical, ...aliases]) lookup.set(n.replace(/_/g, ' ').toLowerCase(), id);
  }
  return { dbname: o.dbname, api: `https://${o.host}/w/api.php`, lang: o.lang, server: `//${o.host}`, articlePath: '/wiki/$1', namespaces, lookup, interwiki: o.interwiki || [] };
}

export const en = makeSite({
  dbname: 'enwiki',
  lang: 'en',
  host: 'en.wikipedia.org',
  ns: [[6, 'File', 'File', ['Image']], [10, 'Template', 'Template'], [14, 'Category', 'Category'], [828, 'Module', 'Module']],
});

export const bn = makeSite({
  dbname: 'bnwiki',
  lang: 'bn',
  host: 'bn.wikipedia.org',
  ns: [[6, 'ফাইল', 'File', ['চিত্র', 'Image']], [10, 'টেমপ্লেট', 'Template'], [14, 'বিষয়শ্রেণী', 'Category'], [828, 'মডিউল', 'Module']],
  interwiki: [
    { prefix: 'en', url: 'https://en.wikipedia.org/wiki/$1', language: true },
    { prefix: 'wikipedia', url: 'https://en.wikipedia.org/wiki/$1' },
    { prefix: 'w', url: 'https://en.wikipedia.org/wiki/$1' },
    { prefix: 'de', url: 'https://de.wikipedia.org/wiki/$1' },
    { prefix: 'commons', url: 'https://commons.wikimedia.org/wiki/$1' },
  ],
});

export interface FakePage { qid?: string; redirect?: string }

export function wikiHandler(site: SiteInfo, pages: Record<string, FakePage>): Handler {
  const norm = (t: string) => {
    const { ns, rest } = splitTitle(site, t.replace(/_/g, ' ').trim());
    return fullTitle(site, ns, rest.charAt(0).toUpperCase() + rest.slice(1));
  };
  return (p) => {
    if (p.get('action') !== 'query' || !p.get('titles')) throw new Error(`Unexpected request ${p}`);
    const follow = !!p.get('redirects');
    const props = p.get('prop') || '';
    const normalized: { from: string; to: string }[] = [];
    const redirects: { from: string; to: string }[] = [];
    const finals: string[] = [];
    for (const t of p.get('titles')!.split('|')) {
      const n = norm(t);
      if (n !== t) normalized.push({ from: t, to: n });
      let f = n;
      if (follow) {
        while (pages[f]?.redirect) {
          if (!redirects.some((r) => r.from === f)) redirects.push({ from: f, to: pages[f].redirect! });
          f = pages[f].redirect!;
        }
      }
      if (!finals.includes(f)) finals.push(f);
    }
    const out = finals.map((title) => {
      const pg = pages[title];
      if (!pg) return { ns: splitTitle(site, title).ns, title, missing: true };
      return {
        pageid: 1,
        ns: splitTitle(site, title).ns,
        title,
        ...(pg.redirect && { redirect: true }),
        ...(pg.qid && props.includes('pageprops') && { pageprops: { wikibase_item: pg.qid } }),
      };
    });
    return { batchcomplete: true, query: { ...(normalized.length && { normalized }), ...(redirects.length && { redirects }), pages: out } };
  };
}

export function wikidataHandler(sitelinks: Record<string, Record<string, string>>): Handler {
  return (p) => {
    if (p.get('action') !== 'wbgetentities') throw new Error(`Unexpected request ${p}`);
    const filter = p.get('sitefilter');
    const entities: Record<string, unknown> = {};
    for (const id of (p.get('ids') || '').split('|')) {
      const links = sitelinks[id] || {};
      const picked = Object.fromEntries(Object.entries(links).filter(([db]) => !filter || db === filter).map(([db, title]) => [db, { site: db, title }]));
      entities[id] = { id, type: 'item', sitelinks: picked };
    }
    return { entities, success: 1 };
  };
}
