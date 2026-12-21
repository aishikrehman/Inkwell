import { gadget, queue } from './core/names';
import type { Ctx, Source, ToolDef } from './core/types';
import type { Dialog } from './core/ui';

export function register(id: string, def: ToolDef): void {
  const g = gadget();
  if (g) g.register(id, def);
  else queue().push([id, def]);
}

export async function transform(ctx: Ctx, dlg: Dialog, id: string, options: Record<string, unknown>, back?: () => void, src?: Source, extra?: { source?: string }): Promise<void> {
  dlg.busy(ctx.msg('working'));
  try {
    const s = src || (await ctx.load());
    const [target, source] = await Promise.all([ctx.site(), extra?.source ? ctx.siteOf(extra.source) : Promise.resolve(null)]);
    const r = await ctx.lib.runTransform(id as Parameters<Ctx['lib']['runTransform']>[0], { target, source, title: s.title }, s.text, options);
    ctx.review(dlg, s, r, { back });
  } catch (e) {
    if (back) back();
    else dlg.buttons(ctx.ui.button(ctx.msg('close'), () => dlg.close(), 'primary'));
    dlg.error(e);
  }
}

export function post(ctx: Ctx, params: Record<string, unknown>, api = ctx.api): Promise<any> {
  return new Promise((resolve, reject) => {
    api.postWithToken('csrf', { formatversion: 2, assert: ctx.page.user ? 'user' : undefined, ...params }).then(resolve, (code: string, d: { error?: { info?: string } }) => reject(new Error(d?.error?.info || code)));
  });
}

export async function rights(): Promise<string[]> {
  await mw.loader.using('mediawiki.user');
  return new Promise((resolve) => mw.user.getRights().then(resolve, () => resolve([])));
}

export async function readOrEmpty(ctx: Ctx, title: string): Promise<Source> {
  const d = await new Promise<any>((resolve, reject) => ctx.api.get({ action: 'query', prop: 'revisions', titles: title, rvprop: 'content|ids|timestamp', rvslots: 'main', formatversion: 2 }).then(resolve, (c: string) => reject(new Error(c))));
  const p = d.query.pages[0];
  const rev = p.revisions?.[0];
  return { title: p.title, text: rev ? rev.slots.main.content : '', revid: rev ? rev.revid : null, timestamp: rev ? rev.timestamp : null, fromEditor: false };
}

export function confirmChanges(ctx: Ctx, dlg: Dialog, changes: { kind: string; from: string; to: string; label?: string }[], go: () => Promise<void>, back?: () => void, label = ctx.msg('save')): void {
  const { ui, msg } = ctx;
  dlg.show(ui.h('strong', { text: msg('changes', changes.length) }), ui.changeList(changes, (k) => { const m = msg(`kind-${k}`); return m === `kind-${k}` ? k : m; }));
  dlg.buttons(back ? ui.button(msg('back'), back) : null, ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(label, async () => {
    dlg.busy(msg('saving'));
    try {
      await go();
    } catch (e) {
      confirmChanges(ctx, dlg, changes, go, back, label);
      dlg.error(e);
    }
  }, 'primary'));
}

export const entityId = (): string => String(mw.config.get('wbEntityId') || mw.config.get('wgTitle') || '');
