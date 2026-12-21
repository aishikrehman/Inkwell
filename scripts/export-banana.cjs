const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DICTS = path.join(ROOT, 'packages', 'shared', 'i18n');
const OUT = path.join(ROOT, 'i18n', 'banana');
const KEYS = path.join(ROOT, 'i18n', 'keys.json');
const PREFIX = 'inkwell-';
const SCAN = ['apps/web/src', 'packages/shared/src', 'packages/core/src', 'apps/api/src', 'apps/worker/src'];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'dist' && e.name !== 'test') walk(p, out); }
    else if (/\.(vue|ts|cts|mts|js|cjs)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

const unescape = (s, q) => s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (m, c) => {
  if (c[0] === 'u') return String.fromCodePoint(parseInt(c.replace(/[u{}]/g, ''), 16));
  if (c[0] === 'x' && c.length === 3) return String.fromCharCode(parseInt(c.slice(1), 16));
  return { n: '\n', t: '\t', r: '\r', '\\': '\\' }[c] ?? c;
});

const files = SCAN.flatMap((d) => walk(path.join(ROOT, d))).map((f) => ({ rel: path.relative(ROOT, f).replace(/\\/g, '/'), text: fs.readFileSync(f, 'utf8') }));
const T_CALL = /(?<![\w$.])t\(\s*(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1\s*[,)]/g;

const used = new Map();
for (const f of files) {
  if (!f.rel.startsWith('apps/web/')) continue;
  for (const m of f.text.matchAll(T_CALL)) {
    if (m[1] === '`' && m[2].includes('${')) continue;
    const text = unescape(m[2], m[1]);
    if (!text.trim()) continue;
    if (!used.has(text)) used.set(text, new Set());
    used.get(text).add(f.rel);
  }
}

const bn = JSON.parse(fs.readFileSync(path.join(DICTS, 'bn.json'), 'utf8'));
const messages = [...new Set([...used.keys(), ...Object.keys(bn)])].sort((a, b) => a.localeCompare(b, 'en'));

const quoted = (s) => [`'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`, JSON.stringify(s)];
function foundIn(text) {
  if (used.has(text)) return { files: [...used.get(text)].sort(), direct: true };
  const forms = quoted(text);
  return { files: files.filter((f) => forms.some((q) => f.text.includes(q))).map((f) => f.rel).sort(), direct: false };
}

const paramsOf = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
const toBanana = (text, params) => text.replace(/\{(\w+)\}/g, (m, k) => (params.includes(k) ? `$${params.indexOf(k) + 1}` : m));

function keyOf(text) {
  const slug = text.replace(/\{(\w+)\}/g, ' $1 ').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 6).join('-').slice(0, 40).replace(/-+$/, '');
  const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 6);
  return `${PREFIX}${slug ? `${slug}-` : ''}${hash}`;
}

function meta(file) {
  try {
    const old = JSON.parse(fs.readFileSync(file, 'utf8'))['@metadata'];
    if (old && typeof old === 'object') return old;
  } catch {}
  return { authors: [] };
}

const en = { '@metadata': meta(path.join(OUT, 'en.json')) };
const qqq = { '@metadata': meta(path.join(OUT, 'qqq.json')) };
const bnOut = { '@metadata': meta(path.join(OUT, 'bn.json')) };
const keys = {};
const seen = new Map();

for (const text of messages) {
  const key = keyOf(text);
  if (seen.has(key)) throw new Error(`Key clash: ${key} for ${JSON.stringify(text)} and ${JSON.stringify(seen.get(key))}`);
  seen.set(key, text);
  const params = paramsOf(text);
  keys[key] = text;
  en[key] = toBanana(text, params);
  const where = foundIn(text);
  const lines = [];
  if (where.files.length) lines.push(`${where.direct ? 'Used in' : 'Text from'}: ${where.files.join(', ')}.`);
  if (!where.direct) lines.push(!where.files.some((f) => f.startsWith('apps/web/')) ? 'A server message (error or status) shown in the interface.' : 'Shown through a variable (tool list, menu or option label).');
  if (/^[A-Z][a-z]+( [a-z]+)?$/.test(text) && text.length < 20) lines.push('A short label, button or heading.');
  if (params.length) lines.push(`Parameters:\n${params.map((p, n) => `* $${n + 1} - ${p}`).join('\n')}`);
  qqq[key] = lines.join('\n') || 'Interface message.';
  if (typeof bn[text] === 'string') bnOut[key] = toBanana(bn[text], params);
}

fs.mkdirSync(OUT, { recursive: true });
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, '\t') + '\n');
write(path.join(OUT, 'en.json'), en);
write(path.join(OUT, 'qqq.json'), qqq);
write(path.join(OUT, 'bn.json'), bnOut);
fs.writeFileSync(KEYS, JSON.stringify(keys, null, 2) + '\n');
console.log(`${messages.length} messages (${used.size} from t() calls), ${Object.keys(bnOut).length - 1} in Bangla`);
