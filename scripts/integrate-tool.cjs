const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const [id, page, title, flag] = process.argv.slice(2);
const extra = flag === 'nochooser' ? ', chooser: false' : '';
const edit = (rel, fn) => { const p = path.join(root, rel); const s = fs.readFileSync(p, 'utf8'); const o = fn(s); if (o !== s) fs.writeFileSync(p, o); };
edit('packages/core/src/index.ts', (s) => s.includes(`'./${id}'`) ? s : s + `export * from './${id}';\n`);
edit('apps/api/src/app.ts', (s) => {
  if (s.includes(`./routes/${id}'`)) return s;
  s = s.replace("import kitcatRoutes from './routes/kitcat';", `import kitcatRoutes from './routes/kitcat';\nimport ${id}Routes from './routes/${id}';`);
  return s.replace('  await app.register(kitcatRoutes);', `  await app.register(kitcatRoutes);\n  await app.register(${id}Routes);`);
});
edit('apps/web/src/router.ts', (s) => {
  if (s.includes(`'/tool/${id}'`)) return s;
  const anchor = s.match(/^ *\{ path: '\/tool\/kitcat'.*$/m)[0];
  return s.replace(anchor, `${anchor}\n    { path: '/tool/${id}', name: '${id}', component: lazy('./pages/tools/${page}.vue'), meta: { title: '${title.replace(/'/g, "\\'")}', kind: 'tool'${extra} } },`);
});
edit('apps/api/src/edits.ts', (s) => s.includes(`'${id}'`) ? s : s.replace(/const TOOLS = new Set\(\[([^\]]*)\]\);/, (m, l) => `const TOOLS = new Set([${l}, '${id}']);`));
console.log('integrated', id);
