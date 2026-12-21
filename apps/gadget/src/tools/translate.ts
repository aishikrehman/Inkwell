import { register, transform } from '../tk';
import type { Ctx } from '../core/types';

function open(ctx: Ctx): void {
  const { ui, msg, store } = ctx;
  const dlg = ctx.dialog();
  const from = ui.input(store.get('from', ''), 'en');
  const engine = ui.select([{ value: 'mint', label: 'MinT' }, { value: 'google', label: 'Google' }], store.get('engine', 'mint'));
  const setup = () => {
    dlg.show(ui.field(msg('tr-from'), from), ui.field(msg('im-engine'), engine), ui.note(msg('tr-privacy'), 'notice'));
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('tr-go'), () => {
      const f = from.value.trim();
      if (!/^[a-z][a-z-]{1,15}$/i.test(f)) { dlg.error(msg('tr-need')); return; }
      store.set('from', f);
      store.set('engine', engine.value);
      void transform(ctx, dlg, 'translate', { from: f, to: ctx.page.contentLang, engine: engine.value }, setup);
    }, 'primary'));
  };
  setup();
}

register('translate', { editor: open });
