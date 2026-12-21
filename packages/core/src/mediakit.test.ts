import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkMove, cleanMediaName, commonsLicenseOf, findBySha1, infoFields, informationText, licenseFor, licenseVerdict, mediaAccess, MEDIA_CHUNK,
  nameStatus, planNowCommons, transferText, transferVersions, uploadBytes, wikiLicenses, type SourceFile,
} from './mediakit';
import type { Token } from './auth';
import { bn, en, makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const commons = makeSite({ dbname: 'commonswiki', lang: 'en', host: 'commons.wikimedia.org', ns: [[6, 'File', 'File', ['Image']], [10, 'Template', 'Template'], [14, 'Category', 'Category']] });
const token: Token = { v: 2, accessToken: 'tok', refreshToken: null, expiresAt: 0 };
const form = (init?: RequestInit) => (init?.body instanceof FormData ? init.body : null);

test('informationText builds {{Information}} with language templates on Commons', () => {
  const t = informationText({
    commons: true, template: 'Information', descriptions: [{ lang: 'bn', text: 'একটি | ছবি' }, { lang: 'en', text: 'A picture' }],
    date: '2026-12-21', source: '{{own}}', author: '[[User:X|X]]', licenses: ['{{self|cc-by-sa-4.0}}'], categories: ['Dhaka', 'Category:Rivers'], categoryPrefix: 'Category',
  });
  assert.match(t, /\{\{bn\|1=একটি \{\{!\}\} ছবি\}\}/);
  assert.match(t, /\{\{en\|1=A picture\}\}/);
  assert.match(t, / \|author = \[\[User:X\|X\]\]/);
  assert.match(t, /== \{\{int:license-header\}\} ==\n\{\{self\|cc-by-sa-4.0\}\}/);
  assert.match(t, /\[\[Category:Dhaka\]\]\n\[\[Category:Rivers\]\]/);
});

test('informationText falls back to a plain list when the wiki has no Information template', () => {
  const t = informationText({ commons: false, template: null, descriptions: [{ lang: 'bn', text: 'বর্ণনা' }], date: '2026', source: 'নিজের কাজ', author: 'X', licenses: ['Cc-by-sa-4.0'], categories: ['ঢাকা'], categoryPrefix: 'বিষয়শ্রেণী' });
  assert.match(t, /^== \{\{int:filedesc\}\} ==\nবর্ণনা/);
  assert.match(t, /\* \{\{int:wm-license-information-author\}\}: X/);
  assert.match(t, /\{\{Cc-by-sa-4.0\}\}/);
  assert.match(t, /\[\[বিষয়শ্রেণী:ঢাকা\]\]/);
});

test('licenseFor uses self on Commons for own work and local templates elsewhere', () => {
  const local = new Map([['Cc-by-sa-4.0', 'সিসি-বাই-এসএ-৪.০']]);
  assert.equal(licenseFor(commons, 'cc-by-sa-4.0', true, new Map()), '{{self|cc-by-sa-4.0}}');
  assert.equal(licenseFor(commons, 'cc-by-4.0', false, new Map()), '{{Cc-by-4.0}}');
  assert.equal(licenseFor(commons, 'pd-old', true, new Map()), '{{PD-old-70}}');
  assert.equal(licenseFor(bn, 'cc-by-sa-4.0', true, local), '{{সিসি-বাই-এসএ-৪.০}}');
  assert.equal(licenseFor(bn, 'cc0', true, local, { cc0: 'Mine-cc0' }), '{{Mine-cc0}}');
  assert.throws(() => licenseFor(bn, 'cc-by-4.0', true, local), /no template/);
  assert.throws(() => licenseFor(commons, 'fair-use', true, new Map()), /free license/);
});

test('commonsLicenseOf and licenseVerdict accept free licenses only', () => {
  assert.equal(commonsLicenseOf('cc-by-sa-3.0'), 'Cc-by-sa-3.0');
  assert.equal(commonsLicenseOf('cc-by-2.5-in'), 'Cc-by-2.5-in');
  assert.equal(commonsLicenseOf('cc0'), 'Cc-zero');
  assert.equal(commonsLicenseOf('cc-by-nc-4.0'), null);
  assert.deepEqual(licenseVerdict({ License: 'cc-by-sa-4.0' }, [], {}).template, 'Cc-by-sa-4.0');
  assert.equal(licenseVerdict({ NonFree: 'true', License: 'cc-by-sa-4.0' }, ['Self'], { Self: 'Cc-by-sa-4.0' }).reason, 'nonfree');
  assert.equal(licenseVerdict({ License: 'pd' }, [], {}).reason, 'pd-unclear');
  const mapped = licenseVerdict({ License: 'pd' }, ['পিডি-স্ব'], { 'পিডি-স্ব': 'PD-self' });
  assert.deepEqual([mapped.ok, mapped.template, mapped.reason], [true, 'PD-self', 'mapped']);
  assert.equal(licenseVerdict({}, [], {}).ok, false);
});

test('infoFields reads any Information-like template with nested markup', () => {
  const f = infoFields('== x ==\n{{তথ্য\n|description = {{bn|নদী [[ঢাকা|ঢাকার]]}}\n|date=2020-01-01\n|source={{own}}\n|author=[[User:A|A]]\n}}\n{{GFDL}}');
  assert.equal(f.description, '{{bn|নদী [[ঢাকা|ঢাকার]]}}');
  assert.equal(f.author, '[[User:A|A]]');
  assert.equal(f.source, '{{own}}');
  assert.equal(infoFields('A river at dusk.\n\n[[Category:X]]').description, 'A river at dusk.');
});

test('cleanMediaName strips the prefix, fixes case and rejects bad names', () => {
  assert.equal(cleanMediaName(bn, 'চিত্র:ছবি_এক.jpg'), 'ছবি এক.jpg');
  assert.equal(cleanMediaName(en, 'file:a b.png'), 'A b.png');
  assert.throws(() => cleanMediaName(en, 'a|b.png'));
  assert.throws(() => cleanMediaName(en, 'noext'));
});

test('uploadBytes sends files over 5 MB in chunks and commits the stash', async () => {
  const seen: { action: string; offset?: string; filekey?: string; stash?: string; hasChunk: boolean; hasFile: boolean; ignore?: string }[] = [];
  stub = stubFetch({
    'https://commons.wikimedia.org/w/api.php': (params, init) => {
      const f = form(init);
      if (!f) return { query: { tokens: { csrftoken: 'csrf+\\' } } };
      const g = (k: string) => (f.get(k) === null ? undefined : String(f.get(k)));
      seen.push({ action: g('action')!, offset: g('offset'), filekey: g('filekey'), stash: g('stash'), hasChunk: f.has('chunk'), hasFile: f.has('file'), ignore: g('ignorewarnings') });
      if (g('stash')) {
        const off = Number(g('offset')) + MEDIA_CHUNK;
        return { upload: off >= 9 * 1024 * 1024 ? { result: 'Success', filekey: 'k1' } : { result: 'Continue', offset: off, filekey: 'k1' } };
      }
      return { upload: { result: 'Success', filename: 'Big.jpg', imageinfo: { descriptionurl: 'https://commons.wikimedia.org/wiki/File:Big.jpg' } } };
    },
  });
  const data = new Uint8Array(9 * 1024 * 1024);
  const r = await uploadBytes(commons.api, token, { filename: 'Big.jpg', data, mime: 'image/jpeg', text: 'x', comment: 'c' });
  assert.equal(r.result, 'Success');
  assert.deepEqual(seen.map((s) => [s.stash || '', s.offset || '', s.filekey || '', s.hasChunk, s.hasFile]), [
    ['1', '0', '', true, false],
    ['1', String(MEDIA_CHUNK), 'k1', true, false],
    ['1', String(2 * MEDIA_CHUNK), 'k1', true, false],
    ['', '', 'k1', false, false],
  ]);
  assert.equal(seen[0].ignore, '1');
  assert.equal(seen[3].ignore, undefined);
});

test('uploadBytes returns warnings and the file key instead of overwriting', async () => {
  stub = stubFetch({
    'https://commons.wikimedia.org/w/api.php': (_p, init) => (form(init) ? { upload: { result: 'Warning', warnings: { exists: 'Small.png', duplicate: ['Other.png'] }, filekey: 'k9' } } : { query: { tokens: { csrftoken: 't' } } }),
  });
  const r = await uploadBytes(commons.api, token, { filename: 'Small.png', data: new Uint8Array(10), mime: 'image/png', text: 'x', comment: 'c' });
  assert.equal(r.result, 'Warning');
  assert.equal(r.filekey, 'k9');
  assert.deepEqual(r.warnings, [{ code: 'exists', detail: ['Small.png'] }, { code: 'duplicate', detail: ['Other.png'] }]);
});

test('mediaAccess spots a missing OAuth grant', async () => {
  stub = stubFetch({
    'https://bn.wikipedia.org/w/api.php': (p) => (p.get('meta') === 'userinfo'
      ? { query: { userinfo: { id: 5, name: 'A', rights: ['edit', 'read'] } } }
      : { query: { users: [{ name: 'A', rights: ['edit', 'upload', 'reupload', 'movefile'] }] } }),
  });
  const a = await mediaAccess(bn, token);
  assert.equal(a.can.upload, false);
  assert.equal(a.account?.upload, true);
  assert.equal(a.missingGrant, true);
});

test('findBySha1 and nameStatus read allimages and imageinfo', async () => {
  const sha = 'a'.repeat(40);
  stub = stubFetch({
    'https://commons.wikimedia.org/w/api.php': (p) => {
      if (p.get('list') === 'allimages') return { query: { allimages: p.get('aisha1') === sha ? [{ name: 'Same_one.jpg' }] : [] } };
      return { query: { normalized: [{ from: 'File:a.jpg', to: 'File:A.jpg' }], pages: [{ title: 'File:A.jpg', missing: true, known: true, imagerepository: 'shared' }, { title: 'File:New.jpg', missing: true }] } };
    },
  });
  const d = await findBySha1(commons, [sha, 'b'.repeat(40), 'bad']);
  assert.deepEqual([...d], [[sha, ['Same one.jpg']]]);
  const s = await nameStatus(commons, ['a.jpg', 'New.jpg']);
  assert.deepEqual(s.map((x) => [x.exists, x.shared]), [[true, true], [false, false]]);
});

test('checkMove flags missing files, existing targets and changed extensions', async () => {
  stub = stubFetch({
    'https://en.wikipedia.org/w/api.php': () => ({ query: { pages: [{ title: 'File:A.jpg', imagerepository: 'local' }, { title: 'File:B.png', imagerepository: 'local' }] } }),
  });
  const r = await checkMove(en, 'A.jpg', 'B.png');
  assert.deepEqual(r.problems, ['target-exists', 'extension']);
});

test('wikiLicenses maps Commons templates through Wikidata', async () => {
  stub = stubFetch({
    'https://www.wikidata.org/w/api.php': () => ({ entities: {
      Q1: { sitelinks: { commonswiki: { title: 'Template:Information' }, bnwiki: { title: 'টেমপ্লেট:তথ্যছক চিত্র' } } },
      Q2: { sitelinks: { commonswiki: { title: 'Template:NowCommons' }, bnwiki: { title: 'টেমপ্লেট:এখন কমন্সে' } } },
      Q3: { sitelinks: { commonswiki: { title: 'Template:Cc-by-sa-4.0' } } },
    } }),
  });
  const w = await wikiLicenses(bn);
  assert.equal(w.information, 'তথ্যছক চিত্র');
  assert.equal(w.nowCommons, 'এখন কমন্সে');
  assert.equal(w.licenses.find((l) => l.key === 'cc-by-sa-4.0')?.local, null);
});

test('planNowCommons tags the source page once', async () => {
  stub = stubFetch({
    'https://bn.wikipedia.org/w/api.php': () => ({ query: { pages: [{ title: 'চিত্র:X.jpg', ns: 6, revisions: [{ revid: 7, timestamp: '', slots: { main: { content: 'desc' } } }] }] } }),
  });
  const p = await planNowCommons(bn, 'চিত্র:X.jpg', 'X.jpg', 'এখন কমন্সে');
  assert.equal(p.text, '{{এখন কমন্সে|File:X.jpg}}\ndesc');
  assert.equal(p.already, false);
});

const sample: SourceFile = {
  title: 'চিত্র:Boat.jpg', name: 'Boat.jpg', exists: true, local: true, thumb: null, descriptionUrl: null, text: '', revid: 3, templates: [],
  fields: { description: 'নৌকা', date: '', source: '', author: '', permission: '' },
  license: { ok: true, template: 'Cc-by-sa-4.0', reason: 'free', detected: 'CC BY-SA 4.0' },
  versions: [
    { timestamp: '2019-01-01T00:00:00Z', user: 'Rahim', comment: 'first', url: 'https://upload.wikimedia.org/a1', size: 2048, width: 10, height: 10, sha1: '', mime: 'image/jpeg' },
    { timestamp: '2020-01-01T00:00:00Z', user: 'Karim', comment: '[[x]]', url: 'https://upload.wikimedia.org/a2', size: 4096, width: 20, height: 20, sha1: '', mime: 'image/jpeg' },
  ],
};

test('transferText keeps both descriptions, the license and the upload log', () => {
  const t = transferText({ source: bn, target: commons, file: sample, information: null, translated: { lang: 'en', text: 'A boat' }, categories: ['Boats'], categoryPrefix: 'Category' });
  assert.match(t, /\{\{bn\|1=নৌকা\}\}\n\{\{en\|1=A boat\}\}/);
  assert.match(t, /\{\{Transferred from\|bn\.wikipedia\}\}/);
  assert.match(t, /author = \[https:\/\/bn\.wikipedia\.org\/wiki\/User:Rahim Rahim\]/);
  assert.match(t, /date = 2019-01-01/);
  assert.match(t, /\{\{Cc-by-sa-4\.0\}\}/);
  assert.match(t, /== \{\{Original upload log\}\} ==/);
  assert.ok(t.indexOf('Karim') < t.indexOf('Rahim ||') || t.indexOf('2020-01-01') < t.lastIndexOf('2019-01-01'));
  assert.match(t, /<nowiki>\[\[x\]\]<\/nowiki>/);
});

test('transferVersions uploads the oldest version first and the rest as new versions', async () => {
  const order: string[] = [];
  stub = stubFetch({
    'https://commons.wikimedia.org/w/api.php': (_p, init) => {
      const f = form(init);
      if (!f) return { query: { tokens: { csrftoken: 't' } } };
      order.push(`${f.get('comment')}|${f.get('ignorewarnings') ?? ''}`);
      return { upload: { result: 'Success', filename: 'Boat.jpg' } };
    },
  });
  const fetched: string[] = [];
  const r = await transferVersions(commons, token, sample, 'Boat.jpg', 'text', (v, first) => (first ? `new ${v.user}` : v.comment), false, async (u) => { fetched.push(u); return new Uint8Array(4); });
  assert.deepEqual(fetched, ['https://upload.wikimedia.org/a1', 'https://upload.wikimedia.org/a2']);
  assert.deepEqual(order, ['new Rahim|', '[[x]]|1']);
  assert.equal(r.steps.length, 2);
});

test('unwrapLang takes the text out of a single language template', async () => {
  const { unwrapLang } = await import('./mediakit');
  assert.deepEqual(unwrapLang('{{en|1=A [[boat|ship]]}}'), { lang: 'en', text: 'A [[boat|ship]]' });
  assert.deepEqual(unwrapLang('{{bn|নৌকা}}'), { lang: 'bn', text: 'নৌকা' });
  assert.deepEqual(unwrapLang('{{en|A}} {{de|B}}').lang, null);
});
