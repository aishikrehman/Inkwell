<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import { visible, type Hit } from './types';

const props = defineProps<{ hits: (Hit & { on: boolean })[] }>();
const emit = defineEmits<{ ignore: [h: Hit] }>();

const PAGE = 100;
const shown = ref(PAGE);
const chosen = computed(() => props.hits.filter((h) => h.on).length);
function setAll(on: boolean) {
  for (const h of props.hits) h.on = on;
}
const sourceLabel = (s: string) => (s === 'mine' ? t('My rules') : s.split(':')[0]);
</script>

<template>
  <div class="card">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-spell-check me-1"></i>{{ t('Typos') }} <span class="badge bg-blue-lt ms-1">{{ hits.length }}</span></h3>
    </div>
    <div class="card-body">
      <p v-if="!hits.length" class="wi-hint"><i class="ti ti-circle-check text-green me-1"></i>{{ t('No typos found.') }}</p>
      <template v-else>
        <div class="wi-actions">
          <span class="wi-hint">{{ t('{n} of {total} chosen', { n: chosen, total: hits.length }) }}</span>
          <button type="button" class="btn btn-sm" @click="setAll(true)">{{ t('Select all') }}</button>
          <button type="button" class="btn btn-sm" @click="setAll(false)">{{ t('Select none') }}</button>
        </div>
        <ul class="wi-th-list">
          <li v-for="h in hits.slice(0, shown)" :key="`${h.start}-${h.rule}-${h.source}`" :class="{ 'is-off': !h.on }">
            <label class="wi-th-row">
              <input v-model="h.on" class="form-check-input" type="checkbox" />
              <span class="wi-th-ctx"><span class="wi-th-muted">{{ h.before }}</span><del>{{ visible(h.from) }}</del><ins>{{ visible(h.to) }}</ins><span class="wi-th-muted">{{ h.after }}</span></span>
            </label>
            <span class="badge bg-secondary-lt" :title="h.word">{{ sourceLabel(h.source) }}</span>
            <button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Never suggest this fix again on this wiki')" @click="emit('ignore', h)"><i class="ti ti-eye-off"></i><span class="visually-hidden">{{ t('Ignore') }}</span></button>
          </li>
        </ul>
        <button v-if="hits.length > shown" type="button" class="btn btn-sm" @click="shown += PAGE">{{ t('Show {n} more', { n: Math.min(PAGE, hits.length - shown) }) }}</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.wi-th-list { list-style: none; margin: 0 0 0.5rem; padding: 0; max-height: 32rem; overflow: auto; }
.wi-th-list li { display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem 0; border-bottom: 1px solid var(--z-border); min-width: 0; }
.wi-th-list li.is-off { opacity: 0.65; }
.wi-th-row { display: flex; align-items: flex-start; gap: 0.6rem; flex: 1 1 auto; min-width: 0; min-height: 40px; cursor: pointer; margin: 0; }
.wi-th-row .form-check-input { margin-top: 0.3rem; flex: none; }
.wi-th-ctx { overflow-wrap: anywhere; line-height: 1.6; }
.wi-th-muted { color: var(--z-fg-muted); }
.wi-th-ctx del { background: color-mix(in srgb, var(--wm-red, #d73333) 14%, transparent); text-decoration: line-through; padding: 0 2px; border-radius: 3px; }
.wi-th-ctx ins { background: color-mix(in srgb, var(--wm-green, #14866d) 16%, transparent); text-decoration: none; padding: 0 2px; border-radius: 3px; margin-left: 2px; }
</style>
