import { register } from '../tk';
import { key } from '../core/names';
import type { Ctx } from '../core/types';

const DRAFT = key('importer-draft');

interface Draft { title: string; text: string; summary: string; qid: string | null; source: string }

async function candidates(ctx: Ctx, source: string): Promise<{ qid: string; title: string; label: string; description: string }[]> {
  const { lib, page } = ctx;
  const s = await lib.call(lib.config.wikidataApi, { action: 'wbsearchentities', search: page.title, language: page.contentLang, uselang: page.contentLang, type: 'item', limit: 10, strictlanguage: false });
  const ids: string[] = (s.search || []).map((x: { id: string }) => x.id);
  if (!ids.length) return [];
  const d = await lib.call(lib.config.wikidataApi, { action: 'wbgetentities', ids: ids.join('|'), props: 'sitelinks|labels|descriptions', sitefilter: `${source}|${page.db}`, languages: `${page.contentLang}|en` });
  return ids.flatMap((id) => {
    const e = d.entities?.[id];
    const sl = e?.sitelinks?.[source];
    if (!sl || e.sitelinks?.[page.db]) return [];
    const pick = (o: Record<string, { value: string }> | undefined) => o?.[page.contentLang]?.value || o?.en?.value || '';
    return [{ qid: id, title: sl.title, label: pick(e.labels), description: pick(e.descriptions) }];
  });
}

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, store, page } = ctx;
  const { h } = ui;
  const dlg = ctx.dialog();
  let source = store.get<string>('source', '');
  const titleBox = ui.input('', msg('im-title'));
  const engine = ui.select([{ value: 'none', label: msg('im-engine-none') }, { value: 'mint', label: 'MinT' }, { value: 'google', label: 'Google' }], store.get('engine', 'none'));
  const found = h('div', { class: 'tk-found' });
  let qid: string | null = null;

  const search = async () => {
    if (!source) return;
    ui.clear(found, ui.spinner(msg('im-searching')));
    try {
      const list = await candidates(ctx, source);
      ui.clear(found, list.length ? h('div', { class: 'tk-chips' }, list.map((c) => h('button', {
        type: 'button', class: 'tk-chip', title: c.description, text: `${c.title} (${c.qid})`,
        on: { click: () => { titleBox.value = c.title; qid = c.qid; } },
      }))) : h('div', { class: 'tk-muted', text: msg('im-noitems') }));
    } catch (e) {
      ui.clear(found, ui.note(ui.errorText(e), 'warning'));
    }
  };

  const setup = () => {
    dlg.show(
      ui.field(msg('source'), ctx.wikiPicker(source, (v) => { if (v !== source) { source = v; void search(); } })),
      found,
      ui.field(msg('im-title'), titleBox),
      ui.field(msg('im-engine'), engine),
    );
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('im-prepare'), prepare, 'primary'));
  };

  const prepare = async () => {
    const t = titleBox.value.trim();
    if (!source || !t) { dlg.error(msg('im-need')); return; }
    store.set('source', source);
    store.set('engine', engine.value);
    dlg.busy(msg('im-preparing'));
    try {
      const [from, target] = await Promise.all([ctx.siteOf(source), ctx.site()]);
      const d = await lib.prepareImport(from, target, t, engine.value as 'none' | 'mint' | 'google', false);
      if (d.existing && d.existing !== page.title) {
        setup();
        dlg.error(msg('im-exists', d.existing));
        return;
      }
      const draft: Draft = { title: page.title, text: d.text, summary: d.summary, qid: d.qid || qid, source };
      if (ctx.editor) {
        ctx.editor.set(draft.text);
        ctx.editor.summary(draft.summary);
        if (draft.qid) ctx.afterSave({ qid: draft.qid });
        ui.notify(msg('im-filled', source), 'success');
        dlg.close();
        return;
      }
      mw.storage.session.set(DRAFT, JSON.stringify(draft));
      location.href = mw.util.getUrl(page.title, { action: 'edit' });
    } catch (e) {
      setup();
      dlg.error(e);
    }
  };

  setup();
  void search();
}

function fillFromDraft(ctx: Ctx): void {
  let d: Draft | null = null;
  try { d = JSON.parse(mw.storage.session.get(DRAFT) || 'null'); } catch {}
  if (!d || d.title !== ctx.page.title) return;
  mw.storage.session.remove(DRAFT);
  const $box = $('#wpTextbox1');
  if (!$box.length) return;
  $box.textSelection('setContents', d.text);
  const sum = document.getElementById('wpSummary') as HTMLInputElement | null;
  if (sum && !sum.value.trim()) sum.value = d.summary;
  if (d.qid) ctx.afterSave({ qid: d.qid });
  ctx.ui.notify(ctx.msg('im-filled', d.source), 'success');
}

async function linkItem(ctx: Ctx, data: unknown): Promise<void> {
  const qid = (data as { qid?: string })?.qid;
  if (!qid || !/^Q\d+$/.test(qid)) return;
  const { ui, msg, page } = ctx;
  const dlg = ctx.dialog(msg('im-link-title'));
  dlg.show(ui.h('p', { text: msg('im-link-ask', qid) }));
  dlg.buttons(ui.button(msg('not-now'), () => dlg.close(), 'quiet'), ui.button(msg('im-link'), async () => {
    dlg.busy(msg('saving'));
    try {
      const wd = await ctx.foreign('wikidatawiki');
      await new Promise((resolve, reject) => wd.postWithToken('csrf', { action: 'wbsetsitelink', id: qid, linksite: page.db, linktitle: page.title, summary: ctx.lib.withSuffix(''), formatversion: 2 }).then(resolve, (c: string, d: { error?: { info?: string } }) => reject(new Error(d?.error?.info || c))));
      ui.notify(msg('im-linked', qid), 'success');
      dlg.close();
    } catch (e) {
      dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
      dlg.error(e);
    }
  }, 'primary'));
}

register('importer', {
  init(ctx) { if (ctx.page.action === 'edit' || ctx.page.action === 'submit') fillFromDraft(ctx); },
  run: open,
  editor: open,
  afterSave: linkItem,
});
