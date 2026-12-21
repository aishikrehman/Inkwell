import { register } from '../tk';
import type { Ctx } from '../core/types';

async function open(ctx: Ctx): Promise<void> {
  const { ui, lib, msg, page } = ctx;
  const { h } = ui;
  const dlg = ctx.dialog(undefined, true);
  dlg.busy(msg('loading'));
  try {
    const st = await lib.indexStatus(await ctx.site(), page.title);
    const q = st.counts.byQuality;
    const tones: Record<string, string> = { '0': 'grey', '1': 'red', '2': 'grey', '3': 'orange', '4': 'green' };
    dlg.show(
      h('div', { class: 'tk-stats' },
        h('div', { class: 'tk-stat' }, h('b', { text: String(st.counts.total) }), h('span', { text: msg('wi-total') })),
        h('div', { class: 'tk-stat tk-stat--red' }, h('b', { text: String(st.counts.missing) }), h('span', { text: msg('wi-missing') })),
        h('div', { class: 'tk-stat tk-stat--orange' }, h('b', { text: String(st.counts.notTranscluded) }), h('span', { text: msg('wi-nottranscluded') })),
        Object.keys(q).sort().map((k) => h('div', { class: `tk-stat tk-stat--${tones[k] || 'grey'}` }, h('b', { text: String(q[k]) }), h('span', { text: msg(`wi-q${k}`) })))),
      st.counts.notTranscluded ? h('details', { class: 'tk-details' }, h('summary', { text: msg('wi-nottranscluded') }),
        h('ul', { class: 'tk-list tk-list--cols' }, st.rows.filter((r) => r.exists && !r.transcludedIn.length).slice(0, 300).map((r) => h('li', null, ui.link(r.label || String(r.n), mw.util.getUrl(r.title)))))) : null,
      st.truncated ? ui.note(msg('wi-truncated'), 'notice') : null,
    );
    dlg.buttons(ui.button(msg('open-on-site'), () => window.open(ctx.siteUrl('/tool/wsindex', { wiki: page.db, index: page.title }), '_blank', 'noopener')), ui.button(msg('close'), () => dlg.close(), 'primary'));
  } catch (e) {
    dlg.buttons(ui.button(msg('close'), () => dlg.close(), 'primary'));
    dlg.error(e);
  }
}

register('wsindex', { run: open });
