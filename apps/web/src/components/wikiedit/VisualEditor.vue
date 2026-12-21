<script lang="ts">
export type VisualCmd = 'bold' | 'italic' | 'h2' | 'h3' | 'h4' | 'p' | 'ul' | 'ol' | 'indent' | 'outdent' | 'link' | 'unlink' | 'undo' | 'redo' | 'selectAll' | 'underline' | 'strike' | 'sub' | 'sup' | 'h5' | 'h6' | 'pre' | 'blockquote' | 'code' | 'clear';
export type VisualAsk = 'link' | 'ref' | 'template' | 'chars' | 'table' | 'media' | 'keys' | 'save' | 'changes' | 'signature';
export type ChipKind = 'template' | 'ref' | 'file' | 'other';
export interface VisualNode { kind: ChipKind; dataMw: unknown; wikitext?: string }

const ATOMIC_EXT = /^mw:Extension\/(?!ref$)/;

export function chipKind(typeOf: string | null | undefined): ChipKind | null {
  const types = (typeOf || '').split(/\s+/).filter(Boolean);
  if (!types.length) return null;
  if (types.includes('mw:Transclusion')) return 'template';
  if (types.includes('mw:Extension/ref')) return 'ref';
  if (types.some((x) => /^mw:(File|Image|Video|Audio)(\/|$)/.test(x))) return 'file';
  if (types.some((x) => ATOMIC_EXT.test(x) || x === 'mw:Placeholder' || x === 'mw:LanguageVariant' || x.startsWith('mw:Param'))) return 'other';
  return null;
}

export const MARK_OPEN = '\uE000';
export const MARK_CLOSE = '\uE001';
export const marker = (n: number): string => `${MARK_OPEN}${n}${MARK_CLOSE}`;

