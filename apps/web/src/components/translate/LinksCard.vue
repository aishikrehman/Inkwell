<script setup lang="ts">
import { computed } from 'vue';
import type { WikiRef } from '@wi/shared';
import { t } from '@/lib/i18n';
import { pageUrl } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import type { CxLoaded, RedMode } from './cx';

const props = defineProps<{ data: CxLoaded; red: Record<string, RedMode>; wiki: WikiRef; src: WikiRef }>();
const ill = defineModel<string>('ill', { required: true });

const MODES: { value: RedMode; label: string }[] = [
  { value: 'translate', label: 'Red link' },
  { value: 'ill', label: 'Interlanguage link' },
  { value: 'plain', label: 'Plain text' },
];
const mapped = computed(() => props.data.changes.length);
const redTemplates = computed(() => props.data.redPages.filter((p) => p.kind === 'template'));
const redCats = computed(() => props.data.redPages.filter((p) => p.kind === 'category'));

function setAll(mode: RedMode) { for (const k of Object.keys(props.red)) props.red[k] = mode; }
</script>

<template>
  <div class="card" data-wm="blue">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-link me-2"></i>{{ t('Links') }}</h3></div>
    <div class="card-body">
      <div class="wi-tr-stats">
        <span class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('{n} mapped', { n: mapped }) }}</span>
        <span class="badge" :class="data.redLinks.length ? 'bg-red-lt' : 'bg-green-lt'"><i class="ti me-1" :class="data.redLinks.length ? 'ti-unlink' : 'ti-circle-check'"></i>{{ t('{n} red links', { n: data.redLinks.length }) }}</span>
        <span v-if="data.redPages.length" class="badge bg-red-lt"><i class="ti ti-alert-circle me-1"></i>{{ t('{n} missing templates or categories', { n: data.redPages.length }) }}</span>
      </div>

      <template v-if="data.redLinks.length">
        <ZField :label="t('Interlanguage-link template')" :help="t('Used for red links set to Interlanguage link. Kept for this wiki.')" class="mt-3">
          <input v-model="ill" class="form-control" list="wi-tr-ill" spellcheck="false" />
          <datalist id="wi-tr-ill"><option v-for="w in data.wrappers" :key="w" :value="w" /></datalist>
        </ZField>
        <div class="wi-tr-all">
          <span class="wi-hint">{{ t('All red links') }}:</span>
          <button v-for="m in MODES" :key="m.value" type="button" class="btn btn-sm btn-ghost-secondary" :disabled="m.value === 'ill' && !ill.trim()" @click="setAll(m.value)">{{ t(m.label) }}</button>
        </div>
        <ul class="wi-tr-red list-unstyled">
          <li v-for="r in data.redLinks" :key="r.title">
            <a :href="pageUrl(src, r.title)" target="_blank" rel="noopener" class="wi-tr-redname"><i class="ti ti-unlink me-1"></i>{{ r.title }}</a>
            <span v-if="r.count > 1" class="wi-hint">×{{ r.count }}</span>
            <select v-model="red[r.title]" class="form-select form-select-sm" :aria-label="r.title">
              <option v-for="m in MODES" :key="m.value" :value="m.value" :disabled="m.value === 'ill' && !ill.trim()">{{ t(m.label) }}</option>
            </select>
          </li>
        </ul>
        <p class="form-hint">{{ t('Changes apply the next time a section is machine translated.') }}</p>
      </template>

      <ZFold v-if="data.redPages.length" :title="t('Missing on this wiki')" icon="alert-circle">
        <ul class="wi-tr-list list-unstyled">
          <li v-for="p in redTemplates" :key="p.title"><span class="badge bg-red-lt me-1"><i class="ti ti-puzzle me-1"></i>{{ t('Template') }}</span><a :href="pageUrl(wiki, p.title)" target="_blank" rel="noopener">{{ p.title }}</a></li>
          <li v-for="p in redCats" :key="p.title"><span class="badge bg-red-lt me-1"><i class="ti ti-tags me-1"></i>{{ t('Category') }}</span>{{ p.title }} <span class="wi-hint">· {{ t('left out') }}</span></li>
        </ul>
      </ZFold>

      <ZFold v-if="data.params.length" :title="t('Template parameters')" icon="puzzle">
        <div v-for="p in data.params" :key="p.template" class="wi-tr-param">
          <strong>{{ p.template }}</strong>
          <div v-if="p.renamed.length" class="wi-tr-chips">
            <span v-for="[a, b] in p.renamed" :key="a" class="badge bg-green-lt">{{ a }} → {{ b }}</span>
          </div>
          <div v-if="p.unknown.length" class="wi-tr-chips">
            <span v-for="u in p.unknown" :key="u" class="badge bg-yellow-lt" :title="t('Not known by the local template')"><i class="ti ti-help me-1"></i>{{ u }}</span>
          </div>
        </div>
      </ZFold>
    </div>
  </div>
</template>

<style scoped>
.wi-tr-stats, .wi-tr-chips, .wi-tr-all { display: flex; flex-wrap: wrap; gap: .375rem; align-items: center; }
.wi-tr-all { margin: .5rem 0; }
.wi-tr-red { display: flex; flex-direction: column; gap: .5rem; max-height: 22rem; overflow-y: auto; margin: 0; }
.wi-tr-red li { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.wi-tr-redname { color: var(--z-red); min-width: 0; overflow-wrap: anywhere; flex: 1 1 8rem; }
.wi-tr-red .form-select { width: auto; min-height: 40px; }
.wi-tr-list li { padding: .25rem 0; overflow-wrap: anywhere; }
.wi-tr-param { padding: .5rem 0; display: flex; flex-direction: column; gap: .375rem; overflow-wrap: anywhere; }
</style>
