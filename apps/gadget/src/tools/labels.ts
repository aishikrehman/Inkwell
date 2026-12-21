import { confirmChanges, entityId, post, register } from '../tk';
import type { Ctx } from '../core/types';

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, page, store } = ctx;
  const { h } = ui;
  const id = entityId();
  const dlg = ctx.dialog(undefined, true);
  let langs = store.get<string[]>('langs', [...new Set([page.userLang, 'en'])]);
  const langBox = ui.input(langs.join(', '), 'en, bn, de');
  const load = async () => {
    langs = langBox.value.split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(lib.isLangCode).slice(0, 50);
    store.set('langs', langs);
    dlg.busy(msg('loading'));
    try {
      const wd = await ctx.foreign('wikidatawiki');
      const [item] = await lib.loadTerms([id], langs);
      const fields = langs.map((l) => ({
        lang: l,
        label: ui.input(item.labels[l] || '', item.sitelinks[l] ? lib.cleanTerm(item.sitelinks[l].replace(/\s*\([^)]*\)$/, '')) : ''),
        desc: ui.input(item.descriptions[l] || ''),
        aliases: ui.input((item.aliases[l] || []).join(' | ')),
      }));
      const edit = () => {
        dlg.show(
          ui.row(langBox, ui.button(msg('lb-reload'), load)),
          h('div', { class: 'tk-table-wrap' }, h('table', { class: 'tk-table' },
            h('thead', null, h('tr', null, h('th', { text: msg('lb-lang') }), h('th', { text: msg('lb-label') }), h('th', { text: msg('lb-desc') }), h('th', { text: msg('lb-aliases') }))),
            h('tbody', null, fields.map((f) => h('tr', null, h('th', { text: f.lang }), h('td', null, f.label), h('td', null, f.desc), h('td', null, f.aliases)))))),
          ui.h('div', { class: 'tk-help', text: msg('lb-help') }),
        );
        dlg.buttons(ui.button(msg('cancel'), () => dlg.close(), 'quiet'), ui.button(msg('next'), next, 'primary'));
      };
      const next = () => {
        const changes = { labels: {} as Record<string, string>, descriptions: {} as Record<string, string>, aliases: {} as Record<string, string[]> };
        for (const f of fields) {
          changes.labels[f.lang] = f.label.value || (item.labels[f.lang] ? '' : f.label.placeholder);
          changes.descriptions[f.lang] = f.desc.value;
          changes.aliases[f.lang] = f.aliases.value.split('|').map((a) => a.trim()).filter(Boolean);
        }
        const problems = lib.checkTerms(item, changes);
        if (problems.length) { dlg.error(problems.map((p) => `${p.lang}: ${msg(`lb-problem-${p.problem}`)}`).join('; ')); return; }
        const plan = lib.planTermEdit(item, changes);
        if (!plan.count) { dlg.error(msg('nochanges')); return; }
        const list = [
          ...Object.values(plan.data.labels || {}).map((v) => ({ kind: 'label', from: item.labels[v.language] || '', to: v.value, label: v.language })),
          ...Object.values(plan.data.descriptions || {}).map((v) => ({ kind: 'description', from: item.descriptions[v.language] || '', to: v.value, label: v.language })),
          ...(plan.data.aliases || []).map((v) => ({ kind: 'alias', from: v.remove !== undefined ? v.value : '', to: v.add !== undefined ? v.value : '', label: v.language })),
        ];
        confirmChanges(ctx, dlg, list, async () => {
          await post(ctx, { action: 'wbeditentity', id, data: JSON.stringify(plan.data), baserevid: item.revid || undefined, summary: lib.withSuffix('') }, wd);
          ui.notify(msg('saved'), 'success');
          location.reload();
        }, edit);
      };
      edit();
    } catch (e) {
      dlg.show(ui.row(langBox, ui.button(msg('lb-reload'), load)));
      dlg.error(e);
    }
  };
  await load();
}

register('labels', { run: open });
