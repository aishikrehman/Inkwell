<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { t } from '@/lib/i18n';
import ZModal from '@/components/z/ZModal.vue';
import type { Ctx, Cursor, Span, TextEdit } from './types';
import {
  type Align, type Slot, type Table,
  canMergeDown, canMergeRight, canMoveColumn, canMoveRow, fromDelimited, insertColumn, insertRow, isMerged, layout, mergeDown, mergeRight,
  moveColumn, moveRow, newTable, parseTable, removeColumn, removeRow, setCell, size, split, tableAt, toggleHeaderCell, toggleHeaderColumn,
  toggleHeaderRow, writeTable,
} from './table';

const props = defineProps<{ open: boolean; ctx: Ctx; cursor: Cursor; mode: 'new' | 'edit' | 'paste' }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; edit: [e: TextEdit] }>();

const MAX = 10;
const step = ref<'pick' | 'paste' | 'grid' | 'none'>('pick');
const table = ref<Table | null>(null);
const span = ref<Span | null>(null);
const sel = ref<{ r: number; c: number } | null>(null);
const hover = ref({ r: 3, c: 3 });
const rowsN = ref(3);
const colsN = ref(3);
const header = ref(true);
const pasted = ref('');
const gridEl = ref<HTMLElement | null>(null);

function reset() {
  table.value = null;
  span.value = null;
  sel.value = null;
  pasted.value = '';
  hover.value = { r: rowsN.value, c: colsN.value };
  if (props.mode === 'edit') {
    span.value = tableAt(props.ctx.text, props.cursor.from);
    if (span.value) {
      table.value = parseTable(props.ctx.text.slice(span.value.from, span.value.to));
      step.value = 'grid';
    } else step.value = 'none';
  } else step.value = props.mode === 'paste' ? 'paste' : 'pick';
}
watch(() => props.open, (o) => { if (o) reset(); }, { immediate: true });

const title = computed(() => (props.mode === 'edit' ? t('Edit table') : props.mode === 'paste' ? t('Paste a table') : t('Insert table')));
const primary = computed(() => {
  if (step.value === 'none') return t('Close');
  if (step.value === 'pick') return t('Create');
  if (step.value === 'paste') return t('Next');
  return props.mode === 'edit' ? t('Save') : t('Insert');
});

const slots = computed<Slot[][]>(() => (table.value ? layout(table.value) : []));
const dims = computed(() => (table.value ? size(table.value) : { rows: 0, cols: 0 }));
const code = computed(() => (table.value ? writeTable(table.value) : ''));
const pastedTable = computed(() => (pasted.value.trim() ? fromDelimited(pasted.value, header.value) : null));
const pastedSize = computed(() => (pastedTable.value ? size(pastedTable.value) : null));

function create(r: number, c: number) {
  rowsN.value = Math.max(1, Math.min(200, r || 1));
  colsN.value = Math.max(1, Math.min(50, c || 1));
  table.value = newTable(rowsN.value, colsN.value, header.value);
  step.value = 'grid';
  focus(0, 0);
}

function close() { emit('update:open', false); }

function submit() {
  if (step.value === 'none') return close();
  if (step.value === 'pick') return create(rowsN.value, colsN.value);
  if (step.value === 'paste') {
    if (!pastedTable.value) return;
    table.value = pastedTable.value;
    step.value = 'grid';
    return focus(0, 0);
  }
  if (!table.value) return;
  const wikitext = writeTable(table.value);
  if (props.mode === 'edit' && span.value) {
    emit('edit', { from: span.value.from, to: span.value.to, insert: wikitext });
  } else {
    const { from, to } = props.cursor;
    const text = props.ctx.text;
    const before = from > 0 && text[from - 1] !== '\n' ? '\n' : '';
    const after = to < text.length && text[to] !== '\n' ? '\n' : '';
    emit('edit', { from, to, insert: before + wikitext + after });
  }
  close();
}

function slotOf(r: number, c: number): Slot | undefined {
  for (const row of slots.value) for (const s of row) if (r >= s.r && r < s.r + s.rs && c >= s.c && c < s.c + s.cs) return s;
  return undefined;
}

function focus(r: number, c: number) {
  sel.value = { r, c };
  nextTick(() => {
    const s = slotOf(r, c);
    if (!s) return;
    const el = gridEl.value?.querySelector<HTMLElement>(`[data-rc="${s.r}:${s.c}"]`);
    el?.focus();
  });
}

function typed(s: Slot, e: Event) {
  const value = (e.target as HTMLInputElement).value;
  if (s.cell) s.cell.text = value;
  else if (table.value) table.value = setCell(table.value, s.r, s.c, value);
}

