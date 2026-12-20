<script setup lang="ts">
import { ref } from 'vue';
import { t } from '@/lib/i18n';
import DisplayMenu from '@/components/shell/DisplayMenu.vue';
import { theme, wide } from '@/components/shell/theme';
import { PRESETS_KEY, SETTINGS_KEY, WIKI_KEY, LIST_KEY } from '@/lib/store';

const tabs = [
  { name: 'appearance', label: 'Appearance', icon: 'palette', test: (_: string) => false },
  { name: 'fixer', label: 'Link Fixer', icon: 'link', test: (k: string) => k === SETTINGS_KEY.fixer || k === WIKI_KEY.target || k === WIKI_KEY.source || k.startsWith('wi-extra:') || k === LIST_KEY },
  { name: 'importer', label: 'Importer', icon: 'download', test: (k: string) => k === SETTINGS_KEY.importer },
  { name: 'kitcat', label: 'kitCat', icon: 'category', test: (k: string) => k === SETTINGS_KEY.kitcat || k.startsWith('wi-kitcat') },
  { name: 'presets', label: 'Presets', icon: 'bookmarks', test: (k: string) => (Object.values(PRESETS_KEY) as string[]).includes(k) },
];
const active = ref('appearance');
const version = ref(0);

function keys(name: string): string[] {
  void version.value;
  const tab = tabs.find((x) => x.name === name);
  const out: string[] = [];
  if (!tab) return out;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && tab.test(k)) out.push(k);
    }
  } catch {}
  return out.sort();
}
function show(k: string): string {
  const raw = localStorage.getItem(k) || '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
function remove(list: string[]) {
  for (const k of list) localStorage.removeItem(k);
  version.value++;
}
</script>

<template>
  <div class="alert alert-info"><i class="ti ti-info-circle me-2"></i>{{ t('These settings are kept in this browser only.') }}</div>
  <div class="row g-3">
    <div class="col-lg-3">
      <div class="list-group">
        <button v-for="tab in tabs" :key="tab.name" type="button" class="list-group-item list-group-item-action d-flex align-items-center gap-2" :class="{ active: active === tab.name }" @click="active = tab.name">
          <i :class="`ti ti-${tab.icon}`"></i>{{ t(tab.label) }}
        </button>
      </div>
    </div>
    <div class="col-lg-9">
      <div class="card">
        <div class="card-body">
          <template v-if="active === 'appearance'">
            <div style="max-width: 24rem" class="mb-3"><DisplayMenu /></div>
            <button type="button" class="btn" @click="theme = 'auto'; wide = false"><i class="ti ti-restore me-1"></i>{{ t('Restore all default settings') }}</button>
          </template>
          <template v-else>
            <p v-if="!keys(active).length" class="text-secondary m-0">{{ t('Nothing saved yet.') }}</p>
            <div v-for="k in keys(active)" :key="k" class="mb-3">
              <div class="d-flex align-items-center gap-2 mb-1">
                <code>{{ k }}</code>
                <button type="button" class="btn btn-sm btn-ghost-danger ms-auto" @click="remove([k])"><i class="ti ti-trash me-1"></i>{{ t('Delete') }}</button>
              </div>
              <pre class="wi-pref-json">{{ show(k) }}</pre>
            </div>
            <button v-if="keys(active).length" type="button" class="btn btn-outline-danger" @click="remove(keys(active))"><i class="ti ti-restore me-1"></i>{{ t('Restore all default settings') }}</button>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-pref-json { max-height: 16rem; overflow: auto; margin: 0; padding: .75rem; border: 1px solid var(--z-border); border-radius: var(--z-radius-sm); background: var(--z-surface-2); font-size: .8rem; }
</style>
