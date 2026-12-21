import { SITE_NAME } from '@wi/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  catSyntax, checkMove, cleanMediaName, commitUpload, commonsTemplatesOn, diff, edit, findBySha1, informationText, isCommons, licenseByKey, licenseFor, listSourceFiles,
  MEDIA_CHUNK, MEDIA_CHUNK_OVER, MEDIA_COMMONS, mediaAccess, moveFile, nameStatus, planNowCommons, searchItems, setStructuredData, siteInfo, sourceFiles, transferText,
  transferVersions, translateTexts, unwrapLang, uploadChunk, uploadExtensions, extOf, wikiLicenses, WikiError, type CommitResult, type SiteInfo,
  addTagText, applyTranslations, deleteFile, deleteReasons, deletionRequestPlan, drTitleAllowed, duplicateFiles, fetchSvgText, fileHistory, findImages,
  mediaRights, nowCommonsReport, p18Proposals, planInsert, protectFile, protectLevels, readPage, revertFile, scanUploads, setImageClaim, svgFile, svgTexts,
  unusedInCategory, validateSvg, verifyCommonsCopy, LANG_CODE, MAX_SVG_BYTES, PROPERTY_FILES, type DrStep,
} from '@wi/core';
import { logEdit } from '../edits';
import { recordBatch } from '../batches';
import { fileTitle, pagePrior } from '@wi/core';
import { HttpError, bad, body, engine, revid, site, text, title, titles, tokenOf } from '../http';

const BODY_LIMIT = 8 * 1024 * 1024;
const MAX_FILE = 4 * 1024 * 1024 * 1024;
const NO_GRANT = `This ${SITE_NAME} login can't upload, move, delete or protect files; the site admin needs to add those grants to the OAuth consumer on Meta.`;
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const LANG = /^[a-z]{2,3}(-[a-z0-9]+)*$/;

const SUMMARY: Record<string, Record<string, string>> = {
  upload: { en: 'Uploading a file', bn: 'ফাইল আপলোড' },
  reupload: { en: 'Uploading a new version', bn: 'ফাইলের নতুন সংস্করণ আপলোড' },
  transfer: { en: 'Transferred from {host}', bn: '{host} থেকে স্থানান্তরিত' },
  nowcommons: { en: 'The file is now on Wikimedia Commons as [[:commons:File:{name}]]', bn: 'ফাইলটি এখন উইকিমিডিয়া কমন্সে আছে: [[:commons:File:{name}]]' },
  move: { en: 'Renaming the file', bn: 'ফাইলের নাম পরিবর্তন' },
  delete: { en: 'Deleting the file', bn: 'ফাইল অপসারণ' },
  dupe: { en: 'Same file as [[:commons:File:{name}]] on Wikimedia Commons', bn: 'উইকিমিডিয়া কমন্সের [[:commons:File:{name}]] ফাইলের অনুরূপ' },
  revert: { en: 'Reverting the file to an older version', bn: 'ফাইলের পুরোনো সংস্করণে ফেরত' },
  protect: { en: 'Protecting the file', bn: 'ফাইল সুরক্ষা' },
  tag: { en: 'Tagging the file with {tag}', bn: 'ফাইলে {tag} যোগ' },
  image: { en: 'Adding an image: [[File:{file}]]', bn: 'চিত্র যোগ: [[File:{file}]]' },
  p18: { en: 'Adding an image from Wikimedia Commons', bn: 'উইকিমিডিয়া কমন্স থেকে চিত্র যোগ' },
};

function summary(kind: keyof typeof SUMMARY, lang: string, note: string, values: Record<string, string> = {}): string {
  let s = SUMMARY[kind][lang] || SUMMARY[kind].en;
  for (const [k, v] of Object.entries(values)) s = s.replace(`{${k}}`, v);
  const n = note.replace(/\s+/g, ' ').trim().slice(0, 300);
  return `${n ? `${s}: ${n}` : s} · ${SITE_NAME}`;
}

function name(target: SiteInfo, v: unknown, what = 'file name'): string {
  const raw = str(v, 400);
  if (!raw) throw bad(`Give a ${what}.`, 'badfilename');
  try {
    return cleanMediaName(target, raw);
  } catch (e) {
    if (e instanceof WikiError) throw bad(e.message, e.code);
    throw e;
  }
}

