import { createHash } from 'crypto';
import { SUMMARY_TAIL } from '@wi/shared';
import type { FastifyInstance } from 'fastify';
import {
  cleanMediaName, downloadFlickr, findBySha1, flickrFileName, flickrFileText, flickrList, flickrOnCommons, flickrPhoto, htmlToText, MEDIA_COMMONS, nameStatus,
  nearbyItems, siteInfo, uploadBytes, WikiError, type FlickrPhoto,
} from '@wi/core';
import { logEdit } from '../edits';
import { HttpError, bad, body, tokenOf } from '../http';

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const flickrKey = () => process.env.WI_FLICKR_KEY?.trim() || '';
const NO_GRANT = 'This login cannot upload files; the site admin needs to add the upload grant to the OAuth consumer.';

const SUMMARY: Record<string, string> = { en: 'Transferred from Flickr', bn: 'ফ্লিকার থেকে স্থানান্তরিত' };

function list(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/_/g, ' ').trim()).filter((x) => x && x.length <= 255))].slice(0, max);
}

function photoId(v: unknown): string {
  const id = str(v, 30);
  if (!/^\d{3,25}$/.test(id)) throw bad('Bad Flickr photo id.');
  return id;
}

function rethrow(e: unknown): never {
  if (e instanceof WikiError) {
    if (e.code === 'noflickr') throw new HttpError(503, e.message, e.code);
    if (e.code === 'badurl' || e.code === 'nonfree' || e.code === 'badfilename' || e.code === 'notfound' || e.code === 'badinput') throw bad(e.message, e.code);
    if (e.code === 'permissiondenied' || e.code.startsWith('mwoauth') || e.code === 'badaccess-groups') throw new HttpError(403, NO_GRANT, 'nogrant');
  }
  throw e;
}

function textOptions(b: Record<string, unknown>, p: FlickrPhoto) {
  return {
    description: str(b.description, 4000) || htmlToText(p.description) || p.title,
    lang: str(b.lang, 20) || 'en',
    categories: list(b.categories, 50),
    review: b.review === true,
  };
}

export default async function mediaxRoutes(app: FastifyInstance) {
  app.get('/api/mediax/config', async (_req, reply) => {
    const clientId = process.env.WI_GOOGLE_CLIENT_ID?.trim() || '';
    const apiKey = process.env.WI_GOOGLE_API_KEY?.trim() || '';
    reply.header('Cache-Control', 'private, max-age=600');
    return { flickr: !!flickrKey(), google: clientId ? { clientId, apiKey, appId: clientId.split('-')[0] } : null };
  });

  app.post('/api/mediax/flickr/list', async (req) => {
    const b = body(req);
    try {
      const r = await flickrList(flickrKey(), str(b.input, 500), Number(b.page) || 1, b.freeOnly === true);
      return { ...r, photos: r.photos.map((p) => ({ ...p, text: htmlToText(p.description), filename: flickrFileName(p) })) };
    } catch (e) { rethrow(e); }
  });

  app.post('/api/mediax/flickr/check', async (req) => {
    const b = body(req);
    const commons = await siteInfo(MEDIA_COMMONS);
    const names = list(b.names, 100).map((n) => { try { return cleanMediaName(commons, n); } catch { return ''; } });
    const ids = list(b.ids, 100);
    const [status, found] = await Promise.all([nameStatus(commons, names.filter(Boolean)), flickrOnCommons(commons, ids)]);
    const byName = new Map(status.map((s) => [s.name, s.exists]));
    return {
      names: list(b.names, 100).map((n, i) => ({ name: n, clean: names[i], valid: !!names[i], exists: names[i] ? !!byName.get(names[i]) : false })),
      onCommons: Object.fromEntries(found),
    };
  });

  app.post('/api/mediax/flickr/text', async (req) => {
    const b = body(req);
    try {
      const p = await flickrPhoto(flickrKey(), photoId(b.id));
      return { text: flickrFileText(p, textOptions(b, p)), license: p.license };
    } catch (e) { rethrow(e); }
  });

  app.post('/api/mediax/flickr/upload', { config: { login: true } }, async (req) => {
    const b = body(req);
    const token = await tokenOf(req);
    const commons = await siteInfo(MEDIA_COMMONS);
    try {
      const p = await flickrPhoto(flickrKey(), photoId(b.id));
      if (!p.license.free) throw bad(`Not a free license: ${p.license.name}.`, 'nonfree');
      if (!p.source) throw bad('Flickr offers no downloadable size for this photo.', 'nosource');
      const filename = cleanMediaName(commons, str(b.filename, 400) || flickrFileName(p));
      const text = flickrFileText(p, textOptions(b, p));
      const data = await downloadFlickr(p.source);
      const sha1 = createHash('sha1').update(data).digest('hex');
      if (b.ignoreWarnings !== true) {
        const dupes = (await findBySha1(commons, [sha1])).get(sha1) || [];
        if (dupes.length) return { result: 'duplicate', filename, files: dupes };
      }
      const comment = `${SUMMARY[commons.lang] || SUMMARY.en}: ${p.pageUrl}${SUMMARY_TAIL}`;
      const mime = p.ext === 'png' ? 'image/png' : p.ext === 'gif' ? 'image/gif' : 'image/jpeg';
      const r = await uploadBytes(commons.api, token, { filename, data, mime, text, comment, ignorewarnings: b.ignoreWarnings === true });
      if (r.result === 'Warning') return { result: 'warning', filename: r.filename, warnings: r.warnings };
      await logEdit(req, { tool: 'flickr', wiki: commons.dbname, title: `File:${r.filename}`, revid: null, summary: comment, changes: 1 });
      return { result: 'success', filename: r.filename, descriptionUrl: r.descriptionUrl };
    } catch (e) { rethrow(e); }
  });

  app.get('/api/mediax/nearby', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const lat = Number(q.lat);
    const lon = Number(q.lon);
    const km = Number(q.km) || 1;
    try {
      const items = await nearbyItems(lat, lon, km, str(q.lang, 20) || 'en');
      reply.header('Cache-Control', 'public, max-age=600');
      return { items };
    } catch (e) { rethrow(e); }
  });
}
