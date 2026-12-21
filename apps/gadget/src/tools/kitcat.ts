import { register, transform } from '../tk';
import type { Ctx } from '../core/types';

type Op = { op: 'add'; name: string; sortkey: string | null } | { op: 'remove'; name: string } | { op: 'rename'; from: string; to: string };

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, settings } = ctx;
  const { h } = ui;
  const dlg = ctx.dialog(undefined, true);
  dlg.busy(msg('loading'));
  let src;
  let cats;
  let site;
  try {
    src = await ctx.load();
    site = await ctx.site();
    cats = await lib.textCategories(site, src.text);
  } catch (e) {
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
    dlg.error(e);
    return;
  }
  const s = src;
  const target = site;
  const list = cats;
  const ops: Op[] = [];
  const tidy = ctx.store.get('tidy', { sort: false, removeRed: false });
  let defaultsort: string | null = list.defaultsort;

  const addBox = ui.input('', msg('kc-add-placeholder'));
  const sugId = `tk-cat-${Math.random().toString(36).slice(2)}`;
  addBox.setAttribute('list', sugId);
  addBox.setAttribute('autocomplete', 'off');
  const sug = h('datalist', { id: sugId });
  let timer = 0;
  addBox.addEventListener('input', () => {
    clearTimeout(timer);
    const q = addBox.value.trim();
    if (q.length < 2) return;
    timer = window.setTimeout(async () => {
      const found = await lib.suggestCategories(target, q, 12).catch(() => []);
      ui.clear(sug, found.map((c) => h('option', { value: c.name })));
    }, 250);
  });
  const add = () => {
    const raw = addBox.value.replace(/_/g, ' ').trim();
    const colon = raw.indexOf(':');
    const head = colon > 0 ? raw.slice(0, colon).trim().toLowerCase() : '';
    const name = (head && (head === list.prefix.toLowerCase() || head === 'category') ? raw.slice(colon + 1) : raw).trim();
    if (!name) return;
    ops.push({ op: 'add', name, sortkey: null });
    addBox.value = '';
    paint();
    addBox.focus();
  };
  addBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });

  const state = (name: string): 'removed' | string | null => {
    let cur: string | null = name;
    for (const o of ops) {
      if (o.op === 'remove' && o.name === cur) cur = 'removed';
      if (o.op === 'rename' && o.from === cur) cur = o.to;
    }
    return cur;
  };

  const paint = () => {
    const rows = list.categories.map((c) => {
      const now = state(c.name);
      const removed = now === 'removed';
      const renamed = !removed && now !== c.name;
      const badge = c.inTemplate ? h('span', { class: 'tk-badge', text: msg('kc-locked') })
        : c.exists === false ? h('span', { class: 'tk-badge tk-badge--red', text: msg('kc-red') })
          : c.redirect ? h('span', { class: 'tk-badge tk-badge--orange', text: `→ ${c.redirect.to}` }) : null;
      const actions = c.inTemplate ? [] : removed || renamed
        ? [ui.button(msg('undo'), () => { for (let i = ops.length - 1; i >= 0; i--) { const o = ops[i]; if ((o.op === 'remove' && o.name === c.name) || (o.op === 'rename' && o.from === c.name)) ops.splice(i, 1); } paint(); }, 'quiet')]
        : [
          ui.button('✎', () => { const to = window.prompt(msg('kc-rename'), c.redirect?.to || c.name); if (to && to.trim() && to.trim() !== c.name) { ops.push({ op: 'rename', from: c.name, to: to.trim() }); paint(); } }, 'quiet', msg('kc-rename')),
          ui.button('×', () => { ops.push({ op: 'remove', name: c.name }); paint(); }, 'quiet', msg('kc-remove')),
        ];
      return h('li', { class: `tk-cat${removed ? ' tk-cat--removed' : ''}` },
        h('span', { class: 'tk-cat__name' }, removed ? h('del', { text: c.name }) : renamed ? [h('del', { text: c.name }), ' → ', h('ins', { text: now! })] : c.name),
        badge, h('span', { class: 'tk-cat__actions' }, actions));
    });
    const added = ops.filter((o): o is Extract<Op, { op: 'add' }> => o.op === 'add').map((o) => h('li', { class: 'tk-cat tk-cat--new' },
      h('span', { class: 'tk-cat__name' }, h('ins', { text: o.name })), h('span', { class: 'tk-badge tk-badge--green', text: msg('kc-new') }),
      h('span', { class: 'tk-cat__actions' }, ui.button('×', () => { ops.splice(ops.indexOf(o), 1); paint(); }, 'quiet', msg('kc-remove')))));
    const ds = ui.input(defaultsort || '', msg('kc-defaultsort-placeholder'));
    ds.addEventListener('input', () => { defaultsort = ds.value.trim() || null; });
    dlg.show(
      h('ul', { class: 'tk-cats' }, rows, added, !rows.length && !added.length ? h('li', { class: 'tk-muted', text: msg('kc-none') }) : null),
      sug,
      ui.row(addBox, ui.button('+', add, 'normal', msg('kc-add'))),
      h('details', { class: 'tk-details' }, h('summary', { text: msg('kc-tidy') }),
        h('div', { class: 'tk-checks' },
          ui.checkbox(msg('kc-sort'), tidy.sort, (v) => { tidy.sort = v; }).el,
          ui.checkbox(msg('kc-remove-red'), tidy.removeRed, (v) => { tidy.removeRed = v; }).el),
        ui.field(list.defaultsortWord.replace(/:$/, ''), ds)),
    );
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), go, 'primary'));
  };

  const go = () => {
    ctx.store.set('tidy', tidy);
    const wantTidy = tidy.sort || tidy.removeRed || defaultsort !== list.defaultsort;
    const t = wantTidy ? { sort: tidy.sort, removeRed: tidy.removeRed, below: settings.belowCategories, ...(defaultsort !== list.defaultsort ? { defaultsort } : {}) } : undefined;
    if (!ops.length && !t) { dlg.error(msg('kc-nothing')); return; }
    void transform(ctx, dlg, 'kitcat', { ops, tidy: t }, paint, s);
  };

  paint();
}

function addCatLink(ctx: Ctx): void {
  const bar = document.querySelector('#catlinks .mw-normal-catlinks, #catlinks');
  if (!bar || bar.querySelector('.tk-catedit')) return;
  const a = ctx.ui.h('a', { href: '#', class: 'tk-catedit', text: `(± ${ctx.msg('kc-edit')})`, on: { click: (e: Event) => { e.preventDefault(); ctx.page.action === 'view' && void open(ctx); } } });
  const ul = bar.querySelector('ul');
  if (ul) ul.appendChild(ctx.ui.h('li', null, a));
  else bar.appendChild(a);
}

register('kitcat', {
  init(ctx) { if (ctx.page.action === 'view' && ctx.page.exists) addCatLink(ctx); },
  run: open,
  editor: open,
});