async function allowedExt(target: SiteInfo, filename: string): Promise<void> {
  const set = await uploadExtensions(target).catch(() => null);
  if (set?.size && !set.has(extOf(filename))) throw bad(`Files of this type can't be uploaded here. Allowed: ${[...set].sort().join(', ')}.`, 'badfiletype');
}

function bytes(v: unknown, max: number): Buffer {
  if (typeof v !== 'string' || !v) throw bad('Send the file.', 'nofile');
  const b64 = v.replace(/^data:[^,]*,/, '');
  if (b64.length > Math.ceil(max * 1.37) + 1024) throw new HttpError(413, 'This part of the file is too large.', 'toolarge');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw bad('The file is empty.', 'emptyfile');
  if (buf.length > max) throw new HttpError(413, 'This part of the file is too large.', 'toolarge');
  return buf;
}

function rethrow(e: unknown): never {
  if (e instanceof WikiError) {
    const c = e.code;
    if (c === 'permissiondenied' || c === 'badaccess-groups' || c.startsWith('mwoauth') || c === 'missingparam-grants') throw new HttpError(403, NO_GRANT, 'nogrant');
    if (c === 'uploaddisabled') throw new HttpError(403, 'Uploads are turned off on this wiki.', c);
    if (c === 'fileexists-no-change') throw new HttpError(409, 'This exact file is already the current version.', c);
    if (c === 'nolocallicense' || c === 'badlicense' || c === 'badfilename') throw bad(e.message, c);
  }
  throw e;
}

function stringMap(v: unknown, maxKeys = 100): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, maxKeys)) {
    if (typeof x === 'string' && k.length <= 255 && x.trim() && x.length <= 255) out[k] = x.trim();
  }
  return out;
}

function list(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/_/g, ' ').trim()).filter((x) => x && x.length <= 255))].slice(0, max);
}

function template(v: unknown): string | null {
  const s = str(v, 120).replace(/^\{\{\s*|\s*\}\}$/g, '');
  if (!s) return null;
  if (/[{}[\]<>|]/.test(s)) throw bad('Give a template name only.', 'badtemplate');
  return s;
}

async function pageText(req: FastifyRequest, target: SiteInfo, b: Record<string, unknown>): Promise<string> {
  const username = req.session.username || '';
  const descs = (Array.isArray(b.descriptions) ? b.descriptions : []).slice(0, 10).map((d) => {
    const o = d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
    const lang = str(o.lang, 20);
    return { lang: LANG.test(lang) ? lang : target.lang, text: str(o.text, 4000) };
  }).filter((d) => d.text);
  if (isCommons(target) && !descs.length) throw bad('Write a short description of the file.', 'nodescription');
  const key = str(b.license, 40);
  if (!licenseByKey(key)) throw bad('Choose a free license.', 'nolicense');
  const own = b.own !== false;
  const local = await commonsTemplatesOn(target).catch(() => new Map<string, string>());
  const lic = licenseFor(target, key, own, local, stringMap(b.licenseMap, 20));
  const info = isCommons(target) ? 'Information' : template(b.infoTemplate) ?? local.get('Information') ?? null;
  const userLink = username ? `[[User:${username}|${username}]]` : '';
  return informationText({
    commons: isCommons(target),
    template: info,
    descriptions: descs,
    date: str(b.date, 100) || new Date().toISOString().slice(0, 10),
    source: str(b.source, 1000) || (own ? (isCommons(target) ? '{{own}}' : '{{int:wm-license-own-work}}') : ''),
    author: str(b.author, 500) || (own ? userLink : ''),
    licenses: [lic],
    categories: list(b.categories, 50),
    categoryPrefix: catSyntax(target).prefix,
  });
}

function done(req: FastifyRequest, target: SiteInfo, r: CommitResult, comment: string) {
  return logEdit(req, { tool: 'media', wiki: target.dbname, title: `File:${r.filename}`, revid: null, summary: comment, changes: 1 });
}

