import { config } from './config';
import { call, WikiError } from './http';
import { informationText } from './mediakit';
import type { SiteInfo } from './sites';

export interface FlickrLicense { id: string; name: string; free: boolean; template: string; note?: string }

export const FLICKR_LICENSES: Record<string, FlickrLicense> = {
  '0': { id: '0', name: 'All rights reserved', free: false, template: '' },
  '1': { id: '1', name: 'CC BY-NC-SA 2.0', free: false, template: '' },
  '2': { id: '2', name: 'CC BY-NC 2.0', free: false, template: '' },
  '3': { id: '3', name: 'CC BY-NC-ND 2.0', free: false, template: '' },
  '4': { id: '4', name: 'CC BY 2.0', free: true, template: 'Cc-by-2.0' },
  '5': { id: '5', name: 'CC BY-SA 2.0', free: true, template: 'Cc-by-sa-2.0' },
  '6': { id: '6', name: 'CC BY-ND 2.0', free: false, template: '' },
  '7': { id: '7', name: 'No known copyright restrictions', free: true, template: 'Flickr-no known copyright restrictions' },
  '8': { id: '8', name: 'United States Government Work', free: true, template: 'PD-USGov' },
  '9': { id: '9', name: 'CC0 1.0', free: true, template: 'Cc-zero' },
  '10': { id: '10', name: 'Public Domain Mark 1.0', free: true, template: 'Flickr-public domain mark', note: 'pdm' },
  '11': { id: '11', name: 'CC BY 4.0', free: true, template: 'Cc-by-4.0' },
  '12': { id: '12', name: 'CC BY-SA 4.0', free: true, template: 'Cc-by-sa-4.0' },
  '13': { id: '13', name: 'CC BY-ND 4.0', free: false, template: '' },
  '14': { id: '14', name: 'CC BY-NC 4.0', free: false, template: '' },
  '15': { id: '15', name: 'CC BY-NC-SA 4.0', free: false, template: '' },
  '16': { id: '16', name: 'CC BY-NC-ND 4.0', free: false, template: '' },
};

export const FREE_FLICKR_IDS = Object.values(FLICKR_LICENSES).filter((l) => l.free).map((l) => l.id);

export function flickrLicense(id: unknown): FlickrLicense {
  const k = String(id ?? '');
  return FLICKR_LICENSES[k] || { id: k, name: `Unknown license (${k})`, free: false, template: '' };
}

export type FlickrInput = { kind: 'photo'; id: string } | { kind: 'album'; id: string; user: string } | { kind: 'user'; user: string } | { kind: 'search'; text: string };

const B58 = '123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';

export function base58Id(s: string): string {
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) throw new WikiError('badurl', 'Bad flic.kr short link.');
    n = n * 58n + BigInt(i);
  }
  return n.toString();
}

export function parseFlickrInput(raw: string): FlickrInput {
  const s = raw.trim();
  if (!s) throw new WikiError('badurl', 'Paste a Flickr link or search words.');
  if (/^\d{5,}$/.test(s)) return { kind: 'photo', id: s };
  const looksUrl = /^(https?:\/\/)?([a-z0-9-]+\.)*(flickr\.com|flic\.kr)(\/|$)/i.test(s);
  if (!looksUrl) return { kind: 'search', text: s.slice(0, 200) };
  let u: URL;
  try {
    u = new URL(/^https?:/i.test(s) ? s : `https://${s}`);
  } catch {
    throw new WikiError('badurl', 'Paste a Flickr link or search words.');
  }
  if (u.hostname === 'flic.kr') {
    const m = u.pathname.match(/^\/p\/([A-Za-z0-9]+)/);
    if (m) return { kind: 'photo', id: base58Id(m[1]) };
    throw new WikiError('badurl', 'Only flic.kr/p/… short links work; paste the full link instead.');
  }
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts[0] === 'photos' && parts[1]) {
    if ((parts[2] === 'albums' || parts[2] === 'sets') && /^\d+$/.test(parts[3] || '')) return { kind: 'album', id: parts[3], user: parts[1] };
    if (/^\d+$/.test(parts[2] || '')) return { kind: 'photo', id: parts[2] };
    if (!parts[2] || parts[2] === 'page1') return { kind: 'user', user: parts[1] };
  }
  if (parts[0] === 'people' && parts[1]) return { kind: 'user', user: parts[1] };
  throw new WikiError('badurl', 'Paste a link to a Flickr photo, album or photostream.');
}

