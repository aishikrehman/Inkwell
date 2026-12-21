<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import type { StubFact } from './types';

const props = defineProps<{ facts: StubFact[]; qid: string }>();
const showIds = ref(false);
const copied = ref('');
const shown = computed(() => props.facts.filter((f) => showIds.value || !f.external));
const ids = computed(() => props.facts.filter((f) => f.external).length);

function line(f: StubFact) { return `${f.label}: ${f.values.join(', ')}`; }
async function copy(text: string, key: string) {
  try { await navigator.clipboard?.writeText(text); copied.value = key; setTimeout(() => { if (copied.value === key) copied.value = ''; }, 1500); } catch {}
}
</script>

<template>
  <div class="card" data-wm="green">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-database me-1"></i>{{ t('Wikidata facts') }}</h3>
      <div class="card-actions">
        <button type="button" class="btn btn-sm" :disabled="!shown.length" @click="copy(shown.map(line).join('\n'), '*')">
          <i class="ti me-1" :class="copied === '*' ? 'ti-check' : 'ti-copy'"></i>{{ copied === '*' ? t('Copied') : t('Copy all') }}
        </button>
      </div>
    </div>
    <div v-if="!facts.length" class="card-body text-secondary">{{ t('The item has no statements.') }}</div>
    <template v-else>
      <div class="card-body wi-facts-bar">
        <a :href="`https://www.wikidata.org/wiki/${qid}`" target="_blank" rel="noopener" class="badge bg-blue-lt">{{ qid }}</a>
        <label v-if="ids" class="form-check form-switch m-0">
          <input v-model="showIds" class="form-check-input" type="checkbox" />
          <span class="form-check-label">{{ t('Show identifiers ({n})', { n: ids }) }}</span>
        </label>
      </div>
      <ul class="list-group list-group-flush wi-facts">
        <li v-for="f in shown" :key="f.property" class="list-group-item wi-fact">
          <div class="wi-fact-k">
            <a :href="`https://www.wikidata.org/wiki/Property:${f.property}`" target="_blank" rel="noopener">{{ f.label }}</a>
          </div>
          <div class="wi-fact-v">{{ f.values.join(' · ') }}</div>
          <button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Copy')" @click="copy(line(f), f.property)">
            <i class="ti" :class="copied === f.property ? 'ti-check' : 'ti-copy'"></i><span class="visually-hidden">{{ t('Copy') }}</span>
          </button>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.wi-facts-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; padding-top: .75rem; padding-bottom: .75rem; }
.wi-facts { max-height: 55vh; overflow: auto; }
.wi-fact { display: grid; grid-template-columns: minmax(7rem, 35%) minmax(0, 1fr) auto; gap: .75rem; align-items: center; line-height: 1.5; }
.wi-fact-k { font-weight: 500; overflow-wrap: anywhere; }
.wi-fact-v { overflow-wrap: anywhere; }
.wi-fact .btn { min-width: 40px; min-height: 40px; }
@media (max-width: 575px) { .wi-fact { grid-template-columns: minmax(0, 1fr) auto; } .wi-fact-v { grid-column: 1; } }
</style>
