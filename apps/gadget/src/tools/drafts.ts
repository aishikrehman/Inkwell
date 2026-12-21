import { post, register } from '../tk';
import type { Ctx } from '../core/types';

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, page, store } = ctx;
  const dlg = ctx.dialog();
  dlg.busy(msg('loading'));
  try {
    const site = await ctx.site();
    const space = lib.draftSpace(site);
    if (!space) throw new Error(msg('dr-nospace'));
    const [check] = await lib.checkDrafts(site, [page.title]);
    if (check.status !== 'ok') throw new Error(msg(`dr-status-${check.status}`));
    const reason = ui.input(store.get(`reason-${page.db}`, ''), msg('mv-reason'));
    const notify = ui.checkbox(msg('dr-notify', check.creator || '?'), !!check.creator);
    const heading = ui.input(store.get(`heading-${page.db}`, ''), msg('dr-heading'));
    const text = ui.textarea(store.get(`message-${page.db}`, ''), 4, msg('dr-message-placeholder'));
    const paint = () => {
      dlg.show(
        ui.h('p', { class: 'tk-move' }, ui.h('del', { text: check.title }), ' → ', ui.h('ins', { text: check.draft })),
        ui.field(msg('mv-reason'), reason),
        check.creator ? notify.el : null,
        check.creator ? ui.h('div', { class: 'tk-sub' }, ui.field(msg('dr-heading'), heading), ui.field(msg('dr-message'), text, msg('dr-message-help'))) : null,
      );
      dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('dr-go'), go, 'primary'));
    };
    const go = async () => {
      store.set(`reason-${page.db}`, reason.value);
      store.set(`heading-${page.db}`, heading.value);
      store.set(`message-${page.db}`, text.value);
      dlg.busy(msg('saving'));
      try {
        await post(ctx, { action: 'move', from: check.title, to: check.draft, reason: lib.withSuffix(reason.value), movetalk: true, watchlist: 'nochange' });
        if (notify.box.checked && check.creator && text.value.trim()) {
          const body = lib.fillDraftMessage(text.value.trim(), check.title, check.draft);
          await post(ctx, { action: 'edit', title: lib.userTalkTitle(site, check.creator), section: 'new', sectiontitle: lib.fillDraftMessage(heading.value.trim() || check.draft, check.title, check.draft), text: /~~~~/.test(body) ? body : `${body} ~~~~`, summary: lib.withSuffix('') });
        }
        ui.notify(msg('mv-done', check.draft), 'success');
        location.href = mw.util.getUrl(check.draft);
      } catch (e) {
        paint();
        dlg.error(e);
      }
    };
    paint();
  } catch (e) {
    dlg.show(ui.note(ui.errorText(e), 'warning'));
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
  }
}

register('drafts', { run: open });