export interface FlickrPhoto {
  id: string; title: string; description: string; taken: string; ownerId: string; ownerName: string; ownerPath: string;
  license: FlickrLicense; pageUrl: string; thumb: string; source: string; width: number | null; height: number | null; ext: string;
  lat: number | null; lon: number | null; tags: string[];
}

export interface FlickrList { kind: FlickrInput['kind']; title: string; photos: FlickrPhoto[]; page: number; pages: number }

const FLICKR_API = 'https://api.flickr.com/services/rest/';
const EXTRAS = 'license,date_taken,owner_name,description,path_alias,geo,tags,original_format,url_q,url_z,url_c,url_l,url_h,url_k,url_3k,url_4k,url_5k,url_6k,url_o';
const PER_PAGE = 100;

export async function flickrCall(key: string, method: string, params: Record<string, string>): Promise<any> {
  if (!key) throw new WikiError('noflickr', 'Flickr is not set up on this site.');
  const q = new URLSearchParams({ method, api_key: key, format: 'json', nojsoncallback: '1', ...params });
  let res: Response;
  try {
    res = await fetch(`${FLICKR_API}?${q}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new WikiError('http', `Flickr: ${(e as Error).message}`);
  }
  const d = (await res.json().catch(() => null)) as any;
  if (!d) throw new WikiError('http', `Flickr: HTTP ${res.status}`);
  if (d.stat !== 'ok') throw new WikiError(d.code === 1 ? 'notfound' : 'flickr', `Flickr: ${d.message || 'error'}`);
  return d;
}

const extFrom = (url: string) => (url.match(/\.([a-z0-9]{3,4})(?:\?|$)/i)?.[1] || 'jpg').toLowerCase();
const num = (v: unknown) => (Number(v) ? Number(v) : null);

function best(p: any): { url: string; w: number | null; h: number | null; key: string } {
  for (const k of ['o', '6k', '5k', '4k', '3k', 'k', 'h', 'l', 'c', 'z']) if (p[`url_${k}`]) return { url: p[`url_${k}`], w: num(p[`width_${k}`]), h: num(p[`height_${k}`]), key: k };
  return { url: '', w: null, h: null, key: '' };
}

export function photoFromList(p: any, owner?: { id: string; name: string }): FlickrPhoto {
  const b = best(p);
  const ownerId = String(p.owner || owner?.id || '');
  const ownerPath = String(p.pathalias || p.path_alias || ownerId);
  return {
    id: String(p.id), title: String(p.title || ''), description: String(p.description?._content || ''), taken: String(p.datetaken || '').slice(0, 10),
    ownerId, ownerName: String(p.ownername || owner?.name || ownerId), ownerPath, license: flickrLicense(p.license),
    pageUrl: `https://www.flickr.com/photos/${ownerPath}/${p.id}/`, thumb: String(p.url_q || p.url_z || ''), source: b.url, width: b.w, height: b.h,
    ext: b.key === 'o' && p.originalformat ? String(p.originalformat).toLowerCase() : extFrom(b.url),
    lat: num(p.latitude), lon: num(p.longitude), tags: String(p.tags || '').split(' ').filter(Boolean),
  };
}

export async function flickrPhoto(key: string, id: string): Promise<FlickrPhoto> {
  const [info, sizes] = await Promise.all([flickrCall(key, 'flickr.photos.getInfo', { photo_id: id }), flickrCall(key, 'flickr.photos.getSizes', { photo_id: id })]);
  const p = info.photo || {};
  const list: any[] = sizes.sizes?.size || [];
  const orig = list.find((s) => s.label === 'Original');
  const largest = orig || [...list].sort((a, b) => Number(b.width) * Number(b.height) - Number(a.width) * Number(a.height))[0];
  const ownerPath = String(p.owner?.path_alias || p.owner?.nsid || '');
  return {
    id: String(p.id || id), title: String(p.title?._content || ''), description: String(p.description?._content || ''), taken: String(p.dates?.taken || '').slice(0, 10),
    ownerId: String(p.owner?.nsid || ''), ownerName: String(p.owner?.realname || p.owner?.username || p.owner?.nsid || ''), ownerPath,
    license: flickrLicense(p.license),
    pageUrl: p.urls?.url?.find((u: any) => u.type === 'photopage')?._content || `https://www.flickr.com/photos/${ownerPath}/${p.id || id}/`,
    thumb: String(list.find((s) => s.label === 'Large Square' || s.label === 'Square')?.source || ''),
    source: String(largest?.source || ''), width: num(largest?.width), height: num(largest?.height),
    ext: orig && p.originalformat ? String(p.originalformat).toLowerCase() : extFrom(String(largest?.source || '')),
    lat: num(p.location?.latitude), lon: num(p.location?.longitude), tags: (p.tags?.tag || []).map((t: any) => String(t.raw || '')).filter(Boolean),
  };
}

async function userId(key: string, user: string): Promise<string> {
  if (/^\d+@N\d+$/.test(user)) return user;
  const d = await flickrCall(key, 'flickr.urls.lookupUser', { url: `https://www.flickr.com/photos/${user}/` });
  const id = d.user?.id;
  if (!id) throw new WikiError('notfound', 'That Flickr user was not found.');
  return String(id);
}

export async function flickrList(key: string, raw: string, page = 1, freeOnly = false): Promise<FlickrList> {
  const input = parseFlickrInput(raw);
  const pg = String(Math.max(1, Math.min(40, Math.floor(page) || 1)));
  if (input.kind === 'photo') {
    const p = await flickrPhoto(key, input.id);
    return { kind: 'photo', title: p.title, photos: [p], page: 1, pages: 1 };
  }
  if (input.kind === 'album') {
    const uid = await userId(key, input.user).catch(() => '');
    const d = await flickrCall(key, 'flickr.photosets.getPhotos', { photoset_id: input.id, ...(uid ? { user_id: uid } : {}), extras: EXTRAS, per_page: String(PER_PAGE), page: pg });
    const set = d.photoset || {};
    const photos = (set.photo || []).map((p: any) => photoFromList(p, { id: String(set.owner || uid), name: String(set.ownername || '') }));
    return { kind: 'album', title: String(set.title || ''), photos, page: Number(set.page) || 1, pages: Number(set.pages) || 1 };
  }
  const params: Record<string, string> = { extras: EXTRAS, per_page: String(PER_PAGE), page: pg, content_types: '0', media: 'photos' };
  if (freeOnly || input.kind === 'search') params.license = FREE_FLICKR_IDS.join(',');
  if (input.kind === 'user') params.user_id = await userId(key, input.user);
  else { params.text = input.text; params.sort = 'relevance'; }
  const d = await flickrCall(key, 'flickr.photos.search', params);
  const photos = (d.photos?.photo || []).map((p: any) => photoFromList(p));
  return { kind: input.kind, title: input.kind === 'user' ? input.user : input.text, photos, page: Number(d.photos?.page) || 1, pages: Number(d.photos?.pages) || 1 };
}

export function flickrFileName(p: Pick<FlickrPhoto, 'id' | 'title' | 'ownerName' | 'ext'>): string {
  const clean = (s: string) => s.replace(/[#<>[\]|{}/:\\\u0000-\u001f\u007f]+/g, '-').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  let base = clean(p.title);
  if (!base || /^(img|dsc|dscn|dscf|p|pic|photo)[-_ ]?\d+$/i.test(base)) base = clean(`Flickr photo by ${p.ownerName || 'unknown'}`);
  if (base.length > 180) base = base.slice(0, 180).trim();
  return `${base} (${p.id}).${p.ext || 'jpg'}`;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, txt: string) => `[${href} ${txt.replace(/<[^>]+>/g, '')}]`)
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const plain = (s: string) => s.replace(/[[\]{}|]/g, ' ').replace(/\s+/g, ' ').trim();

export interface FlickrTextOptions { description: string; lang: string; categories: string[]; review: boolean }

export function flickrFileText(p: FlickrPhoto, o: FlickrTextOptions): string {
  if (!p.license.free) throw new WikiError('nonfree', `Not a free license: ${p.license.name}.`);
  const desc = o.description.trim() || p.title.trim() || `Photo ${p.id} from Flickr`;
  const extra = [p.lat !== null && p.lon !== null ? `{{Location|${p.lat}|${p.lon}}}` : '', o.review ? '{{FlickrReview}}' : ''].filter(Boolean).join('\n');
  return informationText({
    commons: true,
    template: 'Information',
    descriptions: [{ lang: /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(o.lang) ? o.lang : 'en', text: desc }],
    date: p.taken ? `{{Taken on|${p.taken}}}` : '',
    source: `[${p.pageUrl} ${plain(p.title) || p.id}]`,
    author: `[https://www.flickr.com/people/${p.ownerId} ${plain(p.ownerName || p.ownerId)}]`,
    licenses: [`{{${p.license.template}}}`],
    categories: o.categories,
    categoryPrefix: 'Category',
    extra,
  });
}

export async function downloadFlickr(url: string, maxBytes = 1024 * 1024 * 1024): Promise<Uint8Array> {
  let u: URL;
  try { u = new URL(url); } catch { throw new WikiError('badurl', 'Bad Flickr file address.'); }
  if (u.protocol !== 'https:' || !/^(live|farm\d+|c\d+)\.staticflickr\.com$/.test(u.hostname)) throw new WikiError('badurl', 'Files can only be copied from Flickr servers.');
  const res = await fetch(url, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new WikiError('http', `Flickr: HTTP ${res.status}`);
  if (Number(res.headers.get('content-length')) > maxBytes) throw new WikiError('toolarge', 'The file is too large to copy.');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new WikiError('toolarge', 'The file is too large to copy.');
  return buf;
}

export async function flickrOnCommons(commons: SiteInfo, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const list = [...new Set(ids.filter((x) => /^\d{5,}$/.test(x)))].slice(0, 100);
  let i = 0;
  const worker = async () => {
    for (let id = list[i++]; id; id = list[i++]) {
      const d = await call(commons.api, { action: 'query', list: 'search', srsearch: `insource:"${id}" insource:"flickr"`, srnamespace: 6, srlimit: 3, srinfo: '', srprop: '' }).catch(() => null);
      const found = (d?.query?.search || []).map((s: any) => String(s.title).replace(/^[^:]+:/, ''));
      if (found.length) out.set(id, found);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}

export interface NearbyItem { id: string; label: string; description: string; lat: number; lon: number; image: string | null; distance: number }

export const WDQS = 'https://query.wikidata.org/sparql';

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function nearbyQuery(lat: number, lon: number, km: number, lang: string, limit: number): string {
  const l = /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(lang) ? lang : 'en';
  return `SELECT ?item ?itemLabel ?itemDescription ?coord ?image WHERE {
  SERVICE wikibase:around { ?item wdt:P625 ?coord . bd:serviceParam wikibase:center "Point(${lon.toFixed(6)} ${lat.toFixed(6)})"^^geo:wktLiteral ; wikibase:radius "${km.toFixed(3)}" . }
  OPTIONAL { ?item wdt:P18 ?image }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "${l},en,mul". }
} LIMIT ${limit}`;
}

export async function nearbyItems(lat: number, lon: number, km: number, lang: string, limit = 1500): Promise<NearbyItem[]> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new WikiError('badinput', 'Bad coordinates.');
  const radius = Math.min(Math.max(km, 0.1), 10);
  let res: Response;
  try {
    res = await fetch(WDQS, {
      method: 'POST',
      headers: { 'User-Agent': config.userAgent, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json' },
      body: new URLSearchParams({ query: nearbyQuery(lat, lon, radius, lang, limit) }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    throw new WikiError('http', `Wikidata Query Service: ${(e as Error).message}`);
  }
  if (!res.ok) throw new WikiError('http', `Wikidata Query Service: HTTP ${res.status}`);
  const d = (await res.json().catch(() => null)) as any;
  const seen = new Map<string, NearbyItem>();
  for (const b of d?.results?.bindings || []) {
    const id = String(b.item?.value || '').replace(/^.*\//, '');
    if (!/^Q\d+$/.test(id)) continue;
    const m = /Point\(([-\d.eE]+) ([-\d.eE]+)\)/.exec(String(b.coord?.value || ''));
    if (!m) continue;
    const image = b.image ? decodeURIComponent(String(b.image.value).replace(/^.*\/Special:FilePath\//, '')).replace(/_/g, ' ') : null;
    const prev = seen.get(id);
    if (prev) { if (!prev.image && image) prev.image = image; continue; }
    const ilat = Number(m[2]);
    const ilon = Number(m[1]);
    seen.set(id, { id, label: String(b.itemLabel?.value || id), description: String(b.itemDescription?.value || ''), lat: ilat, lon: ilon, image, distance: distanceKm(lat, lon, ilat, ilon) });
  }
  return [...seen.values()].sort((a, b) => a.distance - b.distance);
}
