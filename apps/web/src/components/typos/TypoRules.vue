<script setup lang="ts">
import { ref } from 'vue';
import { t } from '@/lib/i18n';
import ZField from '@/components/z/ZField.vue';
import type { ListSource, ListStatus } from './types';

const props = defineProps<{ wiki: string; isBn: boolean; defaultList: { page: string | null; rules: number } | null; status: ListStatus[]; ignored: number }>();
const emit = defineEmits<{ clearIgnored: [] }>();
const lists = defineModel<ListSource[]>('lists', { required: true });
const rules = defineModel<string>('rules', { required: true });
const nukta = defineModel<boolean>('nukta', { required: true });
const aggressive = defineModel<boolean>('aggressive', { required: true });
const localizeOn = defineModel<boolean>('localizeOn', { required: true });

const addWiki = ref('');
const addPage = ref('');

function shown(): ListSource[] {
  return lists.value.length ? lists.value : [{ wiki: props.wiki, page: null }];
}
function add() {
  const w = addWiki.value.trim().toLowerCase();
  if (!/^[a-z0-9_]{2,40}$/.test(w)) return;
  const page = addPage.value.trim() || null;
  const base = shown();
  if (!base.some((x) => x.wiki === w && x.page === page)) lists.value = [...base, { wiki: w, page }].slice(0, 5);
  addWiki.value = '';
  addPage.value = '';
}
function remove(i: number) {
  lists.value = shown().filter((_, j) => j !== i);
}
function statusOf(x: ListSource): ListStatus | undefined {
  return props.status.find((s) => s.wiki === x.wiki && (x.page === null || s.page === x.page));
}
</script>

<template>
  <div class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-list-details me-1"></i>{{ t('Rules') }}</h3></div>
    <div class="card-body">
      <ZField :label="t('Typo lists')" :help="t('RegExTypoFix lists (AutoWikiBrowser/Typos). Without a page, the wiki\'s own list is used.')">
        <ul class="list-group list-group-flush wi-typos-lists">
          <li v-for="(x, i) in shown()" :key="`${x.wiki}|${x.page}`" class="list-group-item">
            <span class="wi-grow"><code>{{ x.wiki }}</code> {{ x.page || (x.wiki === wiki && defaultList?.page) || t('own list') }}</span>
            <template v-if="statusOf(x)">
              <span v-if="statusOf(x)!.error" class="badge bg-orange-lt"><i class="ti ti-alert-triangle me-1"></i>{{ statusOf(x)!.error === 'nolist' ? t('No list') : t('Failed') }}</span>
              <span v-else class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('{n} rules', { n: statusOf(x)!.rules }) }}</span>
            </template>
            <span v-else-if="x.wiki === wiki && !x.page && defaultList" class="badge" :class="defaultList.page ? 'bg-green-lt' : 'bg-orange-lt'">
              <i class="ti me-1" :class="defaultList.page ? 'ti-circle-check' : 'ti-alert-triangle'"></i>{{ defaultList.page ? t('{n} rules', { n: defaultList.rules }) : t('No list') }}
            </span>
            <button v-if="shown().length > 1 || lists.length" type="button" class="btn btn-sm btn-ghost-secondary" :aria-label="t('Remove')" @click="remove(i)"><i class="ti ti-x"></i></button>
          </li>
        </ul>
        <div class="wi-typos-add">
          <input v-model="addWiki" class="form-control" :placeholder="t('Wiki, e.g. enwiki')" :aria-label="t('Wiki')" @keydown.enter.prevent="add" />
          <input v-model="addPage" class="form-control" :placeholder="t('Page (optional)')" :aria-label="t('Page')" @keydown.enter.prevent="add" />
          <button type="button" class="btn" :disabled="!addWiki.trim()" @click="add"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
        </div>
      </ZField>

      <ZField :label="t('My rules')" :help="t('One per line: find => replace. Regular expressions as in RegExTypoFix. Kept in this browser for this wiki.')">
        <textarea v-model="rules" class="form-control wi-typos-rules" rows="4" spellcheck="false" placeholder="\b(T|t)eh\b => $1he"></textarea>
      </ZField>

      <div v-if="isBn" class="wi-typos-group">
        <div class="form-label">{{ t('Spelling consistency') }}</div>
        <label class="form-check"><input v-model="nukta" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Treat য়/য and ড়/র as the same') }}</span></label>
        <label class="form-check"><input v-model="aggressive" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Also ণ/ন, শ/ষ/স, জ/য (more groups)') }}</span></label>
      </div>

      <label v-if="!isBn" class="form-check"><input v-model="localizeOn" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Bangla localisation of digits, dates and punctuation') }}</span></label>

      <p v-if="ignored" class="wi-hint wi-typos-ign">
        <i class="ti ti-eye-off me-1"></i>{{ t('{n} fixes ignored', { n: ignored }) }}
        <button type="button" class="btn btn-sm" @click="emit('clearIgnored')">{{ t('Show again') }}</button>
      </p>
    </div>
  </div>
</template>

<style scoped>
.wi-typos-lists .list-group-item { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding-left: 0; padding-right: 0; overflow-wrap: anywhere; }
.wi-typos-add { display: grid; grid-template-columns: 1fr 1.4fr auto; gap: 0.5rem; margin-top: 0.5rem; }
@media (max-width: 480px) { .wi-typos-add { grid-template-columns: 1fr; } }
.wi-typos-rules { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.85rem; }
.wi-typos-group { margin: 1rem 0; }
.wi-typos-ign { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 1rem 0 0; }
</style>