function down(s: Slot) {
  const r = s.r + s.rs;
  if (r < dims.value.rows) focus(r, s.c);
}

const cur = computed(() => (sel.value && table.value ? slotOf(sel.value.r, sel.value.c) : undefined));
const rtl = computed(() => props.ctx.rtl);

type Op = (tb: Table, r: number, c: number) => Table;
function run(op: Op, move: (r: number, c: number) => [number, number] = (r, c) => [r, c]) {
  const s = cur.value;
  if (!s || !table.value) return;
  table.value = op(table.value, s.r, s.c);
  const [r, c] = move(s.r, s.c);
  focus(Math.max(0, Math.min(r, dims.value.rows - 1)), Math.max(0, Math.min(c, dims.value.cols - 1)));
}

const side = (left: boolean) => (left !== rtl.value ? -1 : 1) as -1 | 1;
const ops = computed(() => {
  const s = cur.value;
  const tb = table.value;
  const has = !!s && !!tb;
  const r = s?.r ?? 0;
  const c = s?.c ?? 0;
  const lastCol = s ? s.c + s.cs - 1 : 0;
  const lastRow = s ? s.r + s.rs - 1 : 0;
  const colMove = (dir: -1 | 1) => (dir === 1 ? lastCol : c);
  return [
    [
      { icon: 'row-insert-top', label: t('Insert row above'), on: has, run: () => run((x, i) => insertRow(x, i), (i, j) => [i + 1, j]) },
      { icon: 'row-insert-bottom', label: t('Insert row below'), on: has, run: () => run((x) => insertRow(x, lastRow, true), () => [lastRow + 1, c]) },
      { icon: 'column-insert-left', label: t('Insert column left'), on: has, run: () => run((x) => (side(true) < 0 ? insertColumn(x, c) : insertColumn(x, lastCol, true)), (i, j) => [i, side(true) < 0 ? j + 1 : j]) },
      { icon: 'column-insert-right', label: t('Insert column right'), on: has, run: () => run((x) => (side(false) > 0 ? insertColumn(x, lastCol, true) : insertColumn(x, c)), (i, j) => [i, side(false) > 0 ? j : j + 1]) },
    ],
    [
      { icon: 'row-remove', label: t('Delete row'), on: has && dims.value.rows > 1, run: () => run((x, i) => removeRow(x, i)) },
      { icon: 'column-remove', label: t('Delete column'), on: has && dims.value.cols > 1, run: () => run((x, _i, j) => removeColumn(x, j)) },
    ],
    [
      { icon: 'arrow-up', label: t('Move row up'), on: has && canMoveRow(tb!, r, -1), run: () => run((x, i) => moveRow(x, i, -1), (i, j) => [i - 1, j]) },
      { icon: 'arrow-down', label: t('Move row down'), on: has && canMoveRow(tb!, r, 1), run: () => run((x, i) => moveRow(x, i, 1), (i, j) => [i + 1, j]) },
      { icon: 'arrow-left', label: t('Move column left'), on: has && canMoveColumn(tb!, colMove(side(true)), side(true)), run: () => run((x) => moveColumn(x, colMove(side(true)), side(true)), (i, j) => [i, j + side(true)]) },
      { icon: 'arrow-right', label: t('Move column right'), on: has && canMoveColumn(tb!, colMove(side(false)), side(false)), run: () => run((x) => moveColumn(x, colMove(side(false)), side(false)), (i, j) => [i, j + side(false)]) },
    ],
    [
      { icon: 'arrow-merge-right', label: t('Merge right'), on: has && canMergeRight(tb!, r, c), run: () => run(mergeRight) },
      { icon: 'arrow-merge-down', label: t('Merge down'), on: has && canMergeDown(tb!, r, c), run: () => run(mergeDown) },
      { icon: 'arrows-split', label: t('Split cell'), on: has && isMerged(tb!, r, c), run: () => run(split) },
    ],
    [
      { icon: 'square-letter-h', label: t('Header cell'), on: has, active: !!s?.cell?.header, run: () => run(toggleHeaderCell) },
      { icon: 'layout-navbar', label: t('Header row'), on: has, run: () => run((x, i) => toggleHeaderRow(x, i)) },
      { icon: 'layout-sidebar', label: t('Header column'), on: has, run: () => run((x, _i, j) => toggleHeaderColumn(x, j)) },
    ],
  ];
});

