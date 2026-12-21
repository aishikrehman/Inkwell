import { register, transform } from '../tk';
import type { Ctx } from '../core/types';

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg } = ctx;
  const { h } = ui;
  const dlg = ctx.dialog(undefined, true);
  dlg.busy(msg('db-looking'));
  try {
    const src = await ctx.load();
    const site = await ctx.site();
    const found = await lib.textDisambigLinks(site, src.text);
    if (!found.links.length) {
      dlg.show(ui.note(msg('db-none'), 'success'));
      dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
      return;
    }
    const opts = new Map<string, { target: string; description: string }[]>();
    await Promise.all(found.dabs.slice(0, 30).map(async (d) => {
      const r = await lib.disambigOptions(site, d).catch(() => null);
      opts.set(d, (r?.options || []).filter((o) => !o.missing && !o.disambig).map((o) => ({ target: o.target, description: o.description })));
    }));
    const choice = new Map<number, { action: 'keep' | 'unlink' | 'retarget'; to?: string }>();
    const paint = () => {
      dlg.show(h('ol', { class: 'tk-dabs' }, found.links.map((l, i) => {
        const list = opts.get(l.dab!) || [];
        const sel = ui.select([
          { value: '@keep', label: msg('db-keep') },
          { value: '@unlink', label: msg('db-unlink') },
          ...list.map((o) => ({ value: o.target, label: o.description ? `${o.target} — ${o.description.slice(0, 80)}` : o.target })),
          { value: '@other', label: msg('db-other') },
        ], (() => { const c = choice.get(i); return !c || c.action === 'keep' ? '@keep' : c.action === 'unlink' ? '@unlink' : list.some((o) => o.target === c.to) ? c.to! : '@other'; })());
        const other = ui.input(choice.get(i)?.action === 'retarget' ? choice.get(i)!.to || '' : '', msg('db-other'));
        other.hidden = sel.value !== '@other';
        sel.addEventListener('change', () => {
          other.hidden = sel.value !== '@other';
          if (sel.value === '@keep') choice.delete(i);
          else if (sel.value === '@unlink') choice.set(i, { action: 'unlink' });
          else if (sel.value !== '@other') choice.set(i, { action: 'retarget', to: sel.value });
        });
        other.addEventListener('input', () => { if (other.value.trim()) choice.set(i, { action: 'retarget', to: other.value.trim() }); else choice.delete(i); });
        return h('li', { class: 'tk-dab' },
          h('div', { class: 'tk-dab__ctx' }, h('span', { class: 'tk-muted', text: `…${l.before.slice(-60)}` }), h('mark', { text: l.label || l.target }), h('span', { class: 'tk-muted', text: `${l.after.slice(0, 60)}…` })),
          h('div', { class: 'tk-muted', text: `→ ${l.dab}` }), sel, other);
      })));
      dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), () => {
        const choices = found.links.flatMap((l, i) => { const c = choice.get(i); return c ? [{ start: l.start, end: l.end, raw: l.raw, ...c }] : []; });
        if (!choices.length) { dlg.error(msg('db-nothing')); return; }
        void transform(ctx, dlg, 'disambig', { choices }, paint, src);
      }, 'primary'));
    };
    paint();
  } catch (e) {
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
    dlg.error(e);
  }
}

register('disambig', { run: open, editor: open });
