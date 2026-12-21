import { entityId, post, register } from '../tk';
import type { Ctx } from '../core/types';

function open(ctx: Ctx): void {
  const { ui, lib, msg, page } = ctx;
  const { h } = ui;
  const here = entityId();
  const dlg = ctx.dialog(undefined, true);
  const other = ui.input('', 'Q…');
  const setup = () => {
    dlg.show(ui.field(msg('wm-other'), other));
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), check, 'primary'));
  };
  const check = async () => {
    const b = lib.normQid(other.value);
    if (!b || b === here) { dlg.error(msg('wm-need')); return; }
    dlg.busy(msg('loading'));
    try {
      const c = await lib.checkMerge(here, b, page.userLang);
      let keep = c.keep;
      const ignoreDescriptions = ui.checkbox(msg('wm-ignore-desc'), false);
      const ignoreSitelinks = ui.checkbox(msg('wm-ignore-sl'), false);
      const card = (v: typeof c.a) => h('div', { class: 'tk-card' }, h('strong', { text: v.id }), ' ', v.labels[page.userLang] || v.labels.en || '',
        h('div', { class: 'tk-muted', text: msg('wm-stats', v.statements, Object.keys(v.sitelinks).length) }));
      const keepSel = ui.select([c.a.id, c.b.id].map((q) => ({ value: q, label: msg('wm-keep', q) })), keep);
      keepSel.addEventListener('change', () => { keep = keepSel.value; });
      dlg.show(
        h('div', { class: 'tk-grid2' }, card(c.a), card(c.b)),
        ...c.problems.map((p) => ui.note(msg(`wm-problem-${p}`) === `wm-problem-${p}` ? p : msg(`wm-problem-${p}`), 'warning')),
        c.sitelinkConflicts.length ? ignoreSitelinks.el : null,
        c.descriptionConflicts.length ? ignoreDescriptions.el : null,
        ui.field(msg('wm-keep-label'), keepSel),
      );
      dlg.buttons(ui.button(msg('back'), setup), ui.button(msg('wm-go'), async () => {
        const opts = { ignoreDescriptions: ignoreDescriptions.box.checked, ignoreSitelinks: ignoreSitelinks.box.checked };
        const block = lib.blocking(c, opts);
        if (block.length) { dlg.error(block.map((p) => msg(`wm-problem-${p}`)).join('; ')); return; }
        const from = keep === c.a.id ? c.b.id : c.a.id;
        dlg.busy(msg('saving'));
        try {
          const wd = await ctx.foreign('wikidatawiki');
          const d = await post(ctx, { action: 'wbmergeitems', fromid: from, toid: keep, ignoreconflicts: lib.ignoreList(opts), summary: lib.withSuffix('') }, wd);
          if (!d.redirected) await post(ctx, { action: 'wbcreateredirect', from, to: keep, summary: lib.withSuffix('') }, wd).catch(() => null);
          ui.notify(msg('wm-done', from, keep), 'success');
          location.href = mw.util.getUrl(keep);
        } catch (e) {
          setup();
          dlg.error(e);
        }
      }, 'destructive'));
    } catch (e) {
      setup();
      dlg.error(e);
    }
  };
  setup();
}

register('wdmerge', { run: open });
