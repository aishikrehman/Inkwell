<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Compartment, EditorSelection, EditorState } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, placeholder as cmPlaceholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, redo, undo, redoDepth, undoDepth } from '@codemirror/commands';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { bracketMatching, syntaxHighlighting } from '@codemirror/language';
import { wikitext, wikitextStyle } from './wikitext';

const props = defineProps<{ modelValue: string; rtl?: boolean; lang?: string; fontSize?: number; wrap?: boolean; placeholder?: string; label?: string }>();
const emit = defineEmits<{ 'update:modelValue': [value: string]; selection: [text: string]; history: [state: { undo: number; redo: number }] }>();

const host = ref<HTMLDivElement | null>(null);
let view: EditorView | null = null;
let last = props.modelValue;
const dir = new Compartment();
const size = new Compartment();
const wrapping = new Compartment();
const ph = new Compartment();
const attrs = new Compartment();

const dirExt = () => [EditorView.contentAttributes.of({ dir: props.rtl ? 'rtl' : 'ltr' }), EditorView.editorAttributes.of({ dir: props.rtl ? 'rtl' : 'ltr' })];
const sizeExt = () => EditorView.theme({ '&': { fontSize: `${props.fontSize || 14}px` } });
const wrapExt = () => (props.wrap === false ? [] : EditorView.lineWrapping);
const phExt = () => (props.placeholder ? cmPlaceholder(props.placeholder) : []);
const attrExt = () => EditorView.contentAttributes.of({ lang: props.lang || '', 'aria-label': props.label || 'Wikitext', spellcheck: 'true', autocorrect: 'off', autocapitalize: 'off' });

function openReplace(v: EditorView): boolean {
  openSearchPanel(v);
  requestAnimationFrame(() => (v.dom.querySelector('.cm-search input[name=replace]') as HTMLInputElement | null)?.focus());
  return true;
}

function makeState(doc: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      highlightActiveLine(),
      bracketMatching(),
      highlightSelectionMatches(),
      search({ top: true }),
      wikitext,
      syntaxHighlighting(wikitextStyle),
      keymap.of([{ key: 'Mod-h', run: openReplace, preventDefault: true }, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
      dir.of(dirExt()),
      size.of(sizeExt()),
      wrapping.of(wrapExt()),
      ph.of(phExt()),
      attrs.of(attrExt()),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) {
          last = u.state.doc.toString();
          emit('update:modelValue', last);
          emit('history', { undo: undoDepth(u.state), redo: redoDepth(u.state) });
        }
        if (u.selectionSet || u.docChanged) {
          const r = u.state.selection.main;
          emit('selection', r.empty ? '' : u.state.sliceDoc(r.from, r.to));
        }
      }),
    ],
  });
}

onMounted(() => {
  if (!host.value) return;
  view = new EditorView({ state: makeState(props.modelValue), parent: host.value });
});
onBeforeUnmount(() => { view?.destroy(); view = null; });

function minimalChange(from: string, to: string): { from: number; to: number; insert: string } | null {
  if (from === to) return null;
  let a = 0;
  const max = Math.min(from.length, to.length);
  while (a < max && from.charCodeAt(a) === to.charCodeAt(a)) a++;
  let b = 0;
  while (b < max - a && from.charCodeAt(from.length - 1 - b) === to.charCodeAt(to.length - 1 - b)) b++;
  return { from: a, to: from.length - b, insert: to.slice(a, to.length - b) };
}

function setText(text: string) {
  if (!view) return;
  const cur = view.state.doc.toString();
  const ch = minimalChange(cur, text);
  if (!ch) return;
  view.dispatch({ changes: ch, scrollIntoView: true });
}

watch(() => props.modelValue, (v) => { if (v !== last) setText(v); });
watch(() => props.rtl, () => view?.dispatch({ effects: dir.reconfigure(dirExt()) }));
watch(() => props.fontSize, () => view?.dispatch({ effects: size.reconfigure(sizeExt()) }));
watch(() => props.wrap, () => view?.dispatch({ effects: wrapping.reconfigure(wrapExt()) }));
watch(() => props.placeholder, () => view?.dispatch({ effects: ph.reconfigure(phExt()) }));
watch(() => [props.lang, props.label], () => view?.dispatch({ effects: attrs.reconfigure(attrExt()) }));

