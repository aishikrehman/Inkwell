import { register, transform } from '../tk';
import type { Ctx } from '../core/types';

type TagSet = import('../lib').TagSet;

async function tagSet(ctx: Ctx): Promise<TagSet> {
  const key = `set-${ctx.page.db}`;
  const cached = ctx.store.get<{ at: number; set: TagSet } | null>(key, null);
  let set: TagSet;
  if (cached && Date.now() - cached.at < 24 * 3600 * 1000) set = cached.set;
  else {
    set = (await ctx.lib.findTagTemplates(await ctx.siteOf('enwiki'), await ctx.site())).set;
    ctx.store.set(key, { at: Date.now(), set });
  }
  const extra = ctx.settings.stubTemplates.filter((n) => !set.tags.some((t) => t.name === n)).map((n) => ({ key: `stub:${n}`, label: n, name: n, dated: false, params: '' }));
  return { ...set, tags: [...set.tags, ...extra] };
}

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg } = ctx;
  const { h } = ui;
  const dlg = ctx.dialog(undefined, true);
  dlg.busy(msg('loading'));
  try {
    const [src, site, set] = await Promise.all([ctx.load(), ctx.site(), tagSet(ctx)]);
    if (!set.tags.length) throw new Error(msg('tg-noset'));
    const aliases = await lib.tagAliasesFor(site, set);
    const present = new Set(lib.readTags(site, src.text, set, aliases).map((p) => p.key).filter((k): k is string => !!k));
    const want = new Set(present);
    const date = ui.input(new Date().toLocaleString(ctx.page.contentLang, { month: 'long', year: 'numeric' }));
    const group = ui.checkbox(msg('tg-group'), true);
    const paint = () => {
      dlg.show(
        h('div', { class: 'tk-grid' }, set.tags.map((t) => {
          const c = ui.checkbox(t.name, want.has(t.key), (v) => { if (v) want.add(t.key); else want.delete(t.key); });
          if (present.has(t.key)) c.el.classList.add('tk-check--on');
          return c.el;
        })),
        set.multiple ? group.el : null,
        ui.field(msg('tg-date'), date),
      );
      dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), () => {
        const add = [...want].filter((k) => !present.has(k));
        const remove = [...present].filter((k) => !want.has(k));
        if (!add.length && !remove.length) { dlg.error(msg('tg-nothing')); return; }
        void transform(ctx, dlg, 'tagger', { set, add, remove, date: date.value, group: group.box.checked }, paint, src);
      }, 'primary'));
    };
    paint();
  } catch (e) {
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
    dlg.error(e);
  }
}

register('tagger', { run: open, editor: open });
