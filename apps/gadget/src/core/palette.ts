import { msg } from './i18n';
import { dialog, h } from './ui';

export function openPalette(list: { id: string; label: string }[], open: (id: string) => void, siteUrl: string): void {
  const dlg = dialog(msg('palette'), msg('close'));
  dlg.root.classList.add('tk-palette');
  const box = h('input', { class: 'tk-input', type: 'search', placeholder: msg('palette-placeholder'), 'aria-label': msg('palette') });
  const ul = h('ul', { class: 'tk-palette__list', role: 'listbox' });
  let items: { id: string; label: string }[] = [];
  let at = 0;
  const all = [...list, { id: '@site', label: msg('open-site') }];
  const go = (id: string) => {
    dlg.close();
    if (id === '@site') window.open(siteUrl, '_blank', 'noopener');
    else open(id);
  };
  const paint = () => {
    const q = box.value.trim().toLowerCase();
    items = all.filter((e) => !q || e.label.toLowerCase().includes(q) || e.id.includes(q));
    at = Math.min(at, Math.max(0, items.length - 1));
    while (ul.firstChild) ul.removeChild(ul.firstChild);
    if (!items.length) ul.appendChild(h('li', { class: 'tk-muted', text: msg('palette-none') }));
    items.forEach((e, i) => ul.appendChild(h('li', {
      class: `tk-palette__item${i === at ? ' tk-palette__item--on' : ''}`, role: 'option', 'aria-selected': i === at ? 'true' : 'false',
      on: { click: () => go(e.id), mousemove: () => { if (at !== i) { at = i; paint(); } } },
    }, h('span', { text: e.label }), h('span', { class: 'tk-muted', text: e.id === '@site' ? '↗' : e.id }))));
  };
  box.addEventListener('input', () => { at = 0; paint(); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(items.length - 1, at + 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); paint(); }
    else if (e.key === 'Enter' && items[at]) { e.preventDefault(); go(items[at].id); }
  });
  dlg.show(box, ul);
  paint();
  setTimeout(() => box.focus(), 0);
}