function hasClass(name: string) { return !!table.value?.classes.includes(name); }
function setClass(name: string, on: boolean) {
  if (!table.value) return;
  const list = table.value.classes.filter((x) => x !== name);
  if (on) list.push(name);
  if (list.includes('sortable') && list.includes('wikitable')) list.sort((a, b) => (a === 'wikitable' ? -1 : b === 'wikitable' ? 1 : 0));
  table.value.classes = list;
}
const aligns = computed<{ value: Align; icon: string; label: string }[]>(() => [
  { value: '', icon: 'align-left', label: t('Align left') },
  { value: 'center', icon: 'align-center', label: t('Center') },
  { value: 'right', icon: 'align-right', label: t('Align right') },
]);
const isSel = (s: Slot) => !!cur.value && cur.value.r === s.r && cur.value.c === s.c;
</script>

<template>
  <ZModal class="tb-dlg" :open="open" :title="title" :primary="primary" icon="table" @update:open="(v: boolean) => emit('update:open', v)" @primary="submit">
    <div class="tb">
      <p v-if="step === 'none'" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('No table at the cursor.') }}</span></p>

      <div v-else-if="step === 'pick'" class="tb-pickwrap">
        <div class="tb-pick" role="grid" @mouseleave="hover = { r: rowsN, c: colsN }">
          <template v-for="r in MAX" :key="r">
            <button v-for="c in MAX" :key="`${r}:${c}`" type="button" class="tb-sq" :class="{ on: r <= hover.r && c <= hover.c }"
              :title="`${r} × ${c}`" @mouseenter="hover = { r, c }" @focus="hover = { r, c }" @click="create(r, c)"></button>
          </template>
        </div>
        <div class="tb-side">
          <strong class="tb-dim">{{ hover.r }} × {{ hover.c }}</strong>
          <label class="tb-num"><span>{{ t('Rows') }}</span><input v-model.number="rowsN" type="number" min="1" max="200" class="form-control form-control-sm" /></label>
          <label class="tb-num"><span>{{ t('Columns') }}</span><input v-model.number="colsN" type="number" min="1" max="50" class="form-control form-control-sm" /></label>
          <label class="form-check"><input v-model="header" type="checkbox" class="form-check-input" /><span class="form-check-label">{{ t('Header row') }}</span></label>
        </div>
      </div>

      <div v-else-if="step === 'paste'" class="tb-paste">
        <textarea v-model="pasted" class="form-control form-control-sm tb-ta" rows="8" :placeholder="t('Paste cells from a spreadsheet, or CSV.')" spellcheck="false"></textarea>
        <div class="wi-row tb-pasterow">
          <label class="form-check"><input v-model="header" type="checkbox" class="form-check-input" /><span class="form-check-label">{{ t('First row is the header') }}</span></label>
          <span v-if="pastedSize" class="wi-hint">{{ pastedSize.rows }} × {{ pastedSize.cols }}</span>
        </div>
      </div>

      <template v-else-if="table">
        <div class="tb-bar" role="toolbar">
          <div v-for="(group, g) in ops" :key="g" class="tb-group">
            <button v-for="op in group" :key="op.icon" type="button" class="btn btn-sm tb-btn" :class="{ active: 'active' in op && op.active }"
              :disabled="!op.on" :title="op.label" :aria-label="op.label" @mousedown.prevent @click="op.run()"><i :class="`ti ti-${op.icon}`"></i></button>
          </div>
        </div>

        <div ref="gridEl" class="tb-scroll" :dir="rtl ? 'rtl' : 'ltr'">
          <table class="tb-grid">
            <caption v-if="table.caption" class="tb-cap">{{ table.caption }}</caption>
            <tr v-for="(row, ri) in slots" :key="ri">
              <td v-for="s in row" :key="`${s.r}:${s.c}`" :colspan="s.cs" :rowspan="s.rs"
                :class="{ 'is-h': s.cell?.header, 'is-sel': isSel(s), 'is-gap': !s.cell }">
                <textarea v-if="s.cell?.text.includes('\n')" class="tb-in" :data-rc="`${s.r}:${s.c}`" :value="s.cell.text" rows="3"
                  @input="typed(s, $event)" @focus="sel = { r: s.r, c: s.c }"></textarea>
                <input v-else class="tb-in" :data-rc="`${s.r}:${s.c}`" :value="s.cell?.text ?? ''"
                  @input="typed(s, $event)" @focus="sel = { r: s.r, c: s.c }" @keydown.enter.prevent="down(s)" />
              </td>
            </tr>
          </table>
        </div>

        <div class="tb-opts">
          <input v-model="table.caption" class="form-control form-control-sm tb-capin" :placeholder="t('Caption')" :aria-label="t('Caption')" />
          <label class="form-check"><input type="checkbox" class="form-check-input" :checked="hasClass('wikitable')" @change="setClass('wikitable', ($event.target as HTMLInputElement).checked)" /><span class="form-check-label">wikitable</span></label>
          <label class="form-check"><input type="checkbox" class="form-check-input" :checked="hasClass('sortable')" @change="setClass('sortable', ($event.target as HTMLInputElement).checked)" /><span class="form-check-label">{{ t('Sortable') }}</span></label>
          <div class="btn-group tb-align" role="group">
            <button v-for="a in aligns" :key="a.icon" type="button" class="btn btn-sm tb-btn" :class="{ active: table.align === a.value }"
              :title="a.label" :aria-label="a.label" :aria-pressed="table.align === a.value" @click="table.align = a.value"><i :class="`ti ti-${a.icon}`"></i></button>
          </div>
        </div>

        <pre class="tb-code" dir="ltr">{{ code }}</pre>
      </template>
    </div>
  </ZModal>
