<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Compartment, EditorSelection, EditorState, Prec, type StateCommand } from '@codemirror/state';
import { crosshairCursor, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, placeholder as cmPlaceholder, rectangularSelection, type Command } from '@codemirror/view';
import { addCursorAbove, addCursorBelow, copyLineDown, cursorMatchingBracket, defaultKeymap, deleteLine, history, historyKeymap, moveLineDown, moveLineUp, redo, redoDepth, selectLine, toggleComment, undo, undoDepth } from '@codemirror/commands';
import { gotoLine, highlightSelectionMatches, openSearchPanel, search, searchKeymap, selectNextOccurrence, selectSelectionMatches } from '@codemirror/search';
import { bracketMatching, codeFolding, foldAll, foldCode, foldGutter, foldKeymap, syntaxHighlighting, unfoldAll, unfoldCode } from '@codemirror/language';
import { acceptCompletion, autocompletion, completionKeymap, snippet, startCompletion } from '@codemirror/autocomplete';
import { wikitext, wikitextStyle } from './wikitext';
import { wikiCompletions } from './editor/complete';
import { jumpToMatchingTemplate, selectTemplate, templateMatching, wikiFolding } from './editor/extras';
import { autoPairs, wikiLint, type Problem } from './editor/lint';

export type EditorCommand =
  | 'undo' | 'redo' | 'find' | 'replace' | 'gotoLine' | 'selectNext' | 'selectAllMatches' | 'addCursorAbove' | 'addCursorBelow'
  | 'foldAll' | 'unfoldAll' | 'fold' | 'unfold' | 'matchBracket' | 'matchTemplate' | 'selectTemplate' | 'comment'
  | 'moveLineUp' | 'moveLineDown' | 'copyLineDown' | 'deleteLine' | 'selectLine' | 'complete';

const props = defineProps<{ modelValue: string; rtl?: boolean; lang?: string; fontSize?: number; wrap?: boolean; placeholder?: string; label?: string; wiki?: string; gutter?: boolean; nospell?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string]; selection: [text: string]; history: [state: { undo: number; redo: number }]; cursor: [pos: number]; scroll: [pos: number]; problems: [list: Problem[]] }>();

const host = ref<HTMLDivElement | null>(null);
let view: EditorView | null = null;
let last = props.modelValue;
const dir = new Compartment();
const size = new Compartment();
const wrapping = new Compartment();
const ph = new Compartment();
const attrs = new Compartment();
const gutters = new Compartment();

const dirExt = () => [EditorView.contentAttributes.of({ dir: props.rtl ? 'rtl' : 'ltr' }), EditorView.editorAttributes.of({ dir: props.rtl ? 'rtl' : 'ltr' })];
const sizeExt = () => EditorView.theme({ '&': { fontSize: `${props.fontSize || 14}px` } });
const wrapExt = () => (props.wrap === false ? [] : EditorView.lineWrapping);
const phExt = () => (props.placeholder ? cmPlaceholder(props.placeholder) : []);
const attrExt = () => EditorView.contentAttributes.of({ lang: props.lang || '', 'aria-label': props.label || 'Wikitext', spellcheck: 'true', autocorrect: 'off', autocapitalize: 'off' });
const gutterExt = () => (props.gutter === false ? [] : [lineNumbers(), highlightActiveLineGutter()]);

function openReplace(v: EditorView): boolean {
  openSearchPanel(v);
  requestAnimationFrame(() => (v.dom.querySelector('.cm-search input[name=replace]') as HTMLInputElement | null)?.focus());
  return true;
}

const state = (c: StateCommand): Command => (v) => c({ state: v.state, dispatch: v.dispatch });
const COMMANDS: Record<EditorCommand, Command> = {
  undo, redo,
  find: (v) => openSearchPanel(v),
  replace: openReplace,
  gotoLine,
  selectNext: state(selectNextOccurrence),
  selectAllMatches: state(selectSelectionMatches),
  addCursorAbove, addCursorBelow,
  foldAll, unfoldAll, fold: foldCode, unfold: unfoldCode,
  matchBracket: (v) => jumpToMatchingTemplate(v) || state(cursorMatchingBracket)(v),
  matchTemplate: jumpToMatchingTemplate,
  selectTemplate,
  comment: toggleComment,
  moveLineUp, moveLineDown, copyLineDown, deleteLine, selectLine,
  complete: startCompletion,
};