defineExpose({
  reset(text: string) {
    last = text;
    if (view) view.setState(makeState(text));
    emit('history', { undo: 0, redo: 0 });
  },
  setText,
  selection(): { from: number; to: number; text: string } {
    if (!view) return { from: 0, to: 0, text: '' };
    const r = view.state.selection.main;
    return { from: r.from, to: r.to, text: view.state.sliceDoc(r.from, r.to) };
  },
  replaceRange(from: number, to: number, insert: string) {
    if (!view) return;
    const len = view.state.doc.length;
    const a = Math.max(0, Math.min(from, len));
    const b = Math.max(a, Math.min(to, len));
    view.dispatch({ changes: { from: a, to: b, insert }, selection: EditorSelection.range(a, a + insert.length), scrollIntoView: true });
    view.focus();
  },
  select(from: number, to: number) {
    if (!view) return;
    const len = view.state.doc.length;
    view.dispatch({ selection: EditorSelection.range(Math.min(from, len), Math.min(to, len)), scrollIntoView: true });
    view.focus();
  },
  focus() { view?.focus(); },
  undo() { if (view) { undo(view); view.focus(); } },
  redo() { if (view) { redo(view); view.focus(); } },
  openSearch() { if (view) openSearchPanel(view); },
  openReplace() { if (view) openReplace(view); },
});
</script>

<template>
  <div ref="host" class="we-editor"></div>
</template>

<style>
.we-editor { --we-comment: #8a8a8a; --we-heading: #1f4aa8; --we-table: #a15c00; --we-tag: #0f7b6c; --we-arg: #b3261e; --we-tpl: #7b2fa8; --we-tpl-text: #4a3b57; --we-param: #9a4fc9; --we-link: #2556c4; --we-url: #2f7d32; --we-quote: inherit; --we-kw: #b3261e; }
html.z-theme-dark .we-editor { --we-comment: #8f8f8f; --we-heading: #8fb3ff; --we-table: #f0b860; --we-tag: #5fd3c1; --we-arg: #ff8a80; --we-tpl: #d3a1ff; --we-tpl-text: #d8cbe3; --we-param: #e0b3ff; --we-link: #8fb3ff; --we-url: #8bd48f; --we-kw: #ff8a80; }
@media (prefers-color-scheme: dark) {
  html:not(.z-theme-light) .we-editor { --we-comment: #8f8f8f; --we-heading: #8fb3ff; --we-table: #f0b860; --we-tag: #5fd3c1; --we-arg: #ff8a80; --we-tpl: #d3a1ff; --we-tpl-text: #d8cbe3; --we-param: #e0b3ff; --we-link: #8fb3ff; --we-url: #8bd48f; --we-kw: #ff8a80; }
}
.we-editor { border: 1px solid var(--z-border); border-radius: 8px; overflow: hidden; background: var(--z-surface); min-width: 0; }
.we-editor .cm-editor { height: 100%; max-height: inherit; min-height: inherit; color: var(--z-fg); background: var(--z-surface); }
.we-editor .cm-editor.cm-focused { outline: none; }
.we-editor:focus-within { border-color: var(--z-brand); box-shadow: 0 0 0 3px var(--z-brand-soft); }
.we-editor .cm-scroller { font-family: var(--z-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); line-height: 1.6; }
.we-editor .cm-content { caret-color: var(--z-fg); padding: 6px 0; }
.we-editor .cm-cursor { border-left-color: var(--z-fg); }
.we-editor .cm-gutters { background: var(--z-surface-2); color: var(--z-fg-muted); border-right: 1px solid var(--z-border); }
.we-editor .cm-activeLine { background: var(--z-brand-soft); }
.we-editor .cm-activeLineGutter { background: var(--z-brand-soft); color: var(--z-fg); }
.we-editor .cm-selectionBackground, .we-editor .cm-focused .cm-selectionBackground, .we-editor .cm-content ::selection { background: rgba(112, 148, 219, 0.35) !important; }
.we-editor .cm-selectionMatch { background: rgba(255, 200, 0, 0.25); }
.we-editor .cm-searchMatch { background: rgba(255, 200, 0, 0.35); outline: 1px solid rgba(200, 150, 0, 0.6); }
.we-editor .cm-searchMatch-selected { background: rgba(255, 140, 0, 0.5); }
.we-editor .cm-panels { background: var(--z-surface-2); color: var(--z-fg); border-color: var(--z-border); }
.we-editor .cm-panel.cm-search { padding: 6px 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-family: inherit; font-size: .85rem; }
.we-editor .cm-panel.cm-search br { flex-basis: 100%; height: 0; }
.we-editor .cm-panel.cm-search input[type=checkbox] { margin-right: 2px; }
.we-editor .cm-panel.cm-search .cm-textfield { background: var(--z-surface); color: var(--z-fg); border: 1px solid var(--z-border-strong); border-radius: 5px; padding: 2px 6px; font-size: .85rem; min-width: 0; flex: 1 1 9rem; }
.we-editor .cm-panel.cm-search .cm-button { background: var(--z-surface); color: var(--z-fg); border: 1px solid var(--z-border-strong); border-radius: 5px; padding: 2px 8px; background-image: none; font-size: .8rem; }
.we-editor .cm-panel.cm-search button[name=close] { color: var(--z-fg-muted); font-size: 1.1rem; }
.we-editor .cm-placeholder { color: var(--z-fg-muted); }
</style>
