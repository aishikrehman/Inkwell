import { entityId, post, register } from '../tk';
import type { Ctx } from '../core/types';

function open(ctx: Ctx): void {
  const { ui, lib, msg } = ctx;
  const { h } = ui;
  const id = entityId();
  const dlg = ctx.dialog(undefined, true);
  const box = ui.textarea(`${id}\tP31\tQ5\n`, 8);
  box.classList.add('tk-mono');
  const setup = () => {
    dlg.show(ui.field(msg('bs-commands'), box, msg('bs-help')), ui.link(msg('bs-more'), ctx.siteUrl('/tool/batchstatements')));
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), check, 'primary'));
  };
  const check = async () => {
    dlg.busy(msg('loading'));
    try {
      const r = await lib.planSingle(box.value);
      if (r.groups > 1) throw new Error(msg('bs-one'));
      if (r.errors.length) throw new Error(r.errors.map((e) => `${e.line}: ${e.message}`).join('; '));
      const plan = r.plan;
      if (!plan || plan.create || (plan.id && plan.id !== id)) throw new Error(msg('bs-one'));
      const tone = (s: string) => (s === 'new' || s === 'update' ? 'green' : s === 'remove' ? 'red' : s === 'error' ? 'red' : 'orange');
      dlg.show(h('ul', { class: 'tk-changes' }, plan.rows.map((row) => h('li', { class: 'tk-change' },
        h('span', { class: `tk-badge tk-badge--${tone(row.status)}`, text: msg(`bs-${row.status}`) }), h('span', { class: 'tk-mono', text: row.v1 }),
        row.message ? h('span', { class: 'tk-muted', text: ` ${row.message}` }) : null))));
      dlg.buttons(ui.button(msg('back'), setup), plan.changes ? ui.button(msg('save'), async () => {
        dlg.busy(msg('saving'));
        try {
          const wd = await ctx.foreign('wikidatawiki');
          await post(ctx, { action: 'wbeditentity', id, data: JSON.stringify(plan.data), baserevid: plan.revid || undefined, summary: lib.bsSummary(plan.changes, '', plan.comments) }, wd);
          ui.notify(msg('saved'), 'success');
          location.reload();
        } catch (e) {
          setup();
          dlg.error(e);
        }
      }, 'primary') : null);
    } catch (e) {
      setup();
      dlg.error(e);
    }
  };
  setup();
}

register('batchstatements', { run: open });
