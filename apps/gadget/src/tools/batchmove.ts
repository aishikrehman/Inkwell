import { post, register, rights } from '../tk';
import type { Ctx } from '../core/types';

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, page } = ctx;
  const dlg = ctx.dialog();
  dlg.busy(msg('loading'));
  const can = await rights();
  if (!can.includes('move')) {
    dlg.show(ui.note(msg('mv-noright'), 'warning'));
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
    return;
  }
  const to = ui.input(page.title, msg('mv-to'));
  const reason = ui.input('', msg('mv-reason'));
  const talk = ui.checkbox(msg('mv-talk'), true);
  const subpages = ui.checkbox(msg('mv-subpages'), false);
  const noredirect = ui.checkbox(msg('mv-noredirect'), false);
  const setup = () => {
    dlg.show(ui.field(msg('mv-to'), to), ui.field(msg('mv-reason'), reason), ui.h('div', { class: 'tk-checks' }, talk.el, can.includes('move-subpages') ? subpages.el : null, can.includes('suppressredirect') ? noredirect.el : null));
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), check, 'primary'));
  };
  const check = async () => {
    const target = to.value.trim();
    if (!target || target === page.title) { dlg.error(msg('mv-need')); return; }
    dlg.busy(msg('loading'));
    try {
      const [row] = await lib.checkMoves(await ctx.site(), [{ from: page.title, to: target }]);
      if (!lib.canMoveStatus(row.status)) { setup(); dlg.error(msg(`mv-status-${row.status}`)); return; }
      dlg.show(ui.h('p', { class: 'tk-move' }, ui.h('del', { text: row.from }), ' → ', ui.h('ins', { text: row.to })), reason.value ? ui.h('p', { class: 'tk-muted', text: reason.value }) : null);
      dlg.buttons(ui.button(msg('back'), setup), ui.button(msg('mv-go'), () => go(row.to), 'primary'));
    } catch (e) {
      setup();
      dlg.error(e);
    }
  };
  const go = async (target: string) => {
    dlg.busy(msg('saving'));
    try {
      const d = await post(ctx, {
        action: 'move', from: page.title, to: target, reason: lib.withSuffix(reason.value),
        movetalk: talk.box.checked || undefined, movesubpages: subpages.box.checked || undefined, noredirect: noredirect.box.checked || undefined, watchlist: 'nochange',
      });
      ui.notify(msg('mv-done', d.move?.to || target), 'success');
      location.href = mw.util.getUrl(d.move?.to || target);
    } catch (e) {
      setup();
      dlg.error(e);
    }
  };
  setup();
}

register('batchmove', { run: open });
