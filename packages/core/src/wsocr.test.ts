import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildPageText, ocrPageStatus, OCR_URL, pageImage, parsePageText, planOcrPage, rangeTitles, runOcr, saveOcrPage, splitPageTitle } from './wsocr';
import { WikiError } from './http';
import { makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const ws = makeSite({ dbname: 'bnwikisource', lang: 'bn', host: 'bn.wikisource.org', ns: [[6, 'চিত্র', 'File', ['Image']], [102, 'নির্ঘণ্ট', 'Index'], [104, 'পাতা', 'Page']] });
const token = { v: 2 as const, accessToken: 'a', refreshToken: null, expiresAt: 0 };
const page = (title: string, content: string, revid = 7) => ({ query: { pages: [{ title, ns: 104, revisions: [{ revid, timestamp: 't', slots: { main: { content } } }] }] } });

test('splitPageTitle reads base and page number', () => {
  assert.deepEqual(splitPageTitle('পাতা:Book.djvu/12'), { base: 'Book.djvu', n: 12 });
  assert.deepEqual(splitPageTitle('পাতা:Leaf.jpg'), { base: 'Leaf.jpg', n: null });
});

test('parsePageText and buildPageText round trip', () => {
  const text = '<noinclude><pagequality level="3" user="Ana" /><center>H</center></noinclude>Body\nline<noinclude><references/></noinclude>';
  const p = parsePageText(text);
  assert.deepEqual(p, { level: 3, user: 'Ana', header: '<center>H</center>', body: 'Body\nline', footer: '<references/>' });
  assert.equal(buildPageText({ ...p, level: 3 }), text);
  assert.deepEqual(parsePageText('just text'), { level: null, user: '', header: '', body: 'just text', footer: '' });
  assert.equal(buildPageText({ level: 1, user: 'A"b', header: '', body: 'x', footer: '' }), '<noinclude><pagequality level="1" user="A&quot;b" /></noinclude>x<noinclude></noinclude>');
});

test('rangeTitles uses the Page namespace prefix from proofreadinfo', async () => {
  stub = stubFetch({
    [ws.api]: (p) => {
      if (p.get('meta') === 'proofreadinfo') return { query: { proofreadnamespaces: { index: { id: 102, name: 'Index' }, page: { id: 104, name: 'Page' } }, proofreadqualitylevels: [] } };
      return { query: { pages: [{ title: 'x', missing: true }] } };
    },
  });
  assert.deepEqual(await rangeTitles(ws, 'চিত্র:Book.pdf', 5, 3), ['পাতা:Book.pdf/3', 'পাতা:Book.pdf/4', 'পাতা:Book.pdf/5']);
});

test('ocrPageStatus marks missing and not proofread pages as wanted', async () => {
  stub = stubFetch({
    [ws.api]: (p) => {
      assert.equal(p.get('prop'), 'proofread');
      return { query: { pages: [
        { title: 'পাতা:B.pdf/1', missing: true },
        { title: 'পাতা:B.pdf/2', proofread: { quality: 1 } },
        { title: 'পাতা:B.pdf/3', proofread: { quality: 3 } },
        { title: 'পাতা:B.pdf/4', proofread: { quality: 0 } },
      ] } };
    },
  });
  const r = await ocrPageStatus(ws, ['পাতা:B.pdf/1', 'পাতা:B.pdf/2', 'পাতা:B.pdf/3', 'পাতা:B.pdf/4']);
  assert.deepEqual(r.map((x) => [x.n, x.exists, x.quality, x.wanted]), [[1, false, null, true], [2, true, 1, true], [3, true, 3, false], [4, true, 0, false]]);
});

test('pageImage asks for a page thumbnail of the file', async () => {
  stub = stubFetch({
    [ws.api]: (p) => {
      assert.equal(p.get('titles'), 'চিত্র:B.pdf');
      assert.equal(p.get('iiurlparam'), 'page4-1200px');
      return { query: { pages: [{ title: 'চিত্র:B.pdf', imageinfo: [{ url: 'https://upload/B.pdf', thumburl: 'https://upload/page4-1200px-B.pdf.jpg', thumbwidth: 1200, thumbheight: 1700 }] }] } };
    },
  });
  assert.deepEqual(await pageImage(ws, 'পাতা:B.pdf/4', 1200), { title: 'পাতা:B.pdf/4', file: 'চিত্র:B.pdf', page: 4, url: 'https://upload/page4-1200px-B.pdf.jpg', width: 1200, height: 1700 });
});

test('runOcr sends engine, langs and image and reads text or error', async () => {
  stub = stubFetch({
    [OCR_URL]: (p) => {
      assert.equal(p.get('engine'), 'tesseract');
      assert.deepEqual(p.getAll('langs[]'), ['bn', 'en']);
      if (p.get('image') === 'bad') return new Response(JSON.stringify({ error: 'Image not allowed' }), { status: 400 });
      return { engine: 'tesseract', text: 'লেখা' };
    },
  });
  assert.equal(await runOcr('https://upload/x.jpg', 'tesseract', ['bn', 'en']), 'লেখা');
  await assert.rejects(runOcr('bad', 'tesseract', ['bn', 'en']), (e: unknown) => e instanceof WikiError && /not allowed/.test(e.message));
});

test('planOcrPage keeps header and footer, refuses proofread pages', async () => {
  stub = stubFetch({
    [ws.api]: (p) => {
      const t = p.get('titles')!;
      if (t.endsWith('/1')) return { query: { pages: [{ title: t, missing: true }] } };
      if (t.endsWith('/2')) return page(t, '<noinclude><pagequality level="1" user="X" />{{rh}}</noinclude>old<noinclude>{{foot}}</noinclude>');
      return page(t, '<noinclude><pagequality level="4" user="Y" /></noinclude>done<noinclude></noinclude>');
    },
  });
  const a = await planOcrPage(ws, { title: 'পাতা:B.pdf/1', body: 'new\r\n', header: 'H', user: 'Me' });
  assert.equal(a.text, '<noinclude><pagequality level="1" user="Me" />H</noinclude>new<noinclude></noinclude>');
  const b = await planOcrPage(ws, { title: 'পাতা:B.pdf/2', body: 'new', user: 'Me' });
  assert.equal(b.text, '<noinclude><pagequality level="1" user="Me" />{{rh}}</noinclude>new<noinclude>{{foot}}</noinclude>');
  assert.equal(b.revid, 7);
  await assert.rejects(planOcrPage(ws, { title: 'পাতা:B.pdf/3', body: 'x', user: 'Me' }), (e: unknown) => e instanceof WikiError && e.code === 'proofread');
});

test('saveOcrPage creates with the proofread-page model and falls back to plain wikitext', async () => {
  const edits: URLSearchParams[] = [];
  stub = stubFetch({
    [ws.api]: (p) => {
      if (p.get('meta') === 'userinfo|tokens') return { query: { userinfo: { id: 1, name: 'Me' }, tokens: { csrftoken: 'tok' } } };
      if (p.get('action') === 'query') return { query: { pages: [{ title: p.get('titles'), missing: true }] } };
      edits.push(p);
      if (p.get('contentmodel')) return { error: { code: 'badformat', info: 'nope' } };
      return { edit: { result: 'Success', title: p.get('title'), newrevid: 99 } };
    },
  });
  const r = await saveOcrPage(ws, token, { title: 'পাতা:B.pdf/1', body: 'লেখা', summary: 's' });
  assert.equal(edits.length, 2);
  assert.equal(edits[0].get('contentmodel'), 'proofread-page');
  assert.equal(edits[1].get('createonly'), '1');
  assert.equal(edits[1].get('text'), '<noinclude><pagequality level="1" user="Me" /></noinclude>লেখা<noinclude></noinclude>');
  assert.deepEqual(r, { title: 'পাতা:B.pdf/1', revid: 99, nochange: false, created: true, text: edits[1].get('text') });
});
