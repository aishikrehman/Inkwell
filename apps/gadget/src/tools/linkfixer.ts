import { register } from '../tk';
import type { Ctx } from '../core/types';

interface Opts { links: boolean; cats: boolean; templates: boolean; redirects: boolean; rename: boolean }

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, store, page } = ctx;
  const dlg = ctx.dialog(undefined, true);
  let source = store.get<string>('source', '');
  const opts = store.get<Opts>('opts', { links: true, cats: true, templates: true, redirects: true, rename: false });
  const wrapKey = `wrappers-${page.db}`;
  const wrappers = ui.textarea(store.get<string>(wrapKey, ''), 3, msg('lf-wrappers-placeholder'));

  const setup = () => {
    const box = (k: keyof Opts, label: string) => ui.checkbox(label, opts[k], (v) => { opts[k] = v; }).el;
    dlg.show(
      ui.field(msg('source'), ctx.wikiPicker(source, (v) => { source = v; })),
      ui.field(msg('lf-what'), ui.h('div', { class: 'tk-checks' }, box('links', msg('lf-links')), box('cats', msg('lf-cats')), box('templates', msg('lf-templates')), box('redirects', msg('lf-redirects')), box('rename', msg('lf-rename')))),
      ui.h('details', { class: 'tk-details' }, ui.h('summary', { text: msg('lf-wrappers') }), wrappers, ui.h('div', { class: 'tk-help', text: msg('lf-wrappers-help') }),
        ctx.settings.redlinkTemplates.length ? ui.h('div', { class: 'tk-help', text: msg('lf-wrappers-site', ctx.settings.redlinkTemplates.join(', ')) }) : null),
    );
    dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('lf-find'), analyze, 'primary'));
  };

  const fixOptions = () => ({
    links: opts.links, linksViaRedirect: opts.links && opts.redirects,
    cats: opts.cats, catsViaRedirect: opts.cats && opts.redirects,
    templates: opts.templates, templatesViaRedirect: opts.templates && opts.redirects,
    renameAllTemplates: opts.templates && opts.rename,
  });

  const analyze = async () => {
    source = source.trim();
    if (!source) { setup(); dlg.error(msg('source-needed')); return; }
    store.set('source', source);
    store.set('opts', opts);
    store.set(wrapKey, wrappers.value);
    dlg.busy(msg('lf-analyzing'));
    try {
      const src = await ctx.load();
      const [target, from] = await Promise.all([ctx.site(), ctx.siteOf(source)]);
      const extra = wrappers.value.split(/\n|,/).map((s) => s.replace(/_/g, ' ').trim()).filter(Boolean);
      const auto = await lib.interlanguageTemplates(target).catch(() => [] as string[]);
      const names = [...new Set([...auto, ...ctx.settings.redlinkTemplates, ...extra])];
      const base = { source: from, target, wrappers: names };
      const r = await lib.analyze(src.text, base, fixOptions());
      const picked = new Set(r.changes.map((_, i) => i));
      const pick = () => {
        const list = r.changes.map((c) => ({ kind: c.kind, from: c.from, to: c.to, label: c.viaRedirect ? msg('via-redirect') : undefined }));
        const missing = r.missing.length
          ? ui.h('details', { class: 'tk-details' }, ui.h('summary', { text: msg('lf-missing', r.missing.length) }),
            ui.h('ul', { class: 'tk-list' }, r.missing.slice(0, 200).map((m) => ui.h('li', null, m.title, ' ',
              ui.link(msg('lf-import'), ctx.siteUrl('/tool/importer', { wiki: page.db, source, title: m.resolved || m.title }))))))
          : null;
        if (!r.changes.length) {
          dlg.show(ui.note(msg('nochanges'), 'success'), missing);
          dlg.buttons(ui.button(msg('back'), setup), ui.button(msg('close'), () => dlg.close(), 'primary'));
          return;
        }
        const all = ui.button(msg('all'), () => { r.changes.forEach((_, i) => picked.add(i)); pick(); }, 'quiet');
        const none = ui.button(msg('none'), () => { picked.clear(); pick(); }, 'quiet');
        dlg.show(ui.row(ui.h('strong', { text: msg('changes', r.changes.length) }), all, none), ui.changeList(list, (k) => msg(`kind-${k}`), picked), missing);
        dlg.buttons(ui.button(msg('back'), setup), ui.button(msg('next'), next, 'primary'));
      };
      const next = async () => {
        if (!picked.size) return;
        let text = r.text;
        if (picked.size < r.changes.length) {
          dlg.busy(msg('lf-analyzing'));
          const skip = r.changes.filter((_, i) => !picked.has(i)).map((c) => ({ kind: c.kind, from: c.from }));
          text = (await lib.analyze(src.text, { ...base, skip }, fixOptions())).text;
        }
        const chosen = r.changes.filter((_, i) => picked.has(i));
        ctx.review(dlg, src, { text, summary: lib.toolSummary(target.lang, { links: chosen.length }), changes: chosen.map((c) => ({ kind: c.kind, from: c.from, to: c.to })) }, { back: pick });
      };
      pick();
    } catch (e) {
      setup();
      dlg.error(e);
    }
  };

  setup();
}

register('linkfixer', { run: open, editor: open });
