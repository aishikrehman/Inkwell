import { confirmChanges, entityId, post, register } from '../tk';
import type { Ctx } from '../core/types';

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, page } = ctx;
  const { h } = ui;
  const id = entityId();
  const dlg = ctx.dialog(undefined, true);
  dlg.busy(msg('loading'));
  try {
    const wd = await ctx.foreign('wikidatawiki');
    const check = await lib.checkItem(id, page.userLang);
    const fixable = check.links.filter((l) => l.state === 'missing' || (l.state === 'redirect' && l.target));
    const picked = new Set(fixable.map((_, i) => i));
    const tone = (s: string) => (s === 'ok' ? 'green' : s === 'missing' || s === 'otheritem' || s === 'error' ? 'red' : 'orange');
    const paint = () => {
      dlg.show(
        h('ul', { class: 'tk-changes' }, check.links.map((l) => {
          const i = fixable.indexOf(l);
          const box = i >= 0 ? h('input', { type: 'checkbox', checked: picked.has(i), on: { change: (e: Event) => { if ((e.target as HTMLInputElement).checked) picked.add(i); else picked.delete(i); } } }) : null;
          return h('li', { class: 'tk-change' }, h('label', { class: 'tk-check' }, box,
            h('span', { class: `tk-badge tk-badge--${tone(l.state)}`, text: msg(`sl-${l.state}`) }),
            h('span', { class: 'tk-mono', text: l.site }), ' ', l.url ? ui.link(l.title, l.url) : l.title,
            l.target ? h('span', { class: 'tk-muted', text: ` → ${l.target}` }) : null));
        })),
      );
      dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'quiet'), fixable.length ? ui.button(msg('next'), next, 'primary') : null);
    };
    const next = () => {
      const chosen = fixable.filter((_, i) => picked.has(i));
      if (!chosen.length) return;
      confirmChanges(ctx, dlg, chosen.map((l) => ({ kind: 'sitelink', from: `${l.site}: ${l.title}`, to: l.state === 'redirect' ? l.target! : '' })), async () => {
        for (const l of chosen) await post(ctx, { action: 'wbsetsitelink', id, linksite: l.site, linktitle: l.state === 'redirect' ? l.target : undefined, summary: lib.withSuffix('') }, wd);
        ui.notify(msg('saved'), 'success');
        location.reload();
      }, paint);
    };
    paint();
  } catch (e) {
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
    dlg.error(e);
  }
}

register('sitelinks', { run: open });
