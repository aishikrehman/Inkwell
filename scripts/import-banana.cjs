const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DICTS = path.join(ROOT, 'packages', 'shared', 'i18n');
const BANANA = path.join(ROOT, 'i18n', 'banana');
const KEYS = path.join(ROOT, 'i18n', 'keys.json');
const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const keepLocal = process.argv.includes('--keep-local');

if (!fs.existsSync(KEYS)) {
  console.error('i18n/keys.json is missing. Run scripts/export-banana.cjs first.');
  process.exit(1);
}
const keys = JSON.parse(fs.readFileSync(KEYS, 'utf8'));
const paramsOf = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
const fromBanana = (msg, params) => msg.replace(/\$(\d+)/g, (m, n) => (params[n - 1] ? `{${params[n - 1]}}` : m));

const langs = fs.readdirSync(BANANA)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.slice(0, -5))
  .filter((code) => code !== 'en' && code !== 'qqq' && /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(code) && (!only.length || only.includes(code)));

for (const code of langs) {
  const src = JSON.parse(fs.readFileSync(path.join(BANANA, `${code}.json`), 'utf8'));
  const file = path.join(DICTS, `${code}.json`);
  const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const next = { ...old };
  let added = 0;
  let changed = 0;
  let unknown = 0;
  for (const [key, msg] of Object.entries(src)) {
    if (key === '@metadata' || typeof msg !== 'string') continue;
    const english = keys[key];
    if (english === undefined) { unknown++; continue; }
    const text = fromBanana(msg, paramsOf(english));
    if (!(english in old)) added++;
    else if (old[english] !== text) {
      if (keepLocal) continue;
      changed++;
    }
    next[english] = text;
  }
  const out = {};
  for (const k of Object.keys(next).sort()) out[k] = next[k];
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
  console.log(`${code}: ${added} added, ${changed} changed${unknown ? `, ${unknown} unknown keys skipped` : ''}`);
}
if (!langs.length) console.log('No translations found in i18n/banana.');
