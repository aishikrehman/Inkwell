import { SITE_ID } from './names';
type Child = Node | string | number | null | undefined | false | Child[];
type Props = { [key: string]: unknown; class?: string; text?: string; on?: Record<string, (e: any) => void>; style?: string };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, (e: Event) => void>)) el.addEventListener(ev, fn);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k in el && typeof v !== 'string') (el as any)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

export function clear(el: HTMLElement, ...children: Child[]): HTMLElement {
  while (el.firstChild) el.removeChild(el.firstChild);
  append(el, children);
  return el;
}

export type ButtonKind = 'primary' | 'normal' | 'quiet' | 'destructive';

export function button(label: string, onClick: () => void, kind: ButtonKind = 'normal', title?: string): HTMLButtonElement {
  const cls = ['cdx-button', 'tk-btn'];
  if (kind === 'primary') cls.push('cdx-button--action-progressive', 'cdx-button--weight-primary', 'tk-btn--primary');
  if (kind === 'destructive') cls.push('cdx-button--action-destructive', 'cdx-button--weight-primary', 'tk-btn--danger');
  if (kind === 'quiet') cls.push('cdx-button--weight-quiet', 'tk-btn--quiet');
  return h('button', { type: 'button', class: cls.join(' '), text: label, title, on: { click: (e: Event) => { e.preventDefault(); onClick(); } } });
}

export function input(value = '', placeholder = '', type = 'text'): HTMLInputElement {
  return h('input', { class: 'cdx-text-input__input tk-input', type, value, placeholder, dir: 'auto' });
}

export function textarea(value = '', rows = 4, placeholder = ''): HTMLTextAreaElement {
  const t = h('textarea', { class: 'cdx-text-area__textarea tk-input tk-textarea', rows, placeholder, dir: 'auto' });
  t.value = value;
  return t;
}

export function select(options: { value: string; label: string }[], value: string): HTMLSelectElement {
  const s = h('select', { class: 'cdx-select tk-input' }, options.map((o) => h('option', { value: o.value, text: o.label })));
  s.value = value;
  return s;
}

export function checkbox(label: string, checked: boolean, onChange?: (v: boolean) => void): { el: HTMLLabelElement; box: HTMLInputElement } {
  const box = h('input', { type: 'checkbox', checked, on: { change: () => onChange?.(box.checked) } });
  return { el: h('label', { class: 'tk-check' }, box, h('span', null, label)), box };
}

export function field(label: string, control: Node, help?: string): HTMLDivElement {
  return h('div', { class: 'tk-field' }, h('label', { class: 'tk-field__label' }, label), control, help ? h('div', { class: 'tk-help', text: help }) : null);
}

export function note(text: string, type: 'notice' | 'warning' | 'error' | 'success' = 'notice'): HTMLDivElement {
  return h('div', { class: `cdx-message cdx-message--block cdx-message--${type} tk-msg tk-msg--${type}`, role: type === 'error' ? 'alert' : 'status' }, h('div', { class: 'cdx-message__content', text }));
}

export function spinner(text: string): HTMLDivElement {
  return h('div', { class: 'tk-busy' }, h('span', { class: 'tk-spin', 'aria-hidden': 'true' }), h('span', { text }));
}

export function row(...children: Child[]): HTMLDivElement {
  return h('div', { class: 'tk-row' }, ...children);
}

export function link(label: string, href: string, newTab = true): HTMLAnchorElement {
  return h('a', { href, text: label, target: newTab ? '_blank' : undefined, rel: newTab ? 'noopener' : undefined });
}

export interface Dialog {
  root: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  title(text: string): void;
  busy(text: string): void;
  error(e: unknown): void;
  show(...children: Child[]): void;
  buttons(...b: (HTMLElement | null | false)[]): void;
  close(): void;
  onClose(fn: () => void): void;
}

let openCount = 0;

export function errorText(e: unknown): string {
  if (!e) return 'Error';
  if (typeof e === 'string') return e;
  const any = e as { message?: string; info?: string };
  return any.message || any.info || String(e);
}

export function dialog(title: string, closeLabel: string, wide = false): Dialog {
  const closers: (() => void)[] = [];
  const heading = h('h2', { class: 'tk-dialog__title', text: title });
  const body = h('div', { class: 'tk-dialog__body' });
  const foot = h('div', { class: 'tk-dialog__foot' });
  const x = h('button', { type: 'button', class: 'tk-dialog__x', 'aria-label': closeLabel, title: closeLabel, text: '×' });
  const box = h('div', { class: `tk-dialog${wide ? ' tk-dialog--wide' : ''}`, role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'tk-dialog__head' }, heading, x), body, foot);
  const root = h('div', { class: 'tk-overlay tk-root' }, box);
  const prev = document.activeElement as HTMLElement | null;
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  function close() {
    if (!root.parentNode) return;
    root.parentNode.removeChild(root);
    document.removeEventListener('keydown', onKey, true);
    if (--openCount === 0) document.documentElement.classList.remove('tk-noscroll');
    for (const fn of closers) fn();
    prev?.focus?.();
  }
  x.addEventListener('click', close);
  root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(root);
  openCount++;
  document.documentElement.classList.add('tk-noscroll');
  setTimeout(() => x.focus(), 0);
  const d: Dialog = {
    root,
    body,
    foot,
    title: (t) => { heading.textContent = t; },
    busy: (t) => { clear(body, spinner(t)); clear(foot); },
    error: (e) => { body.insertBefore(note(errorText(e), 'error'), body.firstChild); body.scrollTop = 0; },
    show: (...c) => { clear(body, ...c); body.scrollTop = 0; },
    buttons: (...b) => { clear(foot, ...b.filter(Boolean)); },
    close,
    onClose: (fn) => { closers.push(fn); },
  };
  return d;
}

export function notify(text: string, type: 'info' | 'success' | 'error' | 'warn' = 'info'): void {
  if (typeof mw !== 'undefined' && mw.notify) mw.notify(text, { type: type === 'success' ? 'success' : type, tag: SITE_ID });
}

export function changeList(changes: { kind: string; from: string; to: string; label?: string }[], kindLabel: (k: string) => string, picked?: Set<number>, onToggle?: () => void): HTMLElement {
  return h('ul', { class: 'tk-changes' }, changes.map((c, i) => {
    const text = h('span', { class: 'tk-change__text' },
      h('span', { class: 'tk-kind', text: kindLabel(c.kind) }),
      c.from ? h('del', { text: c.from }) : null,
      c.from && c.to ? ' → ' : null,
      c.to ? h('ins', { text: c.to }) : null,
      c.label ? h('span', { class: 'tk-muted', text: ` (${c.label})` }) : null);
    if (!picked) return h('li', { class: 'tk-change' }, text);
    const box = h('input', { type: 'checkbox', checked: picked.has(i), on: { change: () => { if (box.checked) picked.add(i); else picked.delete(i); onToggle?.(); } } });
    return h('li', { class: 'tk-change' }, h('label', { class: 'tk-check' }, box, text));
  }));
}

export interface Ui {
  h: typeof h;
  clear: typeof clear;
  button: typeof button;
  input: typeof input;
  textarea: typeof textarea;
  select: typeof select;
  checkbox: typeof checkbox;
  field: typeof field;
  note: typeof note;
  spinner: typeof spinner;
  row: typeof row;
  link: typeof link;
  notify: typeof notify;
  changeList: typeof changeList;
  errorText: typeof errorText;
}

export const ui: Ui = { h, clear, button, input, textarea, select, checkbox, field, note, spinner, row, link, notify, changeList, errorText };
