<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { WikiRef } from '@wi/shared';
import { t } from '@/lib/i18n';
import { source, sourceWiki, target, targetWiki, wikis, wikisError, wikisLoading } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZLookup, { type LookupItem } from '@/components/z/ZLookup.vue';
import SiteToolNote from '@/components/SiteToolNote.vue';

const targetInput = ref(target.value);
const sourceInput = ref(source.value);
watch(target, (v) => { if (v !== targetInput.value) targetInput.value = v; });
watch(source, (v) => { if (v !== sourceInput.value) sourceInput.value = v; });

function items(query: string): LookupItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return wikis.value.slice(0, 50).map(toItem);
  const prefix: WikiRef[] = [];
  const rest: WikiRef[] = [];
  for (const w of wikis.value) {
    const db = w.dbname.toLowerCase();
    if (db.startsWith(q)) prefix.push(w);
    else if (db.includes(q) || w.name.toLowerCase().includes(q) || w.url.toLowerCase().includes(q)) rest.push(w);
  }
  prefix.sort((a, b) => a.dbname.length - b.dbname.length || a.dbname.localeCompare(b.dbname));
  return [...prefix, ...rest].slice(0, 50).map(toItem);
}
function toItem(w: WikiRef): LookupItem {
  return { value: w.dbname, label: w.dbname, sub: `— ${w.name}` };
}
function commit(which: 'target' | 'source') {
  const s = (which === 'target' ? targetInput.value : sourceInput.value).trim().toLowerCase();
  const hit = wikis.value.find((w) => w.dbname.toLowerCase() === s);
  if (hit) picked(which, hit.dbname);
}
const targetItems = computed(() => items(targetInput.value));
const sourceItems = computed(() => items(sourceInput.value));

function typed(which: 'target' | 'source', v: string) {
  if (which === 'target') targetInput.value = v; else sourceInput.value = v;
  const hit = wikis.value.find((w) => w.dbname === v.trim().toLowerCase());
  if (hit) {
    if (which === 'target') target.value = hit.dbname; else source.value = hit.dbname;
  }
}
function picked(which: 'target' | 'source', s: string) {
  if (which === 'target') { target.value = s; targetInput.value = s; } else { source.value = s; sourceInput.value = s; }
}
const bad = (input: string, wiki: WikiRef | null) => (input && !wiki && wikis.value.length ? t('Unknown wiki') : '');
const help = (wiki: WikiRef | null, fallback: string) => (wiki ? `${wiki.name} · ${wiki.url.replace(/^https?:\/\//, '')}` : t(fallback));
function enter(which: 'target' | 'source', e: KeyboardEvent) { if (e.key === 'Enter') commit(which); }
</script>

<template>
  <div class="card wi-choosers">
    <div class="card-body">
      <ZField :label="t('Target wiki')" :help="help(targetWiki, 'The wiki whose pages are changed')" :error="bad(targetInput, targetWiki)">
        <ZLookup :model-value="targetInput" :items="targetItems" icon="target-arrow" :label="t('Target wiki')" :placeholder="t('Type a wiki, e.g. its code')" :invalid="!!bad(targetInput, targetWiki)" :no-results="t('No matching wiki')"
          @update:model-value="typed('target', $event)" @select="picked('target', $event)" @blur="commit('target')" @keydown="enter('target', $event)" />
      </ZField>
      <ZField :label="t('Source wiki')" :help="help(sourceWiki, 'The wiki that links and pages come from')" :error="bad(sourceInput, sourceWiki)">
        <ZLookup :model-value="sourceInput" :items="sourceItems" icon="world" :label="t('Source wiki')" :placeholder="t('Type a wiki, e.g. its code')" :invalid="!!bad(sourceInput, sourceWiki)" :no-results="t('No matching wiki')"
          @update:model-value="typed('source', $event)" @select="picked('source', $event)" @blur="commit('source')" @keydown="enter('source', $event)" />
      </ZField>
      <p v-if="wikisLoading" class="wi-wide wi-hint">{{ t('Loading the list of wikis…') }}</p>
      <p v-else-if="wikisError" class="wi-wide wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ t('Could not load the list of wikis.') }}</span></p>
      <SiteToolNote class="wi-wide mb-0" />
    </div>
  </div>
</template>
