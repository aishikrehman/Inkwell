import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { base58Id, distanceKm, downloadFlickr, flickrFileName, flickrFileText, flickrLicense, flickrList, flickrOnCommons, htmlToText, nearbyItems, parseFlickrInput, WDQS } from './mediax';
import { makeSite, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const commons = makeSite({ dbname: 'commonswiki', lang: 'en', host: 'commons.wikimedia.org', ns: [[6, 'File', 'File'], [14, 'Category', 'Category']] });
const FLICKR = 'https://api.flickr.com/services/rest/';

test('licences: only free ones pass', () => {
  assert.equal(flickrLicense(4).free, true);
  assert.equal(flickrLicense('5').template, 'Cc-by-sa-2.0');
  assert.equal(flickrLicense(9).template, 'Cc-zero');
  for (const id of [0, 1, 2, 3, 6, 13, 14, 15, 16, 99]) assert.equal(flickrLicense(id).free, false, String(id));
});

test('parseFlickrInput reads links, ids and search words', () => {
  assert.deepEqual(parseFlickrInput('https://www.flickr.com/photos/nasa/12345678/'), { kind: 'photo', id: '12345678' });
  assert.deepEqual(parseFlickrInput('flickr.com/photos/nasa/albums/72157'), { kind: 'album', id: '72157', user: 'nasa' });
  assert.deepEqual(parseFlickrInput('https://www.flickr.com/photos/12@N03/'), { kind: 'user', user: '12@N03' });
  assert.deepEqual(parseFlickrInput('987654321'), { kind: 'photo', id: '987654321' });
  assert.deepEqual(parseFlickrInput('dhaka river'), { kind: 'search', text: 'dhaka river' });
  assert.equal(parseFlickrInput('https://flic.kr/p/2').kind, 'photo');
  assert.equal(base58Id('21'), '58');
  assert.throws(() => parseFlickrInput('https://www.flickr.com/groups/x'));
});

test('file name and text', () => {
  const p = {
    id: '555', title: 'River at dusk', description: '', taken: '2020-05-01', ownerId: '1@N01', ownerName: 'A [B]', ownerPath: 'ab',
    license: flickrLicense(5), pageUrl: 'https://www.flickr.com/photos/ab/555/', thumb: '', source: 'https://live.staticflickr.com/1/555_o.jpg', width: 10, height: 10, ext: 'jpg', lat: 23.7, lon: 90.4, tags: [],
  };
  assert.equal(flickrFileName(p), 'River at dusk (555).jpg');
  assert.equal(flickrFileName({ ...p, title: 'IMG_1234' }), 'Flickr photo by A -B- (555).jpg');
  const text = flickrFileText(p, { description: 'A river', lang: 'en', categories: ['Rivers'], review: true });
  assert.match(text, /\{\{Cc-by-sa-2\.0\}\}/);
  assert.match(text, /\{\{FlickrReview\}\}/);
  assert.match(text, /\{\{Taken on\|2020-05-01\}\}/);
  assert.match(text, /\{\{Location\|23\.7\|90\.4\}\}/);
  assert.match(text, /\[https:\/\/www\.flickr\.com\/people\/1@N01 A B\]/);
  assert.match(text, /\[\[Category:Rivers\]\]/);
  assert.doesNotMatch(flickrFileText(p, { description: '', lang: 'en', categories: [], review: false }), /FlickrReview/);
  assert.throws(() => flickrFileText({ ...p, license: flickrLicense(2) }, { description: '', lang: 'en', categories: [], review: false }), /Not a free license/);
  assert.equal(htmlToText('a<br>b <a href="https://x.org">x</a> &amp; c'), 'a\nb [https://x.org x] & c');
});

test('flickrList: search asks for free licences only', async () => {
  stub = stubFetch({
    [FLICKR]: (q) => {
      assert.equal(q.get('method'), 'flickr.photos.search');
      assert.equal(q.get('api_key'), 'k');
      assert.ok(!q.get('license')!.split(',').includes('2'));
      return { stat: 'ok', photos: { page: 1, pages: 3, photo: [{ id: '1', owner: '9@N01', ownername: 'Nine', title: 'T', license: '4', url_o: 'https://live.staticflickr.com/a/1_o.png', originalformat: 'png', url_q: 'q.jpg', datetaken: '2001-02-03 00:00:00' }] } };
    },
  });
  const r = await flickrList('k', 'boats');
  assert.equal(r.kind, 'search');
  assert.equal(r.pages, 3);
  assert.equal(r.photos[0].ext, 'png');
  assert.equal(r.photos[0].taken, '2001-02-03');
  assert.equal(r.photos[0].license.free, true);
});

test('flickrList: no key is an error', async () => {
  await assert.rejects(flickrList('', 'boats'), /not set up/);
});

test('flickrOnCommons finds earlier transfers', async () => {
  stub = stubFetch({ [commons.api]: (q) => ({ query: { search: q.get('srsearch')!.includes('11111') ? [{ title: 'File:Old.jpg' }] : [] } }) });
  const m = await flickrOnCommons(commons, ['11111', '22222', 'x']);
  assert.deepEqual([...m.entries()], [['11111', ['Old.jpg']]]);
});

test('downloadFlickr only from Flickr servers', async () => {
  await assert.rejects(downloadFlickr('https://example.org/a.jpg'), /Flickr servers/);
  stub = stubFetch({ 'https://live.staticflickr.com/1/a.jpg': () => new Response(new Uint8Array([1, 2, 3])) });
  assert.deepEqual([...(await downloadFlickr('https://live.staticflickr.com/1/a.jpg'))], [1, 2, 3]);
});

test('nearbyItems parses WDQS and sorts by distance', async () => {
  stub = stubFetch({
    [WDQS]: () => ({ results: { bindings: [
      { item: { value: 'http://www.wikidata.org/entity/Q2' }, itemLabel: { value: 'Far' }, coord: { value: 'Point(90.41 23.71)' } },
      { item: { value: 'http://www.wikidata.org/entity/Q1' }, itemLabel: { value: 'Near' }, coord: { value: 'Point(90.4 23.7)' }, image: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/A%20b.jpg' } },
      { item: { value: 'http://www.wikidata.org/entity/Q1' }, itemLabel: { value: 'Near' }, coord: { value: 'Point(90.4 23.7)' } },
    ] } }),
  });
  const r = await nearbyItems(23.7, 90.4, 1, 'bn');
  assert.deepEqual(r.map((x) => x.id), ['Q1', 'Q2']);
  assert.equal(r[0].image, 'A b.jpg');
  assert.equal(r[1].image, null);
  assert.ok(distanceKm(23.7, 90.4, 23.71, 90.41) > 1);
  await assert.rejects(nearbyItems(200, 0, 1, 'en'), /coordinates/);
});
