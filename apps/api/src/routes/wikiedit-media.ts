import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { searchFiles, siteExtensions, uploadFile, uploadRights, WikiError, type SiteInfo } from '@wi/core';
import { logEdit } from '../edits';
import { HttpError, bad, body, site, tokenOf } from '../http';

const MAX_BYTES = 25 * 1024 * 1024;
const BODY_LIMIT = Math.ceil(MAX_BYTES * 1.37) + 256 * 1024;
const EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'svg', 'webp', 'tif', 'tiff', 'xcf', 'pdf', 'djvu', 'ogg', 'oga', 'ogv', 'opus', 'webm', 'mp3', 'wav', 'flac', 'mid', 'stl'];
const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff',
  pdf: 'application/pdf', djvu: 'image/vnd.djvu', ogg: 'application/ogg', oga: 'audio/ogg', ogv: 'video/ogg', opus: 'audio/ogg', webm: 'video/webm', mp3: 'audio/mpeg',
  wav: 'audio/wav', flac: 'audio/flac', mid: 'audio/midi', stl: 'application/sla', xcf: 'image/x-xcf',
};
const NO_GRANT = `The ${SITE_NAME} consumer is not allowed to upload files for you. Log out and log in again, and allow uploads when Wikimedia asks, or upload on the wiki itself.`;

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const commons = (s: SiteInfo) => s.dbname === 'commonswiki';

