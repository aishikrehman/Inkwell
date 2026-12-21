import { register, transform } from '../tk';
import type { Ctx } from '../core/types';

function inEditor(ctx: Ctx): void {
  const { ui, msg } = ctx;
  const dlg = ctx.dialog();
  const from = ui.input(ctx.store.get('from', ''), msg('fu-from'));
  const to = ui.input('', msg('fu-to'));
  const setup = () => {
    dlg.show(ui.field(msg('fu-from'), from), ui.field(msg('fu-to'), to));
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), () => {
      if (!from.value.trim() || !to.value.trim()) { dlg.error(msg('fu-need')); return; }
      ctx.store.set('from', from.value.trim());
      void transform(ctx, dlg, 'fileusage', { from: from.value.trim(), to: to.value.trim() }, setup);
    }, 'primary'));
  };
  setup();
}

async function onFile(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, page } = ctx;
  const { h } = ui;
  const dlg = ctx.dialog(undefined, true);
  dlg.busy(msg('loading'));
  try {
    const site = await ctx.site();
    const usage = await lib.localUsage(site, page.title, 500);
    const to = ui.input('', msg('fu-to'));
    dlg.show(
      h('p', null, h('strong', { text: msg('fu-count', usage.pages.length) }), usage.truncated ? '+' : ''),
      h('ul', { class: 'tk-list' }, usage.pages.slice(0, 50).map((p) => h('li', null, ui.link(p.title, mw.util.getUrl(p.title))))),
      ui.field(msg('fu-to'), to),
      ui.note(msg('batch-on-site'), 'notice'),
    );
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'quiet'), ui.button(msg('open-on-site'), () => {
      window.open(ctx.siteUrl('/tool/fileusage', { wiki: page.db, from: page.title, to: to.value.trim() }), '_blank', 'noopener');
    }, 'primary'));
  } catch (e) {
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
    dlg.error(e);
  }
}

register('fileusage', { run: onFile, editor: inEditor });
