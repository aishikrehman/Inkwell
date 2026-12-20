<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import type { TermLanguage } from './terms';

const props = defineProps<{ languages: TermLanguage[]; modelValue: string[]; max: number }>();
const emit = defineEmits<{ 'update:modelValue': [codes: string[]] }>();

const query = ref('');
const byCode = computed(() => new Map(props.languages.map((l) => [l.code, l])));
const matches = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = q
    ? props.languages.filter((l) => l.code.toLowerCase().startsWith(q) || l.name.toLowerCase().includes(q) || l.autonym.toLowerCase().includes(q))
    : props.languages;
  return list.slice(0, 200);
});
const full = computed(() => props.modelValue.length >= props.max);

function toggle(code: string) {
  const has = props.modelValue.includes(code);
  if (!has && full.value) return;
  emit('update:modelValue', has ? props.modelValue.filter((c) => c !== code) : [...props.modelValue, code]);
}
function addTyped() {
  const q = query.value.trim().toLowerCase();
  const hit = byCode.value.get(q) || matches.value[0];
  if (hit && !props.modelValue.includes(hit.code)) toggle(hit.code);
  query.value = '';
}
function move(code: string, by: number) {
  const list = [...props.modelValue];
  const i = list.indexOf(code);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  emit('update:modelValue', list);
}
const label = (code: string) => {
  const l = byCode.value.get(code);
  return l ? `${code} · ${l.autonym || l.name}` : code;
};
</script>

<template>
  <div class="wi-lab-langs">
    <div v-if="modelValue.length" class="wi-chips">
      <span v-for="(code, i) in modelValue" :key="code" class="badge bg-blue-lt wi-lab-chip">
        <button type="button" class="btn-link" :aria-label="t('Move left')" :disabled="i === 0" @click="move(code, -1)"><i class="ti ti-chevron-left"></i></button>
        <span :title="byCode.get(code)?.name">{{ label(code) }}</span>
        <button type="button" class="btn-link" :aria-label="t('Remove')" @click="toggle(code)"><i class="ti ti-x"></i></button>
      </span>
    </div>
    <div class="wi-row">
      <input v-model="query" class="form-control" type="search" :placeholder="t('Search languages by code or name')" @keydown.enter.prevent="addTyped" />
      <button v-if="modelValue.length" type="button" class="btn btn-ghost-secondary" @click="emit('update:modelValue', [])">{{ t('Clear') }}</button>
    </div>
    <div class="form-hint">{{ t('{n} of at most {max} chosen', { n: modelValue.length, max }) }}</div>
    <div class="list-group wi-lab-langlist">
      <label v-for="l in matches" :key="l.code" class="list-group-item form-check">
        <input class="form-check-input" type="checkbox" :checked="modelValue.includes(l.code)" :disabled="full && !modelValue.includes(l.code)" @change="toggle(l.code)" />
        <span class="form-check-label"><code>{{ l.code }}</code> {{ l.name }}<span v-if="l.autonym && l.autonym !== l.name" class="text-secondary"> · {{ l.autonym }}</span></span>
      </label>
      <div v-if="!matches.length" class="list-group-item text-secondary">{{ t('No language matches.') }}</div>
    </div>
  </div>
</template>

<style scoped>
.wi-lab-chip { display: inline-flex; align-items: center; gap: .2rem; font-weight: 500; }
.wi-lab-chip .btn-link { border: 0; background: none; padding: 0; color: inherit; cursor: pointer; line-height: 1; }
.wi-lab-chip .btn-link:disabled { opacity: .3; cursor: default; }
.wi-lab-langlist { max-height: 14rem; overflow: auto; margin-top: .5rem; }
.wi-lab-langlist .list-group-item { display: flex; gap: .5rem; align-items: center; padding: .35rem .75rem; margin: 0; cursor: pointer; }
.wi-lab-langlist .form-check-input { margin: 0; flex: none; float: none; }
</style>
