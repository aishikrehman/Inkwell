<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { formatDate, t } from '@/lib/i18n';
import { diffUrl, pageUrl } from '@/lib/wikis';
import ZEmpty from '@/components/z/ZEmpty.vue';
import { catLog, download, type LogType } from './shared';

const TYPES: { key: LogType; label: string; chip: 'success' | 'warning' | 'error' | 'notice' }[] = [
  { key: 'success', label: 'Success', chip: 'success' },
  { key: 'warn', label: 'Warnings', chip: 'warning' },
  { key: 'error', label: 'Errors', chip: 'error' },
  { key: 'info', label: 'Info', chip: 'notice' },
];
const TAB_LABEL = { sync: 'Sync', edit: 'Edit page', bulk: 'Bulk', browse: 'Browse category' } as const;
const show = reactive<Record<LogType, boolean>>({ success: true, warn: true, error: true, info: true });
const sort = ref<string>('new');
const search = ref('');
const copied = ref(false);
const sortItems = computed(() => [
  { value: 'new', label: t('Newest first') },
  { value: 'old', label: t('Oldest first') },
  { value: 'title', label: t('By title') },
]);
const CHIP = { success: 'bg-green-lt', warning: 'bg-yellow-lt', error: 'bg-red-lt', notice: 'bg-blue-lt' } as const;
const chip = (k: LogType) => CHIP[TYPES.find((x) => x.key === k)!.chip];
const label = (k: LogType) => TYPES.find((x) => x.key === k)!.label;

const rows = computed(() => {
  const q = search.value.trim().toLowerCase();
  const hit = (s: string) => s.toLowerCase().includes(q);
  const list = catLog.value.filter((e) => show[e.type] && (!q || hit(e.title) || hit(e.message) || e.add.some(hit) || e.remove.some(hit)));
  if (sort.value === 'old') return [...list].reverse();
  if (sort.value === 'title') return [...list].sort((a, b) => a.title.localeCompare(b.title));
  return list;
});
const counts = computed(() => {
  const c: Record<LogType, number> = { success: 0, warn: 0, error: 0, info: 0 };
  for (const e of catLog.value) c[e.type]++;
  return c;
});
const failed = computed(() => [...new Set(catLog.value.filter((e) => e.type === 'error').map((e) => e.title))]);

function save() {
  const text = rows.value.map((e) => {
    const parts = [new Date(e.at).toISOString(), e.type.toUpperCase(), e.wiki.dbname, e.title, e.message];
    if (e.add.length) parts.push('+ ' + e.add.join(', '));
    if (e.remove.length) parts.push('- ' + e.remove.join(', '));
    if (e.revid) parts.push(diffUrl(e.wiki, e.revid));
    return parts.join('\t');
  }).join('\n');
  download(`kitcat-log-${Date.now()}.txt`, text);
}

async function copyFailed() {
  try {
    await navigator.clipboard.writeText(failed.value.join('\n'));
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 2000);
  } catch {}
}
</script>

<template>
  <section class="card wi-cat-log">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-list-details me-1"></i>{{ t('Activity log') }}</h3></div>
    <div class="card-body">
      <div class="wi-actions">
        <div class="z-seg">
          <button v-for="x in TYPES" :key="x.key" type="button" class="btn btn-sm" :class="{ active: show[x.key] }" :aria-pressed="show[x.key]" @click="show[x.key] = !show[x.key]">{{ t(x.label) }} · {{ counts[x.key] }}</button>
        </div>
      </div>
      <div class="wi-actions">
        <div class="input-icon wi-cat-search"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input v-model="search" type="search" class="form-control" :placeholder="t('Search the log')" :aria-label="t('Search the log')" /></div>
        <select v-model="sort" class="form-select wi-cat-sort"><option v-for="o in sortItems" :key="o.value" :value="o.value">{{ o.label }}</option></select>
        <button type="button" class="btn" :disabled="!rows.length" @click="save"><i class="ti ti-download me-1"></i>{{ t('Download log') }}</button>
        <button type="button" class="btn" :disabled="!failed.length" @click="copyFailed"><i class="ti ti-copy me-1"></i>{{ copied ? t('Copied') : t('Copy failed titles ({n})', { n: failed.length }) }}</button>
        <button type="button" class="btn btn-ghost-danger" :disabled="!catLog.length" @click="catLog = []"><i class="ti ti-trash me-1"></i>{{ t('Clear log') }}</button>
      </div>
      <ZEmpty v-if="!catLog.length" icon="list-details" wm="red" :text="t('Every change kitCat makes is logged here.')" />
      <p v-else-if="!rows.length" class="wi-hint">{{ t('Nothing matches.') }}</p>
      <ul v-else class="wi-log">
        <li v-for="e in rows" :key="e.id" :class="'is-' + (e.type === 'success' ? 'saved' : e.type === 'error' ? 'error' : e.type === 'warn' ? 'review' : 'unchanged')">
          <div class="wi-log-main">
            <span class="badge" :class="chip(e.type)">{{ t(label(e.type)) }}</span>
            <a :href="pageUrl(e.wiki, e.title)" target="_blank" rel="noopener">{{ e.title }}</a>
            <span class="wi-hint">{{ t(TAB_LABEL[e.tab]) }} · {{ formatDate(new Date(e.at).toISOString()) }}</span>
            <a v-if="e.revid" :href="diffUrl(e.wiki, e.revid)" target="_blank" rel="noopener">({{ t('diff') }})</a>
          </div>
          <p v-if="e.message" class="wi-hint" :class="{ 'wi-bad': e.type === 'error' }">{{ e.message }}</p>
          <ul v-if="e.add.length || e.remove.length" class="wi-cat-diff">
            <li v-for="c in e.add" :key="'+' + c" class="is-add">+ {{ c }}</li>
            <li v-for="c in e.remove" :key="'-' + c" class="is-remove">− {{ c }}</li>
          </ul>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.wi-cat-log { margin-top: 0; }
.wi-cat-search { flex: 1 1 12rem; min-width: 0; }
.wi-cat-sort { width: auto; }
.wi-cat-diff { list-style: none; margin: 0.25rem 0 0; padding: 0; font-family: ui-monospace, monospace; font-size: 0.8125rem; }
.wi-cat-diff .is-add { color: var(--z-green); }
.wi-cat-diff .is-remove { color: var(--z-red); }
</style>