let scrollTimer: ReturnType<typeof setTimeout> | null = null;
function onScroll() {
  if (scrollTimer) return;
  scrollTimer = setTimeout(() => {
    scrollTimer = null;
    if (view) emit('scroll', view.lineBlockAtHeight(view.scrollDOM.scrollTop + 4).from);
  }, 80);
}

function makeState(doc: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      gutters.of(gutterExt()),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      bracketMatching(),
      templateMatching,
      wikiFolding,
      codeFolding(),
      foldGutter({ markerDOM: (open) => { const i = document.createElement('i'); i.className = `ti ti-chevron-${open ? 'down' : 'right'}`; i.setAttribute('aria-hidden', 'true'); return i; } }),
      highlightSelectionMatches(),
      search({ top: true }),
      autocompletion({ override: wikiCompletions(() => props.wiki || ''), activateOnTypingDelay: 150, icons: true }),
      wikitext,
      syntaxHighlighting(wikitextStyle),
      autoPairs,
      wikiLint({ wiki: () => props.wiki || '', spell: () => !props.nospell, onChange: (list) => emit('problems', list) }),
      Prec.high(keymap.of([
        { key: 'Tab', run: acceptCompletion },
        { key: 'Mod-Shift-\\', run: COMMANDS.matchBracket },
      ])),
      keymap.of([
        { key: 'Mod-h', run: openReplace, preventDefault: true },
        { key: 'Mod-Shift-l', run: COMMANDS.selectAllMatches, preventDefault: true },
        { key: 'Alt-Shift-ArrowUp', run: addCursorAbove },
        { key: 'Alt-Shift-ArrowDown', run: addCursorBelow },
        ...completionKeymap, ...foldKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap,
      ]),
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
          emit('cursor', r.head);
        }
      }),
    ],
  });
}

onMounted(() => {
  if (!host.value) return;
  view = new EditorView({ state: makeState(props.modelValue), parent: host.value });
  view.scrollDOM.addEventListener('scroll', onScroll, { passive: true });
});
onBeforeUnmount(() => { view?.destroy(); view = null; if (scrollTimer) clearTimeout(scrollTimer); });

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
watch(() => props.gutter, () => view?.dispatch({ effects: gutters.reconfigure(gutterExt()) }));

function wrap(before: string, after: string, ph = '') {
  if (!view) return;
  const v = view;
  v.dispatch(v.state.changeByRange((r) => {
    const inner = v.state.sliceDoc(r.from, r.to);
    if (inner && inner.startsWith(before) && inner.endsWith(after) && inner.length >= before.length + after.length) {
      const bare = inner.slice(before.length, inner.length - after.length);
      return { changes: { from: r.from, to: r.to, insert: bare }, range: EditorSelection.range(r.from, r.from + bare.length) };
    }
    if (!inner && v.state.sliceDoc(r.from - before.length, r.from) === before && v.state.sliceDoc(r.to, r.to + after.length) === after && before) {
      return { changes: [{ from: r.from - before.length, to: r.from, insert: '' }, { from: r.to, to: r.to + after.length, insert: '' }], range: EditorSelection.cursor(r.from - before.length) };
    }
    const body = inner || ph;
    const start = r.from + before.length;
    return { changes: { from: r.from, to: r.to, insert: before + body + after }, range: EditorSelection.range(start, start + body.length) };
  }), { scrollIntoView: true, userEvent: 'input' });
  v.focus();
}

function eachLine(fn: (text: string) => string) {
  if (!view) return;
  const v = view;
  const seen = new Set<number>();
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const r of v.state.selection.ranges) {
    for (let n = v.state.doc.lineAt(r.from).number; n <= v.state.doc.lineAt(r.to).number; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = v.state.doc.line(n);
      const next = fn(line.text);
      if (next !== line.text) changes.push({ from: line.from, to: line.to, insert: next });
    }
  }
  if (changes.length) v.dispatch({ changes, scrollIntoView: true, userEvent: 'input' });
  v.focus();
}

