import { register, transform } from '../tk';
import type { Ctx } from '../core/types';

function open(ctx: Ctx): void {
  const { ui, lib, msg, store } = ctx;
  const dlg = ctx.dialog(undefined, true);
  const find = ui.input(store.get('find', ''), msg('be-find'));
  const repl = ui.input(store.get('replace', ''), msg('be-replace'));
  const regex = ui.checkbox(msg('be-regex'), store.get('regex', false));
  const pack = ui.select([{ value: '', label: msg('be-own') }, ...lib.RULE_PACKS.map((p) => ({ value: p.id, label: p.name }))], '');
  const setup = () => {
    dlg.show(ui.field(msg('be-pack'), pack), ui.field(msg('be-find'), find), ui.field(msg('be-replace'), repl), regex.el);
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), () => {
      if (pack.value) { void transform(ctx, dlg, 'batchedit', { pack: pack.value }, setup); return; }
      if (!find.value) { dlg.error(msg('be-need')); return; }
      store.set('find', find.value);
      store.set('replace', repl.value);
      store.set('regex', regex.box.checked);
      const rule = { name: find.value.slice(0, 40), kind: regex.box.checked ? 'regex' : 'plain', find: find.value, replace: repl.value, flags: 'g' };
      void transform(ctx, dlg, 'batchedit', { rules: [rule] }, setup);
    }, 'primary'));
  };
  setup();
}

register('batchedit', { run: open, editor: open });
