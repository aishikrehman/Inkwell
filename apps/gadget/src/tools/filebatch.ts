import { register } from '../tk';
import type { Ctx } from '../core/types';

type FileAction = import('../lib').FileAction;

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg } = ctx;
  const dlg = ctx.dialog(undefined, true);
  const kind = ui.select(['addcat', 'removecat', 'template', 'replace'].map((k) => ({ value: k, label: msg(`fb-${k}`) })), ctx.store.get('kind', 'addcat'));
  const a = ui.input('');
  const b = ui.input('');
  const regex = ui.checkbox(msg('be-regex'), false);
  const setup = () => {
    const k = kind.value;
    a.placeholder = k === 'template' ? '{{…}}' : k === 'replace' ? msg('be-find') : msg('fb-cats');
    b.placeholder = msg('be-replace');
    dlg.show(ui.field(msg('fb-action'), kind), ui.field(a.placeholder, a), k === 'replace' ? [ui.field(msg('be-replace'), b), regex.el] : null);
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), next, 'primary'));
  };
  kind.addEventListener('change', setup);
  const next = async () => {
    const k = kind.value;
    const v = a.value.trim();
    if (!v) { dlg.error(msg('fb-need')); return; }
    ctx.store.set('kind', k);
    const names = v.split(/[|\n]/).map((x) => x.trim()).filter(Boolean);
    const action: FileAction = k === 'addcat' ? { type: 'addcat', names } : k === 'removecat' ? { type: 'removecat', names }
      : k === 'template' ? { type: 'template', text: v, mode: 'add', replaces: [], position: 'top' }
        : { type: 'replace', find: a.value, replace: b.value, regex: regex.box.checked, flags: 'g' };
    dlg.busy(msg('working'));
    try {
      const src = await ctx.load();
      const site = await ctx.site();
      const r = lib.applyFileActions(site, src.text, [action], await lib.planContext(site, [action]));
      ctx.review(dlg, src, { text: r.text, summary: lib.toolSummary(site.lang, k === 'addcat' ? { catsAdded: names.length } : k === 'removecat' ? { catsRemoved: names.length } : {}), notes: r.notes }, { back: setup });
    } catch (e) {
      setup();
      dlg.error(e);
    }
  };
  setup();
}

register('filebatch', { run: open });
