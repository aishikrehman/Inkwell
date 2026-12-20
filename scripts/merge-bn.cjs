const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'packages', 'shared', 'i18n');
const main = path.join(dir, 'bn.json');
const partsDir = path.join(dir, 'parts');
const j = JSON.parse(fs.readFileSync(main, 'utf8'));
let added = 0;
if (fs.existsSync(partsDir)) {
  for (const f of fs.readdirSync(partsDir).filter((x) => x.endsWith('.json'))) {
    const part = JSON.parse(fs.readFileSync(path.join(partsDir, f), 'utf8'));
    for (const [k, v] of Object.entries(part)) if (!(k in j) && typeof v === 'string') { j[k] = v; added++; }
  }
}
const out = {};
for (const k of Object.keys(j).sort()) out[k] = j[k];
fs.writeFileSync(main, JSON.stringify(out, null, 2) + '\n');
console.log(`added ${added}`);
