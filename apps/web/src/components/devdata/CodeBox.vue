<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Compartment, EditorState } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder as cmPlaceholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, toggleComment } from '@codemirror/commands';
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, closeBrackets, completeFromList, type Completion } from '@codemirror/autocomplete';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { codeStyle, LANGS, type CodeLang } from './langs';

const props = defineProps<{ modelValue: string; lang: CodeLang; label: string; minHeight?: string; maxHeight?: string; readonly?: boolean; words?: Completion[]; placeholder?: string; errorLine?: number | null }>();
const emit = defineEmits<{ 'update:modelValue': [v: string]; run: [] }>();
const host = ref<HTMLDivElement | null>(null);
let view: EditorView | null = null;
let last = props.modelValue;
const ro = new Compartment();
const words = new Compartment();

const wordExt = () => (props.words?.length ? autocompletion({ override: [completeFromList(props.words)], activateOnTypingDelay: 150 }) : []);

onMounted(() => {
  if (!host.value) return;
  view = new EditorView({
    parent: host.value,
    state: EditorState.create({
      doc: props.modelValue,
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), history(), drawSelection(), bracketMatching(), closeBrackets(), indentOnInput(),
        highlightSelectionMatches(), search({ top: true }),
        ...(props.lang === 'plain' ? [] : [LANGS[props.lang], syntaxHighlighting(codeStyle)]),
        words.of(wordExt()),
        ro.of(EditorState.readOnly.of(!!props.readonly)),
        props.placeholder ? cmPlaceholder(props.placeholder) : [],
        EditorView.contentAttributes.of({ 'aria-label': props.label, spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off', dir: 'ltr' }),
        EditorView.theme({ '&': { minHeight: props.minHeight || '12rem', maxHeight: props.maxHeight || '60vh' }, '.cm-scroller': { overflow: 'auto', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' } }),
        keymap.of([{ key: 'Mod-Enter', run: () => { emit('run'); return true; } }, { key: 'Mod-/', run: toggleComment }, indentWithTab, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          last = u.state.doc.toString();
          emit('update:modelValue', last);
        }),
      ],
    }),
  });
});
onBeforeUnmount(() => { view?.destroy(); view = null; });

watch(() => props.modelValue, (v) => {
  if (!view || v === last) return;
  last = v;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v } });
});
watch(() => props.readonly, (v) => view?.dispatch({ effects: ro.reconfigure(EditorState.readOnly.of(!!v)) }));
watch(() => props.words, () => view?.dispatch({ effects: words.reconfigure(wordExt()) }));
watch(() => props.errorLine, (n) => {
  if (!view || !n || n > view.state.doc.lines) return;
  const line = view.state.doc.line(n);
  view.dispatch({ selection: { anchor: line.from, head: line.to }, scrollIntoView: true });
  view.focus();
});

function insert(text: string) {
  if (!view) return;
  const r = view.state.selection.main;
  view.dispatch({ changes: { from: r.from, to: r.to, insert: text }, selection: { anchor: r.from + text.length }, scrollIntoView: true });
  view.focus();
}
defineExpose({ insert });
</script>

<template>
  <div ref="host" class="wi-codebox"></div>
</template>

<style scoped>
.wi-codebox { border: 1px solid var(--z-border-color, #d0d7de); border-radius: 8px; overflow: hidden; background: var(--z-surface, #fff); font-size: 14px; }
.wi-codebox :deep(.cm-editor) { height: 100%; }
.wi-codebox :deep(.cm-editor.cm-focused) { outline: 2px solid var(--z-primary, #3366cc); outline-offset: -2px; }
.wi-codebox :deep(.cm-gutters) { background: transparent; border-right: 1px solid var(--z-border-color, #e5e7eb); color: var(--z-fg-muted, #6b7280); }
</style>

<style>
:root.z-theme-dark .wi-codebox { --wi-code-comment: #9ca3af; --wi-code-keyword: #c4b5fd; --wi-code-string: #6ee7b7; --wi-code-number: #fcd34d; --wi-code-var: #93c5fd; --wi-code-type: #f9a8d4; --wi-code-link: #67e8f9; --wi-code-std: #7dd3fc; }
@media (prefers-color-scheme: dark) { :root:not(.z-theme-light) .wi-codebox { --wi-code-comment: #9ca3af; --wi-code-keyword: #c4b5fd; --wi-code-string: #6ee7b7; --wi-code-number: #fcd34d; --wi-code-var: #93c5fd; --wi-code-type: #f9a8d4; --wi-code-link: #67e8f9; --wi-code-std: #7dd3fc; } }
</style>
