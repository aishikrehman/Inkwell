import { register, transform } from '../tk';
import type { Ctx } from '../core/types';

async function bypass(ctx: Ctx): Promise<void> {
  const dlg = ctx.dialog(ctx.msg('rd-bypass'), true);
  await transform(ctx, dlg, 'redirects', {});
}

async function onRedirect(ctx: Ctx): Promise<void> {
  const { ui, lib, msg } = ctx;
  const dlg = ctx.dialog(undefined, true);
  dlg.busy(msg('loading'));
  try {
    const src = await ctx.load();
    const site = await ctx.site();
    const [row] = await lib.resolveRedirects(site, [ctx.page.title]);
    const status: string = row.status;
    const final = row.target || row.final;
    if (status === 'fix' && final) {
      const text = lib.retargetText(src.text, final);
      ctx.review(dlg, src, { text, summary: lib.withSuffix(`→ [[${final}]]`), changes: [{ kind: 'redirect', from: lib.redirectTargetOf(src.text) || '', to: final }] });
      return;
    }
    dlg.show(ui.note(msg(`rd-status-${status}`) === `rd-status-${status}` ? msg('nochanges') : msg(`rd-status-${status}`), status === 'broken' || status === 'loop' ? 'warning' : 'success'));
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
  } catch (e) {
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
    dlg.error(e);
  }
}

register('redirects', {
  run: (ctx) => (ctx.page.isRedirect ? onRedirect(ctx) : bypass(ctx)),
  editor: bypass,
});
