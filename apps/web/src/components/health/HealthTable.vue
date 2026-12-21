<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import { countBy, scoreLook, type Row } from './shared';

const props = defineProps<{ rows: Row[]; selected: string }>();
const emit = defineEmits<{ open: [title: string] }>();
type Key = 'title' | 'score' | 'high' | 'medium';
const key = ref<Key>('score');
const asc = ref(true);

const sorted = computed(() => {
  const v = (r: Row) => (key.value === 'title' ? r.title : key.value === 'score' ? (r.report ? r.report.score : 999) : countBy(r.report, key.value));
  return [...props.rows].sort((a, b) => {
    const x = v(a);
    const y = v(b);
    const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
    return asc.value ? c : -c;
  });
});
function sortBy(k: Key) {
  if (key.value === k) asc.value = !asc.value;
  else { key.value = k; asc.value = k === 'title' || k === 'score'; }
}
const arrow = (k: Key) => (key.value === k ? (asc.value ? 'ti-sort-ascending' : 'ti-sort-descending') : 'ti-arrows-sort');
</script>

<template>
  <div class="table-responsive wi-htable">
    <table class="table card-table table-vcenter">
      <thead>
        <tr>
          <th><button type="button" class="btn btn-link p-0" @click="sortBy('title')">{{ t('Page') }} <i class="ti" :class="arrow('title')"></i></button></th>
          <th><button type="button" class="btn btn-link p-0" @click="sortBy('score')">{{ t('Score') }} <i class="ti" :class="arrow('score')"></i></button></th>
          <th><button type="button" class="btn btn-link p-0" @click="sortBy('high')">{{ t('High') }} <i class="ti" :class="arrow('high')"></i></button></th>
          <th><button type="button" class="btn btn-link p-0" @click="sortBy('medium')">{{ t('Medium') }} <i class="ti" :class="arrow('medium')"></i></button></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in sorted" :key="r.title" :class="{ 'is-sel': r.title === selected }" @click="r.report && emit('open', r.title)">
          <td class="wi-htable-title"><button type="button" class="btn btn-link p-0 text-start" :disabled="!r.report">{{ r.title }}</button><div v-if="r.error" class="wi-hint small">{{ r.error }}</div></td>
          <td>
            <span v-if="r.report" class="wi-score-pill wm-tint" :data-wm="scoreLook(r.report.score).wm"><i :class="`ti ti-${scoreLook(r.report.score).icon}`" aria-hidden="true"></i>{{ r.report.score }}</span>
            <i v-else-if="r.state === 'waiting'" class="ti ti-loader-2 wi-spin" :aria-label="t('Waiting')"></i>
            <span v-else class="badge bg-red-lt"><i class="ti ti-alert-circle me-1"></i>{{ t('Error') }}</span>
          </td>
          <td>{{ r.report ? countBy(r.report, 'high') : '' }}</td>
          <td>{{ r.report ? countBy(r.report, 'medium') : '' }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.wi-htable { max-height: 520px; overflow-y: auto; }
.wi-htable tr { cursor: pointer; }
.wi-htable tr.is-sel { background: var(--wm-soft, var(--z-bg-muted, #f1f3f5)); }
.wi-htable-title { overflow-wrap: anywhere; min-width: 8rem; }
.wi-score-pill { display: inline-flex; align-items: center; gap: .25rem; padding: .1rem .5rem; border-radius: 999px; font-weight: 600; }
</style>
