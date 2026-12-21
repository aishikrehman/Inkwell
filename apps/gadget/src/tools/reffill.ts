import { register, transform } from '../tk';
import type { Ctx } from '../core/types';

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg } = ctx;
  const { h } = ui;
  const dlg = ctx.dialog(undefined, true);
  dlg.busy(msg('rf-looking'));
  try {
    const src = await ctx.load();
    const site = await ctx.site();
    const templates = await lib.citeTemplatesFor(site);
    const today = new Date().toISOString().slice(0, 10);
    const refs = await lib.proposeRefs(site, src.text, templates, { accessDate: today, max: 50 });
    const usable = refs.filter((r) => r.replacement);
    if (!refs.length) {
      dlg.show(ui.note(msg('rf-none'), 'success'));
      dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
      return;
    }
    const picked = new Set(usable.map((_, i) => i));
    const paint = () => {
      dlg.show(
        h('ul', { class: 'tk-changes' }, usable.map((r, i) => {
          const box = h('input', { type: 'checkbox', checked: picked.has(i), on: { change: () => { if (box.checked) picked.add(i); else picked.delete(i); } } });
          return h('li', { class: 'tk-change' }, h('label', { class: 'tk-check' }, box,
            h('span', { class: 'tk-change__text' }, h('strong', { text: r.title || r.url }), h('div', { class: 'tk-muted tk-mono', text: r.url }))));
        })),
        ...refs.filter((r) => !r.replacement).map((r) => ui.note(`${r.url}: ${r.error || msg('rf-failed')}`, 'warning')),
      );
      dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), usable.length ? ui.button(msg('next'), () => {
        const picks = usable.filter((_, i) => picked.has(i)).map((r) => ({ raw: r.raw, replacement: r.replacement! }));
        if (picks.length) void transform(ctx, dlg, 'reffill', { picks }, paint, src);
      }, 'primary') : null);
    };
    paint();
  } catch (e) {
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
    dlg.error(e);
  }
}

register('reffill', { run: open, editor: open });