function linePrefix(prefix: string) {
  const re = /^([*#:;]+)\s?/;
  let allHave = true;
  if (view) for (const r of view.state.selection.ranges) {
    const l = view.state.doc.lineAt(r.from).text;
    if (!l.startsWith(prefix)) allHave = false;
  }
  eachLine((l) => {
    if (allHave) return l.slice(prefix.length).replace(/^\s/, '');
    const m = re.exec(l);
    const body = m ? l.slice(m[0].length) : l;
    if (prefix === ':' && m) return `:${m[1]} ${body}`;
    return `${prefix} ${body}`;
  });
}

function outdent() {
  eachLine((l) => {
    if (!/^[*#:;]/.test(l)) return l;
    const rest = l.slice(1);
    return /^[*#:;]/.test(rest) ? rest : rest.replace(/^\s+/, '');
  });
}

function heading(level: number) {
  eachLine((l) => {
    const m = /^(={1,6})\s*(.*?)\s*\1\s*$/.exec(l);
    const body = m ? m[2] : l.trim();
    if (!level) return body;
    const eq = '='.repeat(level);
    return `${eq} ${body || '…'} ${eq}`;
  });
}

function currentLevel(): number {
  if (!view) return 0;
  const l = view.state.doc.lineAt(view.state.selection.main.head).text;
  const m = /^(={1,6}).*\1\s*$/.exec(l);
  return m ? m[1].length : 0;
}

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
  insert(text: string) {
    if (!view) return;
    const v = view;
    v.dispatch(v.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input' });
    v.focus();
  },
  snippet(template: string) {
    if (!view) return;
    const r = view.state.selection.main;
    snippet(template)(view, null, r.from, r.to);
    view.focus();
  },
  wrap,
  linePrefix,
  outdent,
  heading,
  currentLevel,
  select(from: number, to: number) {
    if (!view) return;
    const len = view.state.doc.length;
    view.dispatch({ selection: EditorSelection.range(Math.min(from, len), Math.min(to, len)), scrollIntoView: true });
    view.focus();
  },
  reveal(pos: number, focus = true) {
    if (!view) return;
    const p = Math.max(0, Math.min(pos, view.state.doc.length));
    view.dispatch({ selection: EditorSelection.cursor(p), effects: EditorView.scrollIntoView(p, { y: 'start', yMargin: 8 }) });
    if (focus) view.focus();
  },
  topPos(): number {
    return view ? view.lineBlockAtHeight(view.scrollDOM.scrollTop + 4).from : 0;
  },
  cursor(): number {
    return view ? view.state.selection.main.head : 0;
  },
  focus() { view?.focus(); },
  undo() { if (view) { undo(view); view.focus(); } },
  redo() { if (view) { redo(view); view.focus(); } },
  openSearch() { if (view) openSearchPanel(view); },
  openReplace() { if (view) openReplace(view); },
  run(cmd: EditorCommand) {
    if (!view) return false;
    view.focus();
    return COMMANDS[cmd](view);
  },
});
</script>

<template>
  <div ref="host" class="we-editor"></div>
</template>

<style>
.we-editor { --we-comment: #6e6e6e; --we-heading: #1f4aa8; --we-table: #8a4e00; --we-tag: #0b6b5e; --we-arg: #b3261e; --we-tpl: #7b2fa8; --we-tpl-text: #4a3b57; --we-param: #8a3fb8; --we-link: #2556c4; --we-url: #2a6e2d; --we-quote: inherit; --we-kw: #b3261e; }
html.z-theme-dark .we-editor { --we-comment: #9a9a9a; --we-heading: #8fb3ff; --we-table: #f0b860; --we-tag: #5fd3c1; --we-arg: #ff8a80; --we-tpl: #d3a1ff; --we-tpl-text: #d8cbe3; --we-param: #e0b3ff; --we-link: #8fb3ff; --we-url: #8bd48f; --we-kw: #ff8a80; }
@media (prefers-color-scheme: dark) {
  html:not(.z-theme-light) .we-editor { --we-comment: #9a9a9a; --we-heading: #8fb3ff; --we-table: #f0b860; --we-tag: #5fd3c1; --we-arg: #ff8a80; --we-tpl: #d3a1ff; --we-tpl-text: #d8cbe3; --we-param: #e0b3ff; --we-link: #8fb3ff; --we-url: #8bd48f; --we-kw: #ff8a80; }
}
.we-editor { border: 1px solid var(--z-border); border-radius: 8px; overflow: hidden; background: var(--z-surface); min-width: 0; }
.we-editor .cm-editor { height: 100%; max-height: inherit; min-height: inherit; color: var(--z-fg); background: var(--z-surface); }
.we-editor .cm-editor.cm-focused { outline: none; }
.we-editor:focus-within { border-color: var(--z-brand); box-shadow: 0 0 0 3px var(--z-brand-soft); }
.we-editor .cm-scroller { font-family: var(--z-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); line-height: 1.6; }
.we-editor .cm-content { caret-color: var(--z-fg); padding: 6px 0; }
.we-editor .cm-cursor { border-left-color: var(--z-fg); }
.we-editor .cm-gutters { background: var(--z-surface-2); color: var(--z-fg-muted); border-right: 1px solid var(--z-border); }
.we-editor .cm-foldGutter .cm-gutterElement { cursor: pointer; padding: 0 2px; font-size: .8em; display: flex; align-items: center; }
.we-editor .cm-foldPlaceholder { background: var(--z-brand-soft); border: 1px solid var(--z-border-strong); color: var(--z-fg); border-radius: 4px; padding: 0 .4em; }
.we-editor .cm-activeLine { background: var(--z-brand-soft); }
.we-editor .cm-activeLineGutter { background: var(--z-brand-soft); color: var(--z-fg); }
.we-editor .cm-selectionBackground, .we-editor .cm-focused .cm-selectionBackground, .we-editor .cm-content ::selection { background: rgba(112, 148, 219, 0.35) !important; }
.we-editor .cm-selectionMatch { background: rgba(255, 200, 0, 0.25); }
.we-editor .cm-matchingBracket, .we-editor .cm-we-match { background: rgba(46, 160, 67, .22); outline: 1px solid rgba(46, 160, 67, .6); border-radius: 2px; }
.we-editor .cm-nonmatchingBracket { background: rgba(215, 58, 73, .2); }
.we-editor .cm-searchMatch { background: rgba(255, 200, 0, 0.35); outline: 1px solid rgba(200, 150, 0, 0.6); }
.we-editor .cm-searchMatch-selected { background: rgba(255, 140, 0, 0.5); }
.we-editor .cm-panels { background: var(--z-surface-2); color: var(--z-fg); border-color: var(--z-border); }
.we-editor .cm-panel.cm-search { padding: 6px 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-family: inherit; font-size: .85rem; }
.we-editor .cm-panel.cm-search br { flex-basis: 100%; height: 0; }
.we-editor .cm-panel.cm-search input[type=checkbox] { margin-right: 2px; }
.we-editor .cm-panel.cm-search .cm-textfield, .we-editor .cm-panel.cm-gotoLine input { background: var(--z-surface); color: var(--z-fg); border: 1px solid var(--z-border-strong); border-radius: 5px; padding: 2px 6px; font-size: .85rem; min-width: 0; flex: 1 1 9rem; }
.we-editor .cm-panel .cm-button { background: var(--z-surface); color: var(--z-fg); border: 1px solid var(--z-border-strong); border-radius: 5px; padding: 2px 8px; background-image: none; font-size: .8rem; }
.we-editor .cm-panel.cm-search button[name=close] { color: var(--z-fg-muted); font-size: 1.1rem; }
.we-editor .cm-panel.cm-gotoLine { padding: 6px 8px; font-family: inherit; font-size: .85rem; }
.we-editor .cm-placeholder { color: var(--z-fg-muted); }
.we-editor .cm-snippetField { background: var(--z-brand-soft); outline: 1px dashed var(--z-brand); border-radius: 2px; }
.cm-tooltip.cm-tooltip-autocomplete { background: var(--z-surface); color: var(--z-fg); border: 1px solid var(--z-border-strong); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.14); overflow: hidden; font-family: inherit; }
.cm-tooltip.cm-tooltip-autocomplete > ul { font-family: inherit; max-height: 16rem; }
.cm-tooltip.cm-tooltip-autocomplete > ul > li { padding: .3rem .6rem !important; line-height: 1.4; }
.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected] { background: var(--z-brand-soft); color: var(--z-fg); }
.cm-tooltip-autocomplete .cm-completionDetail { color: var(--z-fg-muted); font-style: normal; margin-inline-start: .6em; font-size: .85em; }
.cm-tooltip-autocomplete .cm-completionMatchedText { text-decoration: none; font-weight: 700; }
.cm-tooltip.cm-completionInfo { background: var(--z-surface); color: var(--z-fg); border: 1px solid var(--z-border-strong); border-radius: 8px; padding: .4rem .6rem; max-width: 22rem; font-size: .85rem; }
.cm-completionIcon-class::after { content: "{}"; }
.cm-completionIcon-page::after { content: "📄"; }
.cm-completionIcon-file::after { content: "🖼"; }
.cm-completionIcon-category::after { content: "#"; }
.cm-completionIcon-namespace::after { content: ":"; }
</style>
