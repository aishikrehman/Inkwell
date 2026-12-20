<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import { pageLabels, pagelistTag, type PageRange, type RangeStyle } from './pagelist';

const props = defineProps<{ modelValue: PageRange[]; count: number; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [list: PageRange[]] }>();

const STYLES: { value: RangeStyle; label: string }[] = [
  { value: 'normal', label: 'Numbers' },
  { value: 'roman', label: 'Roman (i, ii)' },
  { value: 'highroman', label: 'Roman (I, II)' },
  { value: 'empty', label: 'Blank (no number)' },
  { value: 'label', label: 'Own label' },
];

let seq = 1000;
const front = ref<number | null>(null);
const copied = ref(false);
const showAll = ref(false);

const tag = computed(() => pagelistTag(props.modelValue));
const labels = computed(() => pageLabels(props.modelValue, Math.min(props.count || 0, 2000)));
const shownLabels = computed(() => (showAll.value ? labels.value : labels.value.slice(0, 60)));
const bad = (r: PageRange) => !Number.isInteger(r.from) || !Number.isInteger(r.to) || r.from < 1 || r.to < r.from || (props.count > 0 && r.to > props.count);

function update(list: PageRange[]) {
  emit('update:modelValue', list);
}

function addRange() {
  const last = props.modelValue.reduce((m, r) => Math.max(m, Number(r.to) || 0), 0);
  const from = Math.min(last + 1, props.count || last + 1);
  update([...props.modelValue, { id: seq++, from, to: Math.max(from, props.count || from), style: 'normal', start: null, label: '' }]);
}

function remove(id: number) {
  update(props.modelValue.filter((r) => r.id !== id));
}

function applyFront() {
  const n = Number(front.value);
  if (!Number.isInteger(n) || n < 1) return;
  const list: PageRange[] = [{ id: seq++, from: 1, to: n, style: 'roman', start: 1, label: '' }];
  if (!props.count || n < props.count) list.push({ id: seq++, from: n + 1, to: props.count || n + 1, style: 'normal', start: 1, label: '' });
  update(list);
}

async function copy() {
  try {
    await navigator.clipboard.writeText(tag.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1500);
  } catch {}
}
</script>

<template>
  <div class="wi-pl">
    <div class="wi-actions wi-flush-top">
      <label class="wi-pl-front">{{ t('Front matter pages') }} <input v-model.number="front" class="form-control form-control-sm" type="number" min="1" :max="count || undefined" :disabled="disabled" /></label>
      <button type="button" class="btn btn-sm" :disabled="disabled || !front" @click="applyFront"><i class="ti ti-wand me-1"></i>{{ t('Roman, then 1, 2, 3…') }}</button>
    </div>

    <div class="wi-pl-rows">
      <fieldset v-for="r in modelValue" :key="r.id" class="wi-pl-row" :class="{ 'is-bad': bad(r) }" :disabled="disabled">
        <label class="wi-pl-num">{{ t('From page') }} <input v-model.number="r.from" class="form-control form-control-sm" type="number" min="1" /></label>
        <label class="wi-pl-num">{{ t('To page') }} <input v-model.number="r.to" class="form-control form-control-sm" type="number" min="1" /></label>
        <label class="wi-pl-style">{{ t('Shown as') }}
          <select v-model="r.style" class="form-select form-select-sm">
            <option v-for="st in STYLES" :key="st.value" :value="st.value">{{ t(st.label) }}</option>
          </select>
        </label>
        <label v-if="r.style === 'label'" class="wi-pl-label">{{ t('Label') }} <input v-model="r.label" class="form-control form-control-sm" maxlength="40" /></label>
        <label v-else-if="r.style !== 'empty'" class="wi-pl-num">{{ t('Start at') }} <input class="form-control form-control-sm" type="number" min="1" :value="r.start ?? ''" @input="r.start = ($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : null" /></label>
        <button type="button" class="btn btn-sm btn-icon btn-ghost-danger wi-pl-x" :aria-label="t('Remove')" @click="remove(r.id)"><i class="ti ti-x"></i></button>
      </fieldset>
    </div>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm" :disabled="disabled" @click="addRange"><i class="ti ti-plus me-1"></i>{{ t('Add a range') }}</button>
    </div>

    <div class="wi-pl-out">
      <code class="wi-pl-tag">{{ tag }}</code>
      <button type="button" class="btn btn-sm btn-ghost-secondary" @click="copy"><i :class="copied ? 'ti ti-check me-1' : 'ti ti-copy me-1'"></i>{{ copied ? t('Copied') : t('Copy') }}</button>
    </div>
    <template v-if="labels.length">
      <p class="wi-hint">{{ t('How the pages will be numbered') }}</p>
      <div class="wi-pl-strip">
        <span v-for="(l, i) in shownLabels" :key="i" class="wi-pl-chip" :class="{ 'is-empty': !l }" :title="t('Page {n} of the file', { n: i + 1 })"><small>{{ i + 1 }}</small>{{ l || '–' }}</span>
      </div>
      <button v-if="labels.length > 60" type="button" class="btn btn-sm btn-ghost-secondary mt-2" @click="showAll = !showAll">{{ showAll ? t('Show fewer') : t('Show all {n}', { n: labels.length }) }}</button>
    </template>
  </div>
</template>

<style scoped>
.wi-pl-front { display: inline-flex; align-items: center; gap: .35rem; font-size: .875rem; }
.wi-pl-front input { width: 5rem; }
.wi-pl-rows { display: flex; flex-direction: column; gap: .5rem; margin-top: .5rem; }
.wi-pl-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: .5rem; border: 1px solid var(--z-border); border-radius: 8px; padding: .5rem; margin: 0; min-width: 0; }
.wi-pl-row.is-bad { border-color: var(--z-red); }
.wi-pl-row label { display: flex; flex-direction: column; gap: .15rem; font-size: .75rem; color: var(--z-fg-muted); }
.wi-pl-num input { width: 5rem; }
.wi-pl-style { flex: 1 1 9rem; min-width: 0; }
.wi-pl-label { flex: 1 1 7rem; min-width: 0; }
.wi-pl-x { margin-inline-start: auto; }
.wi-pl-out { display: flex; align-items: flex-start; gap: .5rem; margin: .75rem 0 .5rem; }
.wi-pl-tag { flex: 1 1 auto; min-width: 0; display: block; padding: .5rem .65rem; background: var(--z-bg-muted, #f4f4f4); border-radius: 6px; overflow-wrap: anywhere; white-space: pre-wrap; font-size: .8rem; }
.wi-pl-strip { display: flex; flex-wrap: wrap; gap: .25rem; margin-top: .35rem; }
.wi-pl-chip { display: inline-flex; flex-direction: column; align-items: center; min-width: 2.4rem; padding: .15rem .3rem; border: 1px solid var(--z-border); border-radius: 6px; font-size: .8rem; line-height: 1.1; }
.wi-pl-chip small { color: var(--z-fg-muted); font-size: .65rem; }
.wi-pl-chip.is-empty { color: var(--z-fg-muted); border-style: dashed; }
</style>