export function cleanFilename(v: unknown): string {
  let name = str(v, 400).replace(/_/g, ' ').replace(/^(file|image|চিত্র)\s*:/i, '').replace(/\s+/g, ' ').trim();
  if (!name) throw bad('Give a file name.', 'badfilename');
  if (/[#<>[\]|{}/:\\\u0000-\u001f\u007f]/.test(name)) throw bad('The file name has characters that are not allowed: # < > [ ] | { } / : \\', 'badfilename');
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (!EXTENSIONS.includes(ext)) throw bad("Files of this type can't be uploaded here.", 'badfiletype');
  if (Buffer.byteLength(name) > 240) throw bad('The file name is too long.', 'badfilename');
  name = name.charAt(0).toUpperCase() + name.slice(1);
  return name;
}

function template(v: unknown, fallback = ''): string {
  const s = str(v, 120).replace(/^\{\{\s*|\s*\}\}$/g, '');
  if (!s) return fallback;
  if (/[{}[\]<>]/.test(s)) throw bad('Give the license as a template name, like cc-by-sa-4.0.', 'badlicense');
  return s;
}

function field(v: string): string {
  let depth = 0;
  let out = '';
  for (let i = 0; i < v.length; i++) {
    const two = v.slice(i, i + 2);
    if (two === '[[' || two === '{{') { depth++; out += two; i++; continue; }
    if ((two === ']]' || two === '}}') && depth > 0) { depth--; out += two; i++; continue; }
    out += v[i] === '|' && depth === 0 ? '{{!}}' : v[i];
  }
  return out;
}
const SELF = new Set(['cc-by-sa-4.0', 'cc-by-4.0', 'cc-zero', 'cc-by-sa-3.0', 'cc-by-3.0', 'gfdl']);

export interface PageTextInput { commons: boolean; lang: string; description: string; date: string; source: string; author: string; license: string }

export function filePageText(p: PageTextInput): string {
  if (p.commons) {
    const own = /^\{\{\s*own\s*\}\}$/i.test(p.source);
    const lic = own && SELF.has(p.license.toLowerCase()) ? `{{self|${p.license}}}` : `{{${p.license}}}`;
    const desc = p.description ? `{{${p.lang}|1=${field(p.description)}}}` : '';
    return [
      '== {{int:filedesc}} ==',
      '{{Information',
      ` |description = ${desc}`,
      ` |date = ${field(p.date)}`,
      ` |source = ${field(p.source)}`,
      ` |author = ${field(p.author)}`,
      '}}',
      '',
      '== {{int:license-header}} ==',
      lic,
    ].join('\n');
  }
  const lines = ['== {{int:filedesc}} ==', p.description];
  const meta = [p.date && `* {{int:filehist-datetime}}: ${p.date}`, p.source && `* {{int:wm-license-information-source}}: ${p.source}`, p.author && `* {{int:wm-license-information-author}}: ${p.author}`].filter(Boolean);
  if (meta.length) lines.push('', ...(meta as string[]));
  if (p.license) lines.push('', '== {{int:license-header}} ==', `{{${p.license}}}`);
  return lines.join('\n').replace(/^\n+/, '');
}

function decode(v: unknown): Buffer {
  if (typeof v !== 'string' || !v) throw bad('Send the file.', 'nofile');
  const b64 = v.replace(/^data:[^,]*,/, '');
  if (b64.length > BODY_LIMIT) throw new HttpError(413, 'The file is larger than 25 MB.', 'toolarge');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw bad('The file is empty.', 'emptyfile');
  if (buf.length > MAX_BYTES) throw new HttpError(413, 'The file is larger than 25 MB.', 'toolarge');
  return buf;
}

function grantError(e: unknown): never {
  if (e instanceof WikiError) {
    const c = e.code;
    if (c === 'permissiondenied' || c === 'badaccess-groups' || c.startsWith('mwoauth') || c === 'missingparam-grants') throw new HttpError(403, NO_GRANT, 'nograntupload');
    if (c === 'uploaddisabled') throw new HttpError(403, 'Uploads are turned off on this wiki.', c);
    if (c === 'fileexists-no-change') throw new HttpError(409, 'This exact file is already on the wiki under this name.', c);
  }
  throw e;
}

const WARNINGS: Record<string, string> = {
  exists: 'A file with this name already exists.',
  'exists-normalized': 'A file with a very similar name already exists.',
  'page-exists': 'A page with this name already exists.',
  duplicate: 'The same file is already on the wiki under another name.',
  'duplicate-archive': 'The same file was uploaded before and deleted.',
  'was-deleted': 'A file with this name was deleted before.',
  badfilename: 'The file name was changed to a valid one.',
  'filetype-unwanted-type': 'This file type is not preferred on this wiki.',
  'large-file': 'The file is larger than the wiki recommends.',
  nochange: 'This exact file is already the current version.',
};

export default async function wikieditMediaRoutes(app: FastifyInstance) {
  app.get('/api/wikiedit/files', async (req) => {
    const q = req.query as Record<string, unknown>;
    const s = await site(q.wiki);
    const limit = Math.max(1, Math.min(50, Number(q.limit) || 24));
    return { wiki: s.dbname, files: await searchFiles(s, str(q.q, 255), limit) };
  });

  app.get('/api/wikiedit/extensions', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const s = await site(q.wiki);
    const set = await siteExtensions(s);
    const has = (...n: string[]) => n.some((x) => set.has(x));
    reply.header('Cache-Control', 'private, max-age=3600');
    return {
      chart: has('chart'),
      timeline: has('easytimeline', 'timeline'),
      math: has('math'),
      syntaxhighlight: has('syntaxhighlight', 'syntaxhighlight_geshi'),
      graph: has('graph'),
      fileNs: s.namespaces.get(6)?.name || 'File',
    };
  });

  app.get('/api/wikiedit/upload/check', { config: { login: true } }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const s = await site(q.wiki);
    let r: Awaited<ReturnType<typeof uploadRights>>;
    try {
      r = await uploadRights(s.api, await tokenOf(req));
    } catch (e) {
      if (e instanceof WikiError && (e.code.startsWith('mwoauth') || e.code === 'permissiondenied')) return { canUpload: false, reason: NO_GRANT, code: 'nograntupload' };
      throw e;
    }
    const reason = r.canUpload ? '' : r.reason === 'blocked' ? 'You are blocked from uploading on this wiki.'
      : r.reason === 'anon' ? 'Log in first.'
        : commons(s) ? `You or the ${SITE_NAME} consumer don't have the upload right on this wiki. New accounts can usually upload after a few days and edits.` : `You or the ${SITE_NAME} consumer don't have the upload right on this wiki. Try Wikimedia Commons instead.`;
    return { canUpload: r.canUpload, reason, code: r.reason, username: r.username };
  });

  app.post('/api/wikiedit/upload', { config: { login: true }, bodyLimit: BODY_LIMIT }, async (req: FastifyRequest) => {
    const b = body(req);
    const s = await site(b.wiki);
    const filename = cleanFilename(b.filename);
    const data = decode(b.data);
    const ext = filename.slice(filename.lastIndexOf('.') + 1).toLowerCase();
    const license = template(b.license);
    if (commons(s) && !license) throw bad('Choose a license.', 'nolicense');
    const description = str(b.description, 4000);
    if (commons(s) && !description) throw bad('Write a short description of the file.', 'nodescription');
    const username = req.session.username || '';
    const lang = /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(str(b.lang, 20)) ? str(b.lang, 20) : 'en';
    const text = filePageText({
      commons: commons(s),
      lang,
      description,
      date: str(b.date, 100) || new Date().toISOString().slice(0, 10),
      source: str(b.source, 1000) || (commons(s) ? '{{own}}' : ''),
      author: str(b.author, 500) || (username ? `[[User:${username}|${username}]]` : ''),
      license,
    });
    const comment = str(b.comment, 500) || `Uploaded with ${SITE_NAME}`;
    let r: Awaited<ReturnType<typeof uploadFile>>;
    try {
      r = await uploadFile(s.api, await tokenOf(req), { filename, data, mime: MIME[ext] || 'application/octet-stream', text, comment, ignorewarnings: b.ignoreWarnings === true });
    } catch (e) {
      grantError(e);
    }
    if (r.result === 'Warning') {
      const warnings = Object.entries(r.warnings).map(([code, detail]) => ({ code, message: WARNINGS[code] || code, detail: Array.isArray(detail) ? detail.map(String).slice(0, 10) : typeof detail === 'string' ? [detail] : [] }));
      return { result: 'warning', filename: r.filename, warnings };
    }
    await logEdit(req, { tool: 'wikiedit', wiki: s.dbname, title: `File:${r.filename}`, revid: null, summary: comment, changes: 1 });
    return { result: 'success', filename: r.filename, title: `File:${r.filename}`, url: r.url, descriptionUrl: r.descriptionUrl, onCommons: commons(s) };
  });

}
