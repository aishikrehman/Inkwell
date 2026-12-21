import { readOrEmpty, register } from '../tk';
import type { Ctx } from '../core/types';

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, page, store, settings } = ctx;
  const { h } = ui;
  const user = page.title.replace(/^[^:]*:/, '').split('/')[0];
  const dlg = ctx.dialog();
  const saved = store.get<string>(`template-${page.db}`, '');
  const choices = settings.welcomeTemplates;
  const pick = choices.length ? ui.select(choices.map((t) => ({ value: t, label: t })), choices.includes(saved) ? saved : choices[0]) : null;
  const own = ui.textarea(choices.length ? '' : saved, 3, '{{subst:…}}');
  const heading = ui.input(store.get(`heading-${page.db}`, ''), msg('wl-heading'));
  const preview = h('div', { class: 'tk-preview' });
  const text = () => lib.welcomeText(own.value.trim() || (pick ? `{{subst:${pick.value}|$username}}` : ''), user, { signature: true });
  const showPreview = async () => {
    const t = text();
    if (!t.trim()) { ui.clear(preview); return; }
    ui.clear(preview, ui.spinner(msg('loading')));
    try {
      const d = await new Promise<any>((res, rej) => ctx.api.post({ action: 'parse', text: t, title: page.title, pst: true, prop: 'text', disableeditsection: true, formatversion: 2 }).then(res, (c: string) => rej(new Error(c))));
      preview.innerHTML = d.parse.text;
    } catch (e) {
      ui.clear(preview, ui.note(ui.errorText(e), 'warning'));
    }
  };
  const setup = () => {
    dlg.show(pick ? ui.field(msg('wl-template'), pick) : null, ui.field(msg(pick ? 'wl-own-optional' : 'wl-own'), own, msg('wl-own-help')), ui.field(msg('wl-heading'), heading), preview);
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('wl-preview'), showPreview), ui.button(msg('next'), next, 'primary'));
  };
  const next = async () => {
    const t = text();
    if (!t.trim()) { dlg.error(msg('wl-need')); return; }
    store.set(`template-${page.db}`, pick && !own.value.trim() ? pick.value : own.value.trim());
    store.set(`heading-${page.db}`, heading.value);
    dlg.busy(msg('loading'));
    try {
      const src = await readOrEmpty(ctx, page.title);
      const section = heading.value.trim() ? `== ${heading.value.trim()} ==\n${t}` : t;
      const out = src.text.trim() ? `${src.text.replace(/\s+$/, '')}\n\n${section}\n` : `${section}\n`;
      ctx.review(dlg, src, { text: out, summary: lib.withSuffix(heading.value.trim()) }, { back: setup });
    } catch (e) {
      setup();
      dlg.error(e);
    }
  };
  setup();
  if (pick) void showPreview();
}

register('welcome', { run: open });
