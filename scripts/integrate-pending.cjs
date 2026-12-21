const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
const rel = (p) => path.join(root, p);
const edit = (p, fn) => { const s = fs.readFileSync(rel(p), 'utf8'); const o = fn(s); if (o !== s) fs.writeFileSync(rel(p), o); };
const q = (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const group = process.argv[2];
const spec = JSON.parse(fs.readFileSync(rel(`scripts/pending/${group}.json`), 'utf8'));
for (const r of spec.routes || []) {
  const base = path.basename(r.file, '.ts').replace(/[^a-zA-Z0-9]+(.)/g, (m, c) => c.toUpperCase());
  const name = `${base}Routes`;
  const from = './' + path.relative(rel('apps/api/src'), rel(r.file)).replace(/\\/g, '/').replace(/\.ts$/, '');
  edit('apps/api/src/app.ts', (s) => {
    if (s.includes(`from '${from}'`)) return s;
    const imp = r.export && r.export !== 'default' ? `import { ${r.export} as ${name} } from '${from}';` : `import ${name} from '${from}';`;
    s = s.replace("import kitcatRoutes from './routes/kitcat';", `import kitcatRoutes from './routes/kitcat';\n${imp}`);
    return s.replace('  await app.register(kitcatRoutes);', `  await app.register(kitcatRoutes);\n  await app.register(${name});`);
  });
}
for (const p of spec.pages || []) {
  edit('apps/web/src/router.ts', (s) => {
    const pth = p.path.replace(/(^|[^\\])\\?:(?=[A-Z])/g, '$1\\\\:');
    if (s.includes(`path: '${pth}'`)) return s;
    const anchor = s.match(/^ *\{ path: '\/tool\/kitcat'.*$/m)[0];
    const meta = [`title: ${q(p.title)}`, `kind: '${p.kind || 'tool'}'`];
    if (p.chooser === false) meta.push('chooser: false');
    if (p.bare) meta.push('bare: true');
    if (p.head === false) meta.push('head: false');
    return s.replace(anchor, `${anchor}\n    { path: '${pth}', name: '${p.name}', component: lazy('${p.component}'), meta: { ${meta.join(', ')} } },`);
  });
}
if ((spec.tools || []).length) {
  const tmp = rel(`scripts/.reg-${group}.json`);
  fs.writeFileSync(tmp, JSON.stringify(spec.tools));
  execFileSync('node', [rel('scripts/add-registry.cjs'), tmp], { stdio: 'ignore' });
  fs.unlinkSync(tmp);
}
for (const id of spec.editTools || []) {
  edit('apps/api/src/edits.ts', (s) => s.includes(`'${id}'`) ? s : s.replace(/const TOOLS = new Set\(\[([^\]]*)\]\);/, (m, l) => `const TOOLS = new Set([${l}, '${id}']);`));
}
console.log('integrated', group, (spec.routes || []).length, 'routes', (spec.pages || []).length, 'pages', (spec.tools || []).length, 'tools');
