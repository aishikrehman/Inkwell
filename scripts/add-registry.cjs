const fs = require('fs');
const path = require('path');
const p = path.join(__dirname, '..', 'apps/web/src/lib/tools.ts');
const entries = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let s = fs.readFileSync(p, 'utf8');
const q = (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
for (const e of entries) {
  if (s.includes(`id: '${e.id}'`)) continue;
  const lines = Object.entries(e).map(([k, v]) => `    ${k}: ${Array.isArray(v) ? `[${v.map(q).join(', ')}]` : typeof v === 'boolean' ? v : q(v)},`);
  s = s.replace('];\n\nexport function toolById', `  {\n${lines.join('\n')}\n  },\n];\n\nexport function toolById`);
}
fs.writeFileSync(p, s);
const bn = path.join(__dirname, '..', 'packages/shared/i18n/bn.json');
const j = JSON.parse(fs.readFileSync(bn, 'utf8'));
const miss = [];
for (const e of entries) for (const t of [e.name, e.short, e.description, ...e.features]) if (!(t in j)) miss.push(t);
console.log(JSON.stringify(miss));