</template>

<style scoped>
.tb-dlg { width: min(56rem, calc(100vw - 1rem)); max-height: calc(100vh - 1rem); }
.tb-dlg :deep(.z-dlg-text) { flex: 1 1 auto; min-width: 0; white-space: normal; }
.tb { display: flex; flex-direction: column; gap: .6rem; min-width: 0; margin-top: .35rem; }
.tb-pickwrap { display: flex; flex-wrap: wrap; gap: 1rem; align-items: flex-start; }
.tb-pick { display: grid; grid-template-columns: repeat(10, 1.35rem); gap: 3px; }
.tb-sq { width: 1.35rem; height: 1.35rem; padding: 0; border: 1px solid var(--z-border-strong, var(--z-border)); border-radius: 4px; background: var(--z-surface, #fff); }
.tb-sq.on { background: color-mix(in srgb, var(--z-brand) 22%, transparent); border-color: var(--z-brand); }
.tb-side { display: flex; flex-direction: column; gap: .5rem; min-width: 9rem; }
.tb-dim { font-size: 1.1rem; }
.tb-num { display: flex; align-items: center; justify-content: space-between; gap: .5rem; font-size: .875rem; }
.tb-num input { width: 5rem; }
.tb-ta { font-family: ui-monospace, Consolas, monospace; font-size: .8rem; }
.tb-pasterow { justify-content: space-between; align-items: center; }
.tb-bar { display: flex; flex-wrap: wrap; gap: .35rem; }
.tb-group { display: flex; gap: 1px; padding: 2px; border: 1px solid var(--z-border); border-radius: 8px; }
.tb-btn { padding: .2rem .4rem; line-height: 1; border: 0; background: transparent; color: var(--z-fg); }
.tb-btn i { font-size: 1.05rem; }
.tb-btn:hover:not(:disabled) { background: var(--z-hover, var(--z-brand-soft)); }
.tb-btn.active { background: color-mix(in srgb, var(--z-brand) 14%, transparent); color: var(--z-brand); }
.tb-btn:disabled { opacity: .35; }
.tb-scroll { overflow: auto; max-height: 45vh; border: 1px solid var(--z-border); border-radius: 8px; }
.tb-grid { border-collapse: collapse; min-width: 100%; }
.tb-grid td { border: 1px solid var(--z-border); padding: 0; min-width: 6.5rem; vertical-align: top; }
.tb-grid td.is-h { background: var(--z-brand-soft); }
.tb-grid td.is-h .tb-in { font-weight: 650; text-align: center; }
.tb-grid td.is-gap { background: repeating-linear-gradient(45deg, transparent 0 6px, var(--z-border) 6px 7px); }
.tb-grid td.is-sel { outline: 2px solid var(--z-brand); outline-offset: -2px; }
.tb-cap { caption-side: top; padding: .25rem .5rem; font-weight: 650; text-align: center; color: var(--z-fg); }
.tb-in { display: block; width: 100%; min-height: 2rem; padding: .3rem .45rem; border: 0; background: transparent; color: var(--z-fg); font: inherit; font-size: .875rem; resize: vertical; }
.tb-in:focus { outline: none; }
.tb-opts { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem .9rem; }
.tb-capin { flex: 1 1 12rem; min-width: 0; }
.tb-align { border: 1px solid var(--z-border); border-radius: 8px; padding: 2px; }
.tb-code { margin: 0; max-height: 9rem; overflow: auto; padding: .5rem .65rem; border-radius: 8px; background: var(--z-brand-soft); font-size: .75rem; white-space: pre; }
@media (max-width: 767.98px) {
  .tb-dlg :deep(.z-dlg-ico) { display: none; }
  .tb-grid td { min-width: 5rem; }
  .tb-scroll { max-height: 40vh; }
}
</style>
