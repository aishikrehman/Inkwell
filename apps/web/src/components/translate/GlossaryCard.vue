<script setup lang="ts">
import { ref } from 'vue';
import { t } from '@/lib/i18n';
import { csv, downloadText } from '@/lib/settings';
import ZFold from '@/components/z/ZFold.vue';
import { parseGlossary, type GlossaryEntry } from './cx';

const props = defineProps<{ from: string; to: string }>();
const list = defineModel<GlossaryEntry[]>({ required: true });
const emit = defineEmits<{ apply: [] }>();

const from = ref('');
const to = ref('');
const error = ref('');
const file = ref<HTMLInputElement | null>(null);

function add() {
  const f = from.value.trim();
  const v = to.value.trim();
  if (!f || !v) return;
  list.value = [...list.value.filter((g) => g.from.toLowerCase() !== f.toLowerCase()), { from: f, to: v }];
  from.value = '';
  to.value = '';
}
function remove(i: number) { list.value = list.value.filter((_, j) => j !== i); }
function exportAs(kind: 'json' | 'csv') {
  const name = `glossary-${props.from}-${props.to}`;
  if (kind === 'json') downloadText(`${name}.json`, JSON.stringify({ from: props.from, to: props.to, terms: list.value }, null, 2), 'application/json');
  else downloadText(`${name}.csv`, csv([['from', 'to'], ...list.value.map((g) => [g.from, g.to])]), 'text/csv');
}
async function importFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  error.value = '';
  try {
    const got = parseGlossary(await f.text());
    if (!got.length) throw new Error(t('No terms found in this file.'));
    const seen = new Map(list.value.map((g) => [g.from.toLowerCase(), g]));
    for (const g of got) seen.set(g.from.toLowerCase(), g);
    list.value = [...seen.values()];
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (file.value) file.value.value = '';
  }
}
</script>

<template>
  <ZFold :title="t('Glossary')" icon="book-2" :description="t('{n} terms', { n: list.length })" data-wm="green">
      <div class="wi-tr-gl">
        <p class="wi-hint m-0">{{ props.from }} → {{ props.to }} · {{ t('Kept in this browser') }}</p>
        <form class="wi-tr-gl-add" @submit.prevent="add">
          <input v-model="from" class="form-control" :placeholder="t('Source term')" :aria-label="t('Source term')" :lang="props.from" />
          <input v-model="to" class="form-control" :placeholder="t('Translation')" :aria-label="t('Translation')" :lang="props.to" />
          <button type="submit" class="btn" :disabled="!from.trim() || !to.trim()" :aria-label="t('Add')"><i class="ti ti-plus"></i></button>
        </form>
        <ul v-if="list.length" class="wi-tr-gl-list list-unstyled">
          <li v-for="(g, i) in list" :key="g.from">
            <span class="wi-tr-gl-t" :lang="props.from">{{ g.from }}</span>
            <i class="ti ti-arrow-right wi-hint"></i>
            <span class="wi-tr-gl-t" :lang="props.to">{{ g.to }}</span>
            <button type="button" class="btn btn-sm btn-icon btn-ghost-danger ms-auto" :aria-label="t('Remove')" :title="t('Remove')" @click="remove(i)"><i class="ti ti-trash"></i></button>
          </li>
        </ul>
        <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
        <div class="wi-tr-gl-bar">
          <button type="button" class="btn btn-sm" :disabled="!list.length" @click="emit('apply')"><i class="ti ti-replace me-1"></i>{{ t('Apply to the translation') }}</button>
          <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="!list.length" @click="exportAs('json')"><i class="ti ti-download me-1"></i>JSON</button>
          <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="!list.length" @click="exportAs('csv')"><i class="ti ti-download me-1"></i>CSV</button>
          <label class="btn btn-sm btn-ghost-secondary mb-0"><i class="ti ti-upload me-1"></i>{{ t('Import') }}<input ref="file" type="file" accept=".json,.csv,.tsv,.txt" class="d-none" @change="importFile" /></label>
        </div>
      </div>
    </ZFold>
</template>

<style scoped>
.wi-tr-gl { display: flex; flex-direction: column; gap: .75rem; }
.wi-tr-gl-add { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: .5rem; }
.wi-tr-gl-add .btn { min-height: 40px; min-width: 40px; }
.wi-tr-gl-list { margin: 0; max-height: 16rem; overflow-y: auto; }
.wi-tr-gl-list li { display: flex; align-items: center; gap: .5rem; padding: .25rem 0; border-bottom: 1px solid var(--z-hair, var(--z-border)); }
.wi-tr-gl-t { min-width: 0; overflow-wrap: anywhere; }
.wi-tr-gl-bar { display: flex; flex-wrap: wrap; gap: .375rem; }
</style>
