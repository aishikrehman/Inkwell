import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { applyTranslations, langThumb, parseXml, serializeXml, svgFile, svgTexts, validateSvg } from './svg';
import { bn, stubFetch } from './test/fake';

let stub: ReturnType<typeof stubFetch> | null = null;
afterEach(() => { stub?.restore(); stub = null; });

const NS = 'xmlns="http://www.w3.org/2000/svg"';

test('parseXml round-trips untouched markup exactly', () => {
  const src = `<?xml version="1.0"?>\n<!-- c -->\n<svg ${NS} width='10' height="10">\n  <g id="a"><text x="1">A &amp; B</text><path d="M0 0"/></g>\n</svg>\n`;
  const { nodes, errors } = parseXml(src);
  assert.deepEqual(errors, []);
  assert.equal(serializeXml(nodes), src);
});

test('parseXml reports broken XML with line numbers', () => {
  const { errors } = parseXml(`<svg ${NS}>\n<g>\n<text>a & b</text>\n</svg>`);
  const msgs = errors.map((e) => `${e.line}:${e.message}`).join('\n');
  assert.match(msgs, /3:A bare “&”/);
  assert.match(msgs, /<g>.*not closed/);
  assert.ok(parseXml('<a x=1></a>').errors.some((e) => /quotes/.test(e.message)));
  assert.ok(parseXml('<a></a><b/>').errors.some((e) => /more than one root/.test(e.message)));
  assert.ok(parseXml('<a y="1" y="2"/>').errors.some((e) => /twice/.test(e.message)));
});

test('validateSvg accepts a clean file and lists fonts', () => {
  const r = validateSvg(`<svg ${NS} width="100" height="50"><text font-family="DejaVu Sans" style="font-family:Arial">x</text></svg>`);
  assert.equal(r.ok, true);
  assert.equal(r.info.width, '100');
  assert.ok(r.issues.some((i) => i.level === 'info' && /Liberation Sans/.test(i.message)));
});

test('validateSvg rejects scripts, handlers, foreign objects and external refs', () => {
  const r = validateSvg(`<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1 1">
    <script>alert(1)</script>
    <rect onclick="x()" width="1" height="1"/>
    <foreignObject/>
    <image xlink:href="https://example.org/a.png"/>
    <image href="data:image/png;base64,AAAA"/>
    <rect style="fill:url(http://x/y#p)"/>
    <rect fill="url(#ok)"/>
    <style>@import url(x.css);</style>
  </svg>`);
  assert.equal(r.ok, false);
  const codes = r.issues.filter((i) => i.level === 'error').map((i) => i.code);
  for (const c of ['forbidden', 'handler', 'external']) assert.ok(codes.includes(c), c);
  assert.equal(r.issues.filter((i) => i.code === 'external').length, 4);
});

test('validateSvg warns for unknown fonts, missing size and namespace', () => {
  const r = validateSvg('<svg><text font-family="Comic Sans MS, sans-serif">x</text></svg>');
  assert.ok(r.issues.some((i) => i.code === 'namespace' && i.level === 'error'));
  assert.ok(r.issues.some((i) => i.code === 'size' && i.level === 'warning'));
  assert.ok(r.issues.some((i) => i.code === 'font' && i.level === 'warning' && /Comic Sans MS/.test(i.message)));
});

const MULTI = `<svg ${NS} viewBox="0 0 100 100">
  <text id="t1" x="1" y="1">Hello <tspan>world</tspan></text>
  <switch>
    <text systemLanguage="de" y="2">Baum</text>
    <text y="2">Tree</text>
  </switch>
  <text> </text>
</svg>`;

test('svgTexts finds text units, parts and existing translations', () => {
  const r = svgTexts(MULTI);
  assert.deepEqual(r.languages, ['de']);
  assert.equal(r.units.length, 2);
  assert.deepEqual(r.units[0], { key: 0, id: 't1', parts: ['Hello', 'world'], langs: {} });
  assert.deepEqual(r.units[1].parts, ['Tree']);
  assert.deepEqual(r.units[1].langs, { de: ['Baum'] });
});

test('applyTranslations wraps plain text in switch and adds to existing switches', () => {
  const r = applyTranslations(MULTI, 'bn', { 0: ['হ্যালো', 'বিশ্ব'], 1: ['গাছ & পাতা'] });
  assert.equal(r.changed, 2);
  assert.equal(validateSvg(r.svg).ok, true);
  const again = svgTexts(r.svg);
  assert.deepEqual(again.languages, ['bn', 'de']);
  assert.deepEqual(again.units[0].langs.bn, ['হ্যালো', 'বিশ্ব']);
  assert.deepEqual(again.units[1].langs.bn, ['গাছ & পাতা']);
  assert.match(r.svg, /<switch>\s*<text id="t1-bn" x="1" y="1" systemLanguage="bn">হ্যালো <tspan>বিশ্ব<\/tspan><\/text>\s*<text id="t1"/);
  assert.match(r.svg, /গাছ &amp; পাতা/);
});

test('applyTranslations updates and removes a language', () => {
  const up = applyTranslations(MULTI, 'de', { 1: ['Bäume'] });
  assert.deepEqual(svgTexts(up.svg).units[1].langs.de, ['Bäume']);
  const rm = applyTranslations(MULTI, 'de', { 1: [''] });
  assert.deepEqual(svgTexts(rm.svg).languages, []);
  assert.throws(() => applyTranslations(MULTI, 'not a lang', {}), /language code/);
  assert.throws(() => applyTranslations('<svg>', 'de', {}), /not well-formed/);
});

test('langThumb adds the lang prefix to a thumbnail URL', () => {
  const u = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Map.svg/400px-Map.svg.png';
  assert.equal(langThumb(u, 'bn'), 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Map.svg/langbn-400px-Map.svg.png');
  assert.equal(langThumb(langThumb(u, 'bn'), 'de'), 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Map.svg/langde-400px-Map.svg.png');
});

test('svgFile reads image info with the local file prefix', async () => {
  stub = stubFetch({
    'https://bn.wikipedia.org/w/api.php': (p) => {
      assert.equal(p.get('titles'), 'ফাইল:Map.svg');
      assert.equal(p.get('iiurlwidth'), '300');
      return { query: { pages: [{ title: 'ফাইল:Map.svg', imagerepository: 'shared', imageinfo: [{ url: 'https://upload.wikimedia.org/x/Map.svg', thumburl: 'https://upload.wikimedia.org/t/300px-Map.svg.png', width: 600, height: 400, size: 1234, mime: 'image/svg+xml', sha1: 'abc' }] }] } };
    },
  });
  const f = await svgFile(bn, 'চিত্র:Map.svg', 300);
  assert.equal(f.name, 'Map.svg');
  assert.equal(f.shared, true);
  assert.equal(f.width, 600);
  assert.equal(f.sha1, 'abc');
});