export default async function mediaRoutes(app: FastifyInstance) {
  app.get('/api/media/config', async (_req, reply) => {
    const clientId = process.env.WI_GOOGLE_CLIENT_ID?.trim() || '';
    const apiKey = process.env.WI_GOOGLE_API_KEY?.trim() || '';
    reply.header('Cache-Control', 'private, max-age=600');
    return {
      drive: clientId && apiKey ? { clientId, apiKey, appId: clientId.split('-')[0] } : null,
      chunk: MEDIA_CHUNK,
      chunkOver: MEDIA_CHUNK_OVER,
      maxBytes: MAX_FILE,
    };
  });

  app.get('/api/media/licenses', async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const [w, ext] = await Promise.all([wikiLicenses(target), uploadExtensions(target).catch(() => new Set<string>())]);
    reply.header('Cache-Control', 'private, max-age=3600');
    return { ...w, lang: target.lang, categoryPrefix: catSyntax(target).prefix, fileNs: target.namespaces.get(6)?.name || 'File', extensions: [...ext].sort() };
  });

  app.get('/api/media/access', { config: { login: true } }, async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    try {
      const a = await mediaAccess(target, await tokenOf(req));
      return { ...a, message: a.blocked ? 'You are blocked on this wiki.' : a.missingGrant ? NO_GRANT : '' };
    } catch (e) {
      if (e instanceof WikiError && (e.code.startsWith('mwoauth') || e.code === 'permissiondenied')) {
        return { username: null, blocked: false, can: { upload: false, reupload: false, reuploadOwn: false, movefile: false, move: false }, account: null, missingGrant: true, message: NO_GRANT };
      }
      throw e;
    }
  });

  app.post('/api/media/check', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const files = (Array.isArray(b.files) ? b.files : []).slice(0, 100).map((f) => {
      const o = f && typeof f === 'object' ? (f as Record<string, unknown>) : {};
      const sha1 = str(o.sha1, 40).toLowerCase();
      let n = '';
      let error = '';
      try { n = cleanMediaName(target, str(o.name, 400)); } catch (e) { error = e instanceof Error ? e.message : String(e); }
      return { sha1, name: n, error };
    });
    if (!files.length) throw bad('Give at least one file.');
    const commons = isCommons(target) ? null : await siteInfo(MEDIA_COMMONS).catch(() => null);
    const sha = files.map((f) => f.sha1);
    const [status, here, there, ext] = await Promise.all([
      nameStatus(target, files.filter((f) => f.name).map((f) => f.name)),
      findBySha1(target, sha),
      commons ? findBySha1(commons, sha) : Promise.resolve(new Map<string, string[]>()),
      uploadExtensions(target).catch(() => null),
    ]);
    const byName = new Map(status.map((s, i) => [files.filter((f) => f.name)[i].name, s]));
    return {
      files: files.map((f) => {
        const s = byName.get(f.name);
        return {
          sha1: f.sha1, name: f.name, error: f.error || (f.name && ext?.size && !ext.has(extOf(f.name)) ? 'badfiletype' : ''),
          exists: !!s?.exists, shared: !!s?.shared, url: s?.url || null, dupes: here.get(f.sha1) || [], commonsDupes: there.get(f.sha1) || [],
        };
      }),
    };
  });

  app.get('/api/media/items', async (req) => {
    const q = req.query as Record<string, unknown>;
    return { items: await searchItems(str(q.q, 250), str(q.lang, 20)) };
  });

  app.post('/api/media/text', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    try {
      return { text: await pageText(req, target, b) };
    } catch (e) { rethrow(e); }
  });

  app.post('/api/media/chunk', { config: { login: true }, bodyLimit: BODY_LIMIT }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const filename = name(target, b.filename);
    const filesize = Number(b.filesize);
    const offset = Number(b.offset);
    if (!Number.isInteger(filesize) || filesize < 1 || filesize > MAX_FILE) throw bad('Bad file size.');
    if (!Number.isInteger(offset) || offset < 0 || offset >= filesize) throw bad('Bad offset.');
    const filekey = str(b.filekey, 200) || undefined;
    if (offset > 0 && !filekey) throw bad('Give the file key.');
    if (!offset) await allowedExt(target, filename);
    const chunk = bytes(b.data, MEDIA_CHUNK);
    try {
      return await uploadChunk(target.api, await tokenOf(req), { filename, filesize, offset, chunk, filekey });
    } catch (e) { rethrow(e); }
  });

  app.post('/api/media/upload', { config: { login: true }, bodyLimit: BODY_LIMIT }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const filename = name(target, b.filename);
    const reupload = b.mode === 'reupload';
    const filekey = str(b.filekey, 200) || undefined;
    const data = filekey ? undefined : bytes(b.data, MEDIA_CHUNK_OVER);
    if (data) await allowedExt(target, filename);
    const note = str(b.comment, 300);
    const comment = summary(reupload ? 'reupload' : 'upload', target.lang, note);
    let r: CommitResult;
    try {
      const pageTextValue = reupload ? '' : await pageText(req, target, b);
      r = await commitUpload(target.api, await tokenOf(req), { filename, text: pageTextValue, comment, filekey, data, mime: str(b.mime, 100), ignorewarnings: b.ignoreWarnings === true });
    } catch (e) { rethrow(e); }
    if (r.result === 'Warning') return { result: 'warning', filename: r.filename, filekey: r.filekey, warnings: r.warnings };
    await done(req, target, r, comment);
    return { result: 'success', filename: r.filename, url: r.url, descriptionUrl: r.descriptionUrl };
  });

  app.post('/api/media/sdc', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    if (!isCommons(target)) throw bad('Captions and depicts are only for Wikimedia Commons.');
    const t = `File:${name(target, b.filename)}`;
    const captions = stringMap(b.captions, 20);
    const depicts = list(b.depicts, 30).filter((q) => /^Q[1-9]\d*$/.test(q));
    const r = await setStructuredData(target, await tokenOf(req), t, { captions, depicts });
    return { mid: r.mid };
  });

  app.post('/api/media/transfer/list', async (req) => {
    const b = body(req);
    const source = await site(b.wiki);
    const mode = b.mode === 'category' || b.mode === 'page' ? b.mode : 'file';
    return { titles: await listSourceFiles(source, mode, title(b.value, mode === 'file' ? 'file name' : mode)) };
  });

  app.post('/api/media/transfer/info', async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.target)]);
    const list = titles(b.titles);
    if (list.length > 50) throw bad('Give at most 50 files at a time.');
    const files = await sourceFiles(source, list, stringMap(b.licenseMap));
    const latest = files.map((f) => f.versions[f.versions.length - 1]?.sha1 || '');
    const [dupes, status] = await Promise.all([findBySha1(target, latest), nameStatus(target, files.map((f) => f.name))]);
    return {
      files: files.map((f, i) => ({
        title: f.title, name: f.name, exists: f.exists, local: f.local, thumb: f.thumb, descriptionUrl: f.descriptionUrl, versions: f.versions, fields: f.fields, templates: f.templates, license: f.license,
        onTarget: { exists: status[i].exists, url: status[i].url, dupes: dupes.get(latest[i]) || [] },
      })),
    };
  });

  app.post('/api/media/transfer/prepare', async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.target)]);
    const [file] = await sourceFiles(source, [title(b.title)], stringMap(b.licenseMap));
    if (!file?.exists || !file.local) throw bad('This file is not stored on the source wiki.', 'notlocal');
    const toLang = isCommons(target) ? 'en' : target.lang;
    let translated: { lang: string; text: string } | null = null;
    const desc = unwrapLang(file.fields.description);
    if (b.translate === true && desc.text && (desc.lang || source.lang) !== toLang) {
      const [out] = await translateTexts([desc.text], desc.lang || source.lang, toLang, 'mint').catch(() => [''] as string[]);
      if (out && out !== desc.text) translated = { lang: toLang, text: out };
    }
    const local = isCommons(target) ? null : (await commonsTemplatesOn(target).catch(() => new Map<string, string>())).get('Information') || null;
    const content = transferText({ source, target, file, information: template(b.infoTemplate) ?? local, translated, categories: list(b.categories, 50), categoryPrefix: catSyntax(target).prefix });
    return { filename: file.name, text: content, license: file.license, translated };
  });

  app.post('/api/media/transfer/run', { config: { login: true } }, async (req) => {
    const b = body(req);
    const [source, target] = await Promise.all([site(b.source), site(b.target)]);
    if (source.dbname === target.dbname) throw bad('Choose a different target wiki.');
    const filename = name(target, b.filename);
    const content = text(b.text);
    if (content.length > 100_000) throw bad('The page text is too long.');
    const [file] = await sourceFiles(source, [title(b.title)], stringMap(b.licenseMap));
    if (!file?.exists || !file.local) throw bad('This file is not stored on the source wiki.', 'notlocal');
    if (!file.license.ok) throw bad('The license of this file is not free or not known, so it cannot be transferred.', 'nonfree');
    await allowedExt(target, filename);
    const host = source.server.replace(/^(https?:)?\/\//, '');
    const first = summary('transfer', target.lang, '', { host });
    let r: Awaited<ReturnType<typeof transferVersions>>;
    try {
      r = await transferVersions(target, await tokenOf(req), file, filename, content, (v, isFirst) => (isFirst ? first : summary('transfer', target.lang, v.comment, { host })), b.ignoreWarnings === true);
    } catch (e) { rethrow(e); }
    const warn = r.steps.find((s) => s.result === 'warning');
    const uploaded = r.steps.filter((s) => s.result === 'uploaded').length;
    if (uploaded) await logEdit(req, { tool: 'media', wiki: target.dbname, title: `File:${r.filename}`, revid: null, summary: first, changes: uploaded });
    return { filename: r.filename, url: r.url, uploaded, total: file.versions.length, warnings: warn?.warnings || [] };
  });

  app.post('/api/media/nowcommons/plan', async (req) => {
    const b = body(req);
    const source = await site(b.wiki);
    const p = await planNowCommons(source, title(b.title), title(b.commonsName, 'Commons file name').replace(/^(File|Image):/i, ''), template(b.template) || undefined);
    return { ...p, diff: p.template && !p.already ? await diff(source, p.title, p.text) : '' };
  });

  app.post('/api/media/nowcommons/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const source = await site(b.wiki);
    const t = title(b.title);
    const content = text(b.text);
    const commonsName = title(b.commonsName, 'Commons file name').replace(/^(File|Image):/i, '');
    const sum = summary('nowcommons', source.lang, '', { name: commonsName });
    const r = await edit(source.api, await tokenOf(req), { title: t, text: content, summary: sum, baseRevid: revid(b.baseRevid) });
    await logEdit(req, { tool: 'media', wiki: source.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: 1, nochange: r.nochange });
    return r;
  });

  app.post('/api/media/move/check', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    try {
      return await checkMove(target, str(b.from, 400), str(b.to, 400));
    } catch (e) { rethrow(e); }
  });

  app.post('/api/media/move', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const from = name(target, b.from, 'current name');
    const to = name(target, b.to, 'new name');
    const c = await checkMove(target, from, to);
    if (c.problems.length) throw bad(`This move can't be done: ${c.problems.join(', ')}.`, 'badmove');
    const reason = summary('move', target.lang, str(b.reason, 300));
    let r: Awaited<ReturnType<typeof moveFile>>;
    try {
      r = await moveFile(target, await tokenOf(req), { from, to, reason, redirect: b.redirect !== false, moveTalk: b.moveTalk !== false });
    } catch (e) { rethrow(e); }
    await logEdit(req, { tool: 'media', wiki: target.dbname, title: r.to, revid: null, summary: reason, changes: 1 });
    await recordBatch(req, { tool: 'media', wiki: target.dbname, op: 'move', title: from, target: r.to, summary: reason });
    return r;
  });

  const SVG_LIMIT = MAX_SVG_BYTES + 1024 * 1024;
  const svgBody = (v: unknown): string => {
    if (typeof v !== 'string' || !v.trim()) throw bad('Give the SVG code.', 'nosvg');
    if (Buffer.byteLength(v, 'utf8') > MAX_SVG_BYTES) throw new HttpError(413, 'The SVG is too large to edit here.', 'toobig');
    return v;
  };
  const optToken = async (req: FastifyRequest) => (req.session.userId && req.session.token ? tokenOf(req) : null);
  const tidy = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 300);
  const tail = (s: string) => `${tidy(s)} · ${SITE_NAME}`;

  app.post('/api/media/svg/file', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const f = await svgFile(target, title(b.name, 'file name'), Number(b.width) || 600);
    if (!f.exists) return { file: f, svg: null };
    if (f.mime !== 'image/svg+xml' || !f.url) throw bad('This file is not an SVG.', 'notsvg');
    return { file: f, svg: await fetchSvgText(f.url) };
  });

  app.post('/api/media/svg/check', { bodyLimit: SVG_LIMIT }, async (req) => {
    const svg = svgBody(body(req).svg);
    const check = validateSvg(svg);
    let texts: ReturnType<typeof svgTexts> | null = null;
    try { texts = svgTexts(svg); } catch { texts = null; }
    return { ...check, units: texts?.units || [], languages: texts?.languages || check.info.languages };
  });

  app.post('/api/media/svg/apply', { bodyLimit: SVG_LIMIT }, async (req) => {
    const b = body(req);
    const svg = svgBody(b.svg);
    const lang = str(b.lang, 20);
    if (!LANG_CODE.test(lang)) throw bad('Give a language code.', 'badlang');
    const raw = b.translations && typeof b.translations === 'object' && !Array.isArray(b.translations) ? (b.translations as Record<string, unknown>) : {};
    const translations: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw).slice(0, 5000)) {
      if (/^\d+$/.test(k) && Array.isArray(v)) translations[k] = v.slice(0, 200).map((x) => (typeof x === 'string' ? x.slice(0, 2000) : ''));
    }
    try {
      const r = applyTranslations(svg, lang, translations);
      return { ...r, check: validateSvg(r.svg) };
    } catch (e) {
      if (e instanceof WikiError) throw bad(e.message, e.code);
      throw e;
    }
  });

  app.post('/api/media/svg/mt', async (req) => {
    const b = body(req);
    const texts = (Array.isArray(b.texts) ? b.texts : []).slice(0, 500).map((x) => (typeof x === 'string' ? x.slice(0, 2000) : ''));
    const from = str(b.from, 20);
    const to = str(b.to, 20);
    if (!LANG_CODE.test(from) || !LANG_CODE.test(to)) throw bad('Give language codes.', 'badlang');
    const eng = engine(b.engine);
    return { texts: await translateTexts(texts, from, to, eng === 'none' ? 'mint' : eng) };
  });

  app.get('/api/media/admin/rights', async (req) => {
    const q = req.query as Record<string, unknown>;
    const target = await site(q.wiki);
    const token = await optToken(req);
    const [rights, reasons, levels, info] = await Promise.all([
      token ? mediaRights(target, token).catch((e) => {
        if (e instanceof WikiError && e.code.startsWith('mwoauth')) return null;
        throw e;
      }) : mediaRights(target, null),
      deleteReasons(target).catch(() => []),
      protectLevels(target).catch(() => ['', 'autoconfirmed', 'sysop']),
      wikiLicenses(target).catch(() => null),
    ]);
    return { rights, reasons, levels, nowCommons: info?.nowCommons || null, commons: isCommons(target), message: rights?.missingGrants.length || rights === null ? NO_GRANT : '' };
  });

  app.post('/api/media/admin/nowcommons', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    try {
      return await nowCommonsReport(target, { template: template(b.template) || undefined, limit: Number(b.limit) || 200 });
    } catch (e) {
      if (e instanceof WikiError && e.code === 'missingtitle') throw bad(e.message, e.code);
      throw e;
    }
  });

  app.post('/api/media/admin/duplicates', async (req) => {
    const b = body(req);
    return duplicateFiles(await site(b.wiki), { limit: Number(b.limit) || 5000 });
  });

  app.post('/api/media/admin/scan', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return scanUploads(target, {
      limit: Number(b.limit) || 100,
      licenseCategory: str(b.licenseCategory, 255) || undefined,
      tagTemplates: list(b.tagTemplates, 20),
      sourceParams: list(b.sourceParams, 10).length ? list(b.sourceParams, 10) : undefined,
      descParams: list(b.descParams, 10).length ? list(b.descParams, 10) : undefined,
    });
  });

  app.post('/api/media/admin/unused', async (req) => {
    const b = body(req);
    return unusedInCategory(await site(b.wiki), title(b.category, 'category'), { limit: Number(b.limit) || 500 });
  });

  app.post('/api/media/admin/history', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    try {
      return await fileHistory(target, title(b.title, 'file name'));
    } catch (e) { rethrow(e); }
  });

  app.post('/api/media/admin/verify', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    return verifyCommonsCopy(target, title(b.title, 'file name'), title(b.commonsName, 'Commons file name'));
  });

  app.post('/api/media/admin/delete', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title, 'file name');
    const commonsName = str(b.commonsName, 255).replace(/^(File|Image):/i, '');
    let reason: string;
    if (commonsName) {
      const v = await verifyCommonsCopy(target, t, commonsName);
      if (!v.same) throw new HttpError(409, 'The local file is not the same as the Commons file, so it was not deleted.', 'notsame');
      reason = summary('dupe', target.lang, str(b.reason, 300), { name: commonsName });
    } else {
      const why = str(b.reason, 300);
      if (!why) throw bad('Give a reason.', 'noreason');
      reason = summary('delete', target.lang, why);
    }
    const prior = await pagePrior(target, fileTitle(target, t)).catch(() => null);
    let r: Awaited<ReturnType<typeof deleteFile>>;
    try {
      r = await deleteFile(target, await tokenOf(req), t, reason);
    } catch (e) { rethrow(e); }
    await logEdit(req, { tool: 'media', wiki: target.dbname, title: r.title, revid: null, summary: reason, changes: 1 });
    await recordBatch(req, { tool: 'media', wiki: target.dbname, op: 'delete', title: r.title, prior, summary: reason });
    return r;
  });

  app.post('/api/media/admin/revert', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const archivename = str(b.archivename, 300);
    if (!archivename) throw bad('Choose a version.', 'noversion');
    const comment = summary('revert', target.lang, str(b.comment, 300));
    let r: { title: string };
    try {
      r = await revertFile(target, await tokenOf(req), title(b.title, 'file name'), archivename, comment);
    } catch (e) { rethrow(e); }
    await logEdit(req, { tool: 'media', wiki: target.dbname, title: r.title, revid: null, summary: comment, changes: 1 });
    return r;
  });

  app.post('/api/media/admin/protect', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const levels = await protectLevels(target).catch(() => ['', 'autoconfirmed', 'sysop']);
    const level = (v: unknown) => {
      const x = str(v, 40);
      if (x && !levels.includes(x)) throw bad('Unknown protection level.', 'badlevel');
      return x;
    };
    const expiry = str(b.expiry, 60) || 'infinite';
    if (!/^(infinite|indefinite|infinity|never|\d+\s*(hours?|days?|weeks?|months?|years?)|\d{4}-\d{2}-\d{2}(T[\d:]+Z?)?)$/i.test(expiry)) throw bad('Bad expiry.', 'badexpiry');
    const reason = summary('protect', target.lang, str(b.reason, 300));
    const prior = await pagePrior(target, fileTitle(target, title(b.title, 'file name'))).catch(() => null);
    let r: { title: string };
    try {
      r = await protectFile(target, await tokenOf(req), title(b.title, 'file name'), { upload: level(b.upload), move: level(b.move), expiry, reason });
    } catch (e) { rethrow(e); }
    await logEdit(req, { tool: 'media', wiki: target.dbname, title: r.title, revid: null, summary: reason, changes: 1 });
    await recordBatch(req, { tool: 'media', wiki: target.dbname, op: 'protect', title: r.title, prior, applied: ['upload', 'move'], summary: reason });
    return r;
  });

  app.post('/api/media/admin/tag/plan', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const list = titles(b.titles);
    if (list.length > 50) throw bad('Give at most 50 files at a time.');
    const tpl = template(b.template);
    if (!tpl) throw bad('Give a template name.', 'notemplate');
    const params = str(b.params, 500).replace(/^\|/, '');
    if (/\}\}|\{\{\{/.test(params)) throw bad('Bad template parameters.', 'badparams');
    const pages = await Promise.all(list.map((t) => readPage(target, t).catch(() => null)));
    return {
      plans: list.map((t, i) => {
        const p = pages[i];
        if (!p) return { title: t, revid: null, text: '', changed: false, tag: '', missing: true };
        const r = addTagText(p.text, tpl, params);
        return { title: p.title, revid: p.revid, text: r.text, changed: r.changed, tag: r.tag, missing: false };
      }),
    };
  });

  app.post('/api/media/admin/tag/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const tag = str(b.tag, 600);
    const sum = summary('tag', target.lang, str(b.comment, 300), { tag: tag.replace(/^\{\{([^|}]*).*$/s, '{{$1}}') });
    const r = await edit(target.api, await tokenOf(req), { title: t, text: text(b.text), summary: sum, baseRevid: revid(b.baseRevid) });
    await logEdit(req, { tool: 'media', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: 1, nochange: r.nochange });
    await recordBatch(req, { tool: 'media', wiki: target.dbname, op: 'edit', title: r.title || t, revid: r.revid, baseRevid: revid(b.baseRevid), nochange: r.nochange, summary: sum });
    return r;
  });

  app.post('/api/media/admin/dr/plan', async (req) => {
    const b = body(req);
    try {
      return await deletionRequestPlan(title(b.file, 'file name'), str(b.reason, 2000));
    } catch (e) {
      if (e instanceof WikiError) throw bad(e.message, e.code);
      throw e;
    }
  });

  app.post('/api/media/admin/dr/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const kind = str(b.kind, 10) as DrStep['kind'];
    if (!['subpage', 'tag', 'log', 'notify'].includes(kind)) throw bad('Unknown step.');
    const t = title(b.title);
    const file = title(b.file, 'file name');
    if (!drTitleAllowed(kind, t, file)) throw bad('This page is not part of this deletion request.', 'badstep');
    const commons = await siteInfo(MEDIA_COMMONS);
    const sum = tail(str(b.summary, 300) || 'Deletion request');
    const r = await edit(commons.api, await tokenOf(req), { title: t, text: text(b.text), summary: sum, baseRevid: revid(b.baseRevid), createOnly: kind === 'subpage' });
    await logEdit(req, { tool: 'media', wiki: commons.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: 1, nochange: r.nochange });
    return r;
  });

  app.post('/api/media/find', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const list = titles(b.titles);
    if (list.length > 100) throw bad('Give at most 100 pages at a time.');
    const per = Math.max(0, Math.min(10, Number(b.perCategory ?? 4) || 0));
    if (b.mode === 'p18') return { mode: 'p18', ...(await p18Proposals(target, list, { perCategory: per || 4 })) };
    return { mode: 'pages', ...(await findImages(target, list, { perCategory: per })) };
  });

  app.post('/api/media/find/plan', async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const p = await planInsert(target, t, title(b.file, 'file name'), list(b.params, 30).length ? list(b.params, 30) : undefined).catch((e) => {
      if (e instanceof WikiError) throw bad(e.message, e.code);
      throw e;
    });
    return { ...p, diff: p.mode === 'param' ? await diff(target, p.title, p.text) : '' };
  });

  app.post('/api/media/find/save', { config: { login: true } }, async (req) => {
    const b = body(req);
    const target = await site(b.wiki);
    const t = title(b.title);
    const file = title(b.file, 'file name').replace(/^(File|Image):/i, '');
    const sum = summary('image', target.lang, '', { file });
    const r = await edit(target.api, await tokenOf(req), { title: t, text: text(b.text), summary: sum, baseRevid: revid(b.baseRevid) });
    await logEdit(req, { tool: 'media', wiki: target.dbname, title: r.title || t, revid: r.revid, summary: sum, changes: 1, nochange: r.nochange });
    return r;
  });

  app.post('/api/media/find/claim', { config: { login: true } }, async (req) => {
    const b = body(req);
    const qid = str(b.qid, 20);
    const property = str(b.property, 10) || 'P18';
    if (!(PROPERTY_FILES as readonly string[]).includes(property)) throw bad('This property is not allowed here.');
    const lang = LANG.test(str(b.lang, 20)) ? str(b.lang, 20) : 'en';
    const sum = summary('p18', lang, '');
    let r: { lastrevid: number | null };
    try {
      r = await setImageClaim(await tokenOf(req), qid, property, title(b.file, 'file name'), sum, revid(b.baseRevid));
    } catch (e) {
      if (e instanceof WikiError && (e.code === 'badinput' || e.code === 'missingtitle' || e.code === 'exists')) throw bad(e.message, e.code);
      throw e;
    }
    await logEdit(req, { tool: 'media', wiki: 'wikidatawiki', title: qid, revid: r.lastrevid, summary: sum, changes: 1 });
    return r;
  });
}