const BLOCK_START = /^(\{\||==|[*#:;]|----|<(div|table|blockquote|gallery|references)\b)/i;

export function spliceMarkers(text: string, raws: Map<number, string>): string {
  const re = new RegExp(`(<nowiki>)?${MARK_OPEN}(\\d+)${MARK_CLOSE}(</nowiki>)?`, 'g');
  return text.replace(re, (_m, _a, id: string, _b, offset: number, whole: string) => {
    const wt = raws.get(Number(id)) ?? '';
    const atLineStart = offset === 0 || whole[offset - 1] === '\n';
    return BLOCK_START.test(wt) && !atLineStart ? `\n${wt}` : wt;
  });
}

export function linkHref(target: string): string {
  const t = target.trim().replace(/^\[\[|\]\]$/g, '').replace(/ /g, '_');
  return './' + encodeURI(t).replace(/\?/g, '%3F');
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function linkHtml(target: string, label: string, external: boolean): string {
  const text = escapeHtml(label.trim() || target.trim());
  if (external) return `<a rel="mw:ExtLink" class="external text" href="${escapeHtml(target.trim())}">${text}</a>`;
  return `<a rel="mw:WikiLink" href="${escapeHtml(linkHref(target))}" title="${escapeHtml(target.trim().replace(/_/g, ' '))}">${text}</a>`;
}

export function unsafeUrl(v: string): boolean {
  return /^\s*(javascript|vbscript|data:text\/html)/i.test(v.replace(/[\u0000-\u001f]/g, ''));
}
</script>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import type { Ctx } from './shared';

const props = defineProps<{ ctx: Ctx; active: boolean }>();
const emit = defineEmits<{ text: [wikitext: string]; busy: [busy: boolean]; unavailable: [reason: string]; node: [node: VisualNode]; ask: [what: VisualAsk] }>();

type State = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';
const state = ref<State>('idle');
const reason = ref('');
const error = ref('');
const syncing = ref(false);
const el = ref<HTMLDivElement | null>(null);

const availability = new Map<string, Promise<{ available: boolean; reason?: string }>>();
let originalHtml = '';
let originalText = '';
let lastText = '';
let dirty = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<string> | null = null;
let saved: Range | null = null;
let rawSeq = 0;
const raws = new Map<number, string>();
let loadSeq = 0;
let picked: Element | null = null;

const DROP = 'script,iframe,object,embed,frame,frameset,base,form,input,button,textarea,select';

function sanitize(body: HTMLElement) {
  body.querySelectorAll(DROP).forEach((n) => n.remove());
  body.querySelectorAll('style').forEach((s) => {
    const tpl = document.createElement('template');
    for (const a of Array.from(s.attributes)) tpl.setAttribute(a.name, a.value);
    tpl.setAttribute('data-wi-style', '');
    tpl.content.append(document.createTextNode(s.textContent || ''));
    s.replaceWith(tpl);
  });
  body.querySelectorAll('*').forEach((n) => {
    for (const a of Array.from(n.attributes)) {
      const name = a.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc' || name === 'contenteditable' || name.startsWith('data-wi-')) n.removeAttribute(a.name);
      else if ((name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action' || name === 'formaction') && unsafeUrl(a.value)) n.removeAttribute(a.name);
    }
  });
}

function markChips(root: HTMLElement) {
  const groups = new Map<string, ChipKind>();
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      const about = child.getAttribute('about');
      let kind = chipKind(child.getAttribute('typeof'));
      let part = false;
      if (!kind && about && groups.has(about)) { kind = groups.get(about)!; part = true; }
      if (kind) {
        if (about && !part) groups.set(about, kind);
        child.setAttribute('contenteditable', 'false');
        child.setAttribute('data-wi-chip', kind);
        if (part) child.setAttribute('data-wi-part', '');
        else child.setAttribute('title', t('Click to edit'));
        continue;
      }
      walk(child);
    }
  };
  walk(root);
}

function serialise(): string {
  const root = el.value!.cloneNode(true) as HTMLElement;
  root.querySelectorAll('[data-wi-raw]').forEach((n) => n.replaceWith(document.createTextNode(marker(Number(n.getAttribute('data-wi-raw'))))));
  root.querySelectorAll('template[data-wi-style]').forEach((tpl) => {
    const s = document.createElement('style');
    for (const a of Array.from(tpl.attributes)) if (a.name !== 'data-wi-style') s.setAttribute(a.name, a.value);
    s.textContent = (tpl as HTMLTemplateElement).content.textContent || '';
    tpl.replaceWith(s);
  });
  const heads = new Set<string>();
  root.querySelectorAll('[about][typeof]').forEach((n) => heads.add(n.getAttribute('about')!));
  root.querySelectorAll('[about]').forEach((n) => { if (!heads.has(n.getAttribute('about')!)) n.remove(); });
  const ids = new Set<string>();
  root.querySelectorAll('[id]').forEach((n) => {
    if (ids.has(n.id)) n.removeAttribute('id');
    else ids.add(n.id);
  });
  root.querySelectorAll('*').forEach((n) => {
    n.removeAttribute('contenteditable');
    for (const a of Array.from(n.attributes)) if (a.name.startsWith('data-wi-')) n.removeAttribute(a.name);
    if (n.hasAttribute('data-wi-chip')) n.removeAttribute('title');
  });
  root.querySelectorAll('span, font').forEach((n) => {
    if (n.id || n.hasAttribute('typeof') || n.hasAttribute('about') || n.hasAttribute('data-mw')) return;
    n.removeAttribute('style');
    if (n.tagName === 'FONT') { n.removeAttribute('color'); n.removeAttribute('face'); n.removeAttribute('size'); }
    if (!n.attributes.length) n.replaceWith(...Array.from(n.childNodes));
  });
  root.querySelectorAll('p > br:last-child, h2 > br:last-child, h3 > br:last-child, h4 > br:last-child, li > br:last-child').forEach((br) => {
    const parent = br.parentElement!;
    if (!parent.id && !br.id) br.remove();
  });
  return root.innerHTML;
}

async function available(wiki: string) {
  let p = availability.get(wiki);
  if (!p) {
    p = get<{ available: boolean; reason?: string }>(`/api/wikiedit/visual/available?wiki=${encodeURIComponent(wiki)}`);
    availability.set(wiki, p);
    p.catch(() => availability.delete(wiki));
  }
  return p;
}

async function load() {
  const seq = ++loadSeq;
  const ctx = props.ctx;
  state.value = 'loading';
  error.value = '';
  emit('busy', true);
  try {
    const a = await available(ctx.wiki);
    if (seq !== loadSeq) return;
    if (!a.available) {
      reason.value = a.reason || '';
      state.value = 'unavailable';
      emit('unavailable', t(reason.value || 'Visual editing is not available on this wiki.'));
      return;
    }
    const text = ctx.text;
    const r = await post<{ html: string }>('/api/wikiedit/visual/html', { wiki: ctx.wiki, title: ctx.title, text });
    if (seq !== loadSeq) return;
    const doc = new DOMParser().parseFromString(r.html, 'text/html');
    sanitize(doc.body);
    originalHtml = r.html;
    originalText = text;
    lastText = text;
    dirty = false;
    raws.clear();
    state.value = 'ready';
    await nextTick();
    const root = el.value!;
    root.innerHTML = doc.body.innerHTML;
    markChips(root);
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand('styleWithCSS', false, 'false');
  } catch (e) {
    if (seq !== loadSeq) return;
    error.value = errText(e);
    state.value = 'error';
  } finally {
    if (seq === loadSeq) emit('busy', false);
  }
}

async function runSync(): Promise<string> {
  if (state.value !== 'ready' || !el.value) return props.ctx.text;
  if (!dirty) return lastText;
  dirty = false;
  syncing.value = true;
  emit('busy', true);
  const ctx = props.ctx;
  const html = serialise();
  const used = new Map(raws);
  try {
    const r = await post<{ text: string }>('/api/wikiedit/visual/wikitext', { wiki: ctx.wiki, title: ctx.title, html, originalHtml, originalText });
    const text = spliceMarkers(r.text, used);
    lastText = text;
    if (text !== ctx.text) emit('text', text);
    return text;
  } catch (e) {
    dirty = true;
    error.value = errText(e);
    throw e;
  } finally {
    syncing.value = false;
    emit('busy', false);
  }
}

function sync(): Promise<string> {
  if (timer) { clearTimeout(timer); timer = null; }
  if (running) return running.then(() => sync());
  running = runSync().finally(() => { running = null; });
  return running;
}

function schedule() {
  dirty = true;
  error.value = '';
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; sync().catch(() => {}); }, 1500);
}

function inside(n: Node | null): boolean {
  return !!n && !!el.value && el.value.contains(n);
}

function onSelection() {
  const s = window.getSelection();
  if (s && s.rangeCount && inside(s.anchorNode)) saved = s.getRangeAt(0).cloneRange();
}

function restore() {
  const root = el.value;
  if (!root) return false;
  const s = window.getSelection();
  if (!s) return false;
  if (document.activeElement === root && s.rangeCount && inside(s.anchorNode)) return true;
  root.focus();
  if (saved && inside(saved.startContainer)) {
    s.removeAllRanges();
    s.addRange(saved);
  } else if (!s.rangeCount || !inside(s.anchorNode)) {
    const r = document.createRange();
    r.selectNodeContents(root);
    r.collapse(false);
    s.removeAllRanges();
    s.addRange(r);
  }
  return true;
}

function insertHtml(html: string) {
  if (state.value !== 'ready' || !restore()) return;
  document.execCommand('insertHTML', false, html);
  schedule();
}

function selectionText(): string {
  const s = window.getSelection();
  if (s && s.rangeCount && inside(s.anchorNode)) return s.toString();
  return saved && inside(saved.startContainer) ? saved.toString() : '';
}

function exec(cmd: VisualCmd) {
  if (state.value !== 'ready' || !restore()) return;
  const block: Partial<Record<VisualCmd, string>> = { h2: '<h2>', h3: '<h3>', h4: '<h4>', h5: '<h5>', h6: '<h6>', p: '<p>', pre: '<pre>', blockquote: '<blockquote>' };
  const plain: Partial<Record<VisualCmd, string>> = {
    bold: 'bold', italic: 'italic', ul: 'insertUnorderedList', ol: 'insertOrderedList', indent: 'indent', outdent: 'outdent', unlink: 'unlink', undo: 'undo', redo: 'redo', selectAll: 'selectAll', underline: 'underline', strike: 'strikeThrough', sub: 'subscript', sup: 'superscript', clear: 'removeFormat',
  };
  if (block[cmd]) document.execCommand('formatBlock', false, block[cmd]);
  else if (cmd === 'link') {
    const sel = selectionText().trim();
    if (!sel) return;
    document.execCommand('insertHTML', false, linkHtml(sel, sel, /^https?:\/\//i.test(sel)));
  } else if (cmd === 'code') {
    const sel = selectionText();
    document.execCommand('insertHTML', false, `<code>${escapeHtml(sel || t('Text'))}</code>`);
  } else if (plain[cmd]) document.execCommand(plain[cmd]!, false);
  if (cmd !== 'selectAll') schedule();
}

function insertLink(target: string, label: string, external: boolean) {
  if (!target.trim()) return;
  insertHtml(linkHtml(target, label, external));
}

function insertWikitext(wt: string) {
  if (!wt) return;
  const id = ++rawSeq;
  raws.set(id, wt);
  const shown = wt.length > 80 ? wt.slice(0, 79) + '…' : wt;
  insertHtml(`<span data-wi-raw="${id}" contenteditable="false" title="${escapeHtml(t('Click to edit'))}">${escapeHtml(shown)}</span>&#8203;`);
}

function blockOf(n: Node | null): HTMLElement | null {
  let x: Node | null = n;
  while (x && x !== el.value) {
    if (x.nodeType === 1 && /^(P|DIV|H[1-6]|LI|PRE|BLOCKQUOTE|DD|DT|TD|TH)$/.test((x as Element).tagName)) return x as HTMLElement;
    x = x.parentNode;
  }
  return null;
}

function textBeforeCaret(): { before: string; node: Node; offset: number } | null {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.isCollapsed || !inside(sel.anchorNode)) return null;
  const node = sel.anchorNode!;
  const block = blockOf(node);
  const r = document.createRange();
  r.selectNodeContents(block || el.value!);
  r.setEnd(node, sel.anchorOffset);
  return { before: r.toString(), node, offset: sel.anchorOffset };
}

function dropBefore(n: number) {
  const sel = window.getSelection();
  if (!sel) return;
  for (let i = 0; i < n; i++) sel.modify('extend', 'backward', 'character');
  document.execCommand('delete', false);
}

const LINE_RULES: [RegExp, VisualCmd][] = [[/^[*-] $/, 'ul'], [/^(#|1[.)]) $/, 'ol'], [/^====== $/, 'h6'], [/^===== $/, 'h5'], [/^==== $/, 'h4'], [/^=== $/, 'h3'], [/^== $/, 'h2'], [/^> $/, 'blockquote'], [/^: $/, 'indent']];

function autoformat(e: Event) {
  const data = (e as InputEvent).data;
  if (!data || (e as InputEvent).inputType !== 'insertText') return;
  const at = textBeforeCaret();
  if (!at) return;
  const b = at.before.replace(/\u00a0/g, ' ');
  if (data === ' ') {
    for (const [re, cmd] of LINE_RULES) {
      const m = re.exec(b);
      if (m) { dropBefore(m[0].length); exec(cmd); return; }
    }
  }
  if (data === '[' && b.endsWith('[[')) { dropBefore(2); emit('ask', 'link'); return; }
  if (data === '{' && b.endsWith('{{')) { dropBefore(2); emit('ask', 'template'); return; }
  if (data === '~' && b.endsWith('~~~~')) { dropBefore(4); insertWikitext('~~~~'); return; }
  if (data === '>' && /<ref>$/i.test(b)) { dropBefore(5); emit('ask', 'ref'); }
}

function onInput(e: Event) {
  const ie = e as InputEvent;
  if (ie.inputType === 'insertText' && ie.data && /[ [{~>]/.test(ie.data)) {
    const snap = { data: ie.data, inputType: ie.inputType } as unknown as Event;
    setTimeout(() => autoformat(snap), 0);
  }
  schedule();
}

function inList(): HTMLElement | null {
  const s = window.getSelection();
  let x: Node | null = s && s.rangeCount ? s.anchorNode : null;
  while (x && x !== el.value) {
    if (x.nodeType === 1 && (x as Element).tagName === 'LI') return x as HTMLElement;
    x = x.parentNode;
  }
  return null;
}

function onPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text/plain');
  if (text === undefined) return;
  e.preventDefault();
  document.execCommand('insertText', false, text);
  schedule();
}

function onClick(e: MouseEvent) {
  const target = e.target as Element | null;
  if (!target) return;
  if (target.closest('a')) e.preventDefault();
  const raw = target.closest('[data-wi-raw]');
  if (raw && inside(raw)) {
    picked = raw;
    emit('node', { kind: 'other', dataMw: null, wikitext: raws.get(Number(raw.getAttribute('data-wi-raw'))) });
    return;
  }
  let chip = target.closest('[data-wi-chip]');
  if (!chip || !inside(chip)) return;
  const about = chip.getAttribute('about');
  if (chip.hasAttribute('data-wi-part') && about) chip = el.value!.querySelector(`[about="${CSS.escape(about)}"][typeof]`) || chip;
  picked = chip;
  let dataMw: unknown = null;
  try { dataMw = JSON.parse(chip.getAttribute('data-mw') || 'null'); } catch {}
  emit('node', { kind: (chip.getAttribute('data-wi-chip') as ChipKind) || 'other', dataMw });
}

const KEYS: Record<string, VisualCmd> = {
  b: 'bold', i: 'italic', u: 'underline', ',': 'sub', '.': 'sup', '\\': 'clear', m: 'clear',
  Digit0: 'p', Digit2: 'h2', Digit3: 'h3', Digit4: 'h4', Digit5: 'h5', Digit6: 'h6', Digit7: 'pre', Digit8: 'blockquote',
};
const SHIFT_KEYS: Record<string, VisualCmd> = { Digit5: 'strike', Digit6: 'code', KeyZ: 'redo' };
const SHIFT_ASK: Record<string, VisualAsk> = { KeyK: 'ref', Slash: 'keys' };

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey && inList()) {
    e.preventDefault();
    exec(e.shiftKey ? 'outdent' : 'indent');
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  if (!mod && e.altKey && e.shiftKey) {
    if (e.code === 'KeyS') { e.preventDefault(); emit('ask', 'save'); }
    else if (e.code === 'KeyV') { e.preventDefault(); emit('ask', 'changes'); }
    return;
  }
  if (!mod || e.altKey) return;
  const k = e.key.toLowerCase();
  if (e.shiftKey) {
    const c = SHIFT_KEYS[e.code];
    if (c) { e.preventDefault(); exec(c); return; }
    const a = SHIFT_ASK[e.code];
    if (a) { e.preventDefault(); emit('ask', a); return; }
    if (e.code === 'KeyV') {
      e.preventDefault();
      void navigator.clipboard?.readText().then((txt) => { if (restore()) { document.execCommand('insertText', false, txt); schedule(); } }).catch(() => {});
    }
    return;
  }
  if (k === 'k') { e.preventDefault(); emit('ask', 'link'); return; }
  if (k === '/') { e.preventDefault(); emit('ask', 'keys'); return; }
  if (k === 'z') { e.preventDefault(); exec('undo'); return; }
  if (k === 'y') { e.preventDefault(); exec('redo'); return; }
  const c = KEYS[e.code] || KEYS[k];
  if (c) { e.preventDefault(); exec(c); return; }
  if (k === 's' && dirty) sync().catch(() => {});
}

watch(() => props.active, (on) => {
  if (on) load();
  else {
    loadSeq++;
    if (state.value === 'ready' && dirty) sync().catch(() => {});
    else if (timer) { clearTimeout(timer); timer = null; }
  }
});

watch(() => [props.ctx.wiki, props.ctx.title] as const, () => { if (props.active) load(); });

watch(() => props.ctx.text, (text) => {
  if (!props.active || state.value !== 'ready' || running || text === lastText) return;
  load();
});

onMounted(() => {
  document.addEventListener('selectionchange', onSelection);
  if (props.active) load();
});

onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', onSelection);
  if (timer) clearTimeout(timer);
  loadSeq++;
});

function pickedHtml(): string {
  const p = picked;
  if (!p || !inside(p)) return '';
  const about = p.getAttribute('about');
  const parts = about ? Array.from(el.value!.querySelectorAll(`[about="${CSS.escape(about)}"]`)) : [p];
  const out = parts.map((n) => n.outerHTML).join('');
  let mw: { body?: { id?: string } } | null = null;
  try { mw = JSON.parse(p.getAttribute('data-mw') || 'null'); } catch {}
  const id = mw?.body?.id;
  const body = id ? el.value!.querySelector(`#${CSS.escape(id)}`) : null;
  return body ? out + `<ol class="mw-references references"><li>${body.outerHTML}</li></ol>` : out;
}

function replacePicked(wt: string) {
  const p = picked;
  if (!p || !inside(p) || state.value !== 'ready') return;
  const id = ++rawSeq;
  raws.set(id, wt);
  const span = document.createElement('span');
  span.setAttribute('data-wi-raw', String(id));
  span.setAttribute('contenteditable', 'false');
  span.setAttribute('title', t('Click to edit'));
  span.textContent = wt.length > 80 ? wt.slice(0, 79) + '…' : wt;
  const rawId = p.getAttribute('data-wi-raw');
  if (rawId) raws.delete(Number(rawId));
  const about = p.getAttribute('about');
  if (about) el.value!.querySelectorAll(`[about="${CSS.escape(about)}"]`).forEach((n) => { if (n !== p) n.remove(); });
  p.replaceWith(span);
  picked = span;
  schedule();
}

function headings(): HTMLElement[] {
  return el.value ? Array.from(el.value.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')) : [];
}

defineExpose({ exec, insertLink, insertWikitext, sync, selectionText, reload: load, pickedHtml, replacePicked, headings, ready: () => state.value === 'ready' });
</script>

<template>
  <div class="card wi-ve" :class="{ 'wi-ve-rtl': ctx.rtl }">
    <div v-if="state === 'loading'" class="wi-ve-state" role="status">
      <span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
      <span>{{ t('Loading…') }}</span>
    </div>
    <div v-else-if="state === 'unavailable'" class="card-body">
      <div class="alert alert-warning mb-0 d-flex gap-2 align-items-start">
        <i class="ti ti-eye-off" aria-hidden="true"></i>
        <div>
          <div class="fw-semibold">{{ t('Visual editing is not available on this wiki.') }}</div>
          <div v-if="reason" class="small">{{ t(reason) }}</div>
        </div>
      </div>
    </div>
    <div v-else-if="state === 'error'" class="card-body">
      <div class="alert alert-danger mb-0 d-flex gap-2 align-items-center flex-wrap">
        <i class="ti ti-alert-circle" aria-hidden="true"></i>
        <span class="flex-grow-1">{{ error }}</span>
        <button type="button" class="btn btn-sm" @click="load"><i class="ti ti-refresh" aria-hidden="true"></i> {{ t('Try again') }}</button>
      </div>
    </div>
    <div v-if="state === 'ready' && (syncing || error)" class="wi-ve-status" :class="{ 'wi-ve-status-err': !!error && !syncing }" role="status">
      <template v-if="syncing"><span class="spinner-border spinner-border-sm" aria-hidden="true"></span> {{ t('Converting…') }}</template>
      <template v-else><i class="ti ti-alert-circle" aria-hidden="true"></i> {{ error }}</template>
    </div>
    <div
      v-show="state === 'ready'"
      ref="el"
      class="wi-ve-body mw-parser-output"
      contenteditable="true"
      spellcheck="true"
      role="textbox"
      aria-multiline="true"
      :aria-label="t('Visual editing')"
      :lang="ctx.lang"
      :dir="ctx.rtl ? 'rtl' : 'ltr'"
      @input="onInput"
      @paste="onPaste"
      @click="onClick"
      @keydown="onKeydown"
    ></div>
  </div>
</template>

<style>
.wi-ve { position: relative; min-width: 0; }
.wi-ve-state { display: flex; gap: .5rem; align-items: center; justify-content: center; padding: 3rem 1rem; color: var(--z-fg-muted); }
.wi-ve-status { position: sticky; top: 0; z-index: 2; display: flex; gap: .4rem; align-items: center; justify-content: flex-end; padding: .35rem .9rem; font-size: .85rem; color: var(--z-fg-muted); background: var(--z-surface); border-bottom: 1px solid var(--z-border); }
.wi-ve-status-err { color: var(--wm-red, #b3261e); }
.wi-ve-body {
  --wi-ve-link: #2556c4; --wi-ve-new: #b3261e; --wi-ve-chip: #f4effa; --wi-ve-chip-line: #b59ad6; --wi-ve-ref: #e8f0fe; --wi-ve-raw: #eef6ee; --wi-ve-raw-line: #7fb685;
  max-width: 50rem; margin: 0 auto; padding: 1.25rem clamp(.9rem, 3vw, 2rem) 2.5rem; min-height: 22rem;
  font-size: 16px; line-height: 1.7; color: var(--z-fg); background: var(--z-surface); overflow-wrap: anywhere; outline: none;
}
html.z-theme-dark .wi-ve-body { --wi-ve-link: #8fb3ff; --wi-ve-new: #ff8a80; --wi-ve-chip: #2c2536; --wi-ve-chip-line: #8e72b3; --wi-ve-ref: #22304a; --wi-ve-raw: #22322a; --wi-ve-raw-line: #5f9a68; }
@media (prefers-color-scheme: dark) {
  html:not(.z-theme-light) .wi-ve-body { --wi-ve-link: #8fb3ff; --wi-ve-new: #ff8a80; --wi-ve-chip: #2c2536; --wi-ve-chip-line: #8e72b3; --wi-ve-ref: #22304a; --wi-ve-raw: #22322a; --wi-ve-raw-line: #5f9a68; }
}
.wi-ve:focus-within { border-color: var(--z-brand); box-shadow: 0 0 0 3px var(--z-brand-soft); }
.wi-ve-body p { margin: 0 0 .9em; }
.wi-ve-body h2, .wi-ve-body h3, .wi-ve-body h4, .wi-ve-body h5, .wi-ve-body h6 { margin: 1.4em 0 .5em; line-height: 1.35; font-weight: 600; }
.wi-ve-body h2 { font-size: 1.5em; padding-bottom: .2em; border-bottom: 1px solid var(--z-border); }
.wi-ve-body h3 { font-size: 1.25em; }
.wi-ve-body h4 { font-size: 1.1em; }
.wi-ve-body ul, .wi-ve-body ol { margin: 0 0 .9em; padding-inline-start: 1.6em; }
.wi-ve-body dl { margin: 0 0 .9em; }
.wi-ve-body dd { margin-inline-start: 1.6em; }
.wi-ve-body a { color: var(--wi-ve-link); text-decoration: none; cursor: text; }
.wi-ve-body a.new, .wi-ve-body a[typeof~="mw:LocalizedAttrs"].new { color: var(--wi-ve-new); }
.wi-ve-body img { max-width: 100%; height: auto; }
.wi-ve-body table { border-collapse: collapse; max-width: 100%; display: block; overflow-x: auto; margin: 0 0 1em; }
.wi-ve-body table.wikitable td, .wi-ve-body table.wikitable th { border: 1px solid var(--z-border); padding: .3em .5em; }
.wi-ve-body figure { margin: .3em 0 .9em; }
.wi-ve-body figure[typeof~="mw:File/Thumb"], .wi-ve-body figure[typeof~="mw:File/Frame"], .wi-ve-body figure.mw-default-size { float: inline-end; clear: inline-end; margin-inline-start: 1.2em; max-width: min(240px, 45%); font-size: .88em; }
.wi-ve-body figcaption { color: var(--z-fg-muted); line-height: 1.45; padding-top: .3em; }
.wi-ve-body pre, .wi-ve-body code { font-family: var(--z-mono, ui-monospace, Consolas, monospace); font-size: .92em; }
.wi-ve-body pre { white-space: pre-wrap; background: var(--z-surface-2); padding: .6em .8em; border-radius: 6px; }
.wi-ve-body blockquote { margin: 0 0 .9em; padding-inline-start: 1em; border-inline-start: 3px solid var(--z-border); }
.wi-ve-body [data-wi-chip] { cursor: pointer; border-radius: 4px; }
.wi-ve-body [data-wi-chip="template"], .wi-ve-body [data-wi-chip="other"] { outline: 1px dashed var(--wi-ve-chip-line); outline-offset: 1px; background-color: var(--wi-ve-chip); }
.wi-ve-body [data-wi-chip="file"] { outline: 1px dashed var(--z-border); outline-offset: 2px; }
.wi-ve-body [data-wi-chip="ref"] { background: var(--wi-ve-ref); padding: 0 .15em; }
.wi-ve-body [data-wi-chip]:hover, .wi-ve-body [data-wi-raw]:hover { outline: 2px solid var(--z-brand); }
.wi-ve-body span[data-wi-chip="template"]:empty::before { content: "{{…}}"; font-size: .8em; color: var(--z-fg-muted); padding: 0 .3em; }
.wi-ve-body [data-wi-raw] { font-family: var(--z-mono, ui-monospace, Consolas, monospace); font-size: .88em; background: var(--wi-ve-raw); outline: 1px dashed var(--wi-ve-raw-line); border-radius: 4px; padding: 0 .25em; cursor: pointer; unicode-bidi: isolate; }
.wi-ve-body link, .wi-ve-body meta, .wi-ve-body template { display: none; }
.wi-ve-body::after { content: ""; display: block; clear: both; }
@media (max-width: 575.98px) {
  .wi-ve-body { font-size: 15px; padding-top: 1rem; }
  .wi-ve-body figure[typeof~="mw:File/Thumb"], .wi-ve-body figure[typeof~="mw:File/Frame"], .wi-ve-body figure.mw-default-size { float: none; margin-inline-start: 0; max-width: 100%; }
}
@media (prefers-reduced-motion: reduce) { .wi-ve * { transition: none !important; animation: none !important; } }
</style>
