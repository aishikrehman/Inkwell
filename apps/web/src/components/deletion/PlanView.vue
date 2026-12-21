<script setup lang="ts">
import { reactive, watch } from 'vue';
import { post } from '@/lib/api';
import { t } from '@/lib/i18n';
import { diffUrl, pageUrl, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import { ROLE, type Plan, type SaveResult } from './types';

const props = defineProps<{ plan: Plan; wiki: string; result?: SaveResult | null }>();
const diffs = reactive<Record<string, string>>({});

async function load() {
  for (const e of props.plan.edits) {
    const key = `${e.role}|${e.title}`;
    if (e.mode !== 'replace' || diffs[key] !== undefined) continue;
    diffs[key] = '';
    try {
      diffs[key] = (await post<{ html: string }>('/api/diff', { wiki: props.wiki, title: e.title, text: e.after })).html;
    } catch {
      diffs[key] = '';
    }
  }
}
watch(() => props.plan, () => { for (const k of Object.keys(diffs)) delete diffs[k]; load(); }, { immediate: true });

const added = (before: string, after: string) => (after.startsWith(before) ? after.slice(before.length) : after).replace(/^\n+/, '');
const done = (title: string, role: string) => props.result?.done.find((d) => d.title === title && d.role === role) || null;
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
</script>

<template>
  <div class="wi-del-plan">
    <div v-for="n in plan.notes" :key="n" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ n }}</span></div>
    <ol class="wi-del-edits">
      <li v-for="e in plan.edits" :key="`${e.role}|${e.title}`" class="wi-del-edit">
        <div class="wi-del-edit-head">
          <span class="wi-del-ico wm-tint"><i :class="`ti ti-${ROLE[e.role][0]}`"></i></span>
          <span class="fw-bold">{{ t(ROLE[e.role][1]) }}</span>
          <a :href="wikiUrl(e.title)" target="_blank" rel="noopener" class="wi-del-t">{{ e.title }}</a>
          <span v-if="e.mode === 'create'" class="badge bg-blue-lt">{{ t('New page') }}</span>
          <span v-else-if="e.mode === 'section'" class="badge bg-azure-lt">{{ t('New section') }}</span>
          <span v-else-if="e.mode === 'append'" class="badge bg-azure-lt">{{ t('Added at the end') }}</span>
          <template v-if="done(e.title, e.role)">
            <span v-if="done(e.title, e.role)!.ok" class="badge bg-green-lt ms-auto"><i class="ti ti-check me-1"></i>{{ t('Saved') }}
              <a v-if="done(e.title, e.role)!.revid && targetWiki" :href="diffUrl(targetWiki, done(e.title, e.role)!.revid!)" target="_blank" rel="noopener" class="ms-1">{{ t('diff') }}</a></span>
            <span v-else class="badge bg-red-lt ms-auto"><i class="ti ti-x me-1"></i>{{ t('Failed') }}</span>
          </template>
        </div>
        <p v-if="done(e.title, e.role)?.error" class="text-danger small mb-1">{{ done(e.title, e.role)!.error }}</p>
        <DiffTable v-if="e.mode === 'replace' && diffs[`${e.role}|${e.title}`]" :html="diffs[`${e.role}|${e.title}`]" />
        <pre v-else class="wi-del-add"><template v-if="e.heading">== {{ e.heading }} ==
</template>{{ e.mode === 'replace' ? e.after : added(e.before, e.after) }}</pre>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.wi-del-edits { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1rem; }
.wi-del-edit { border: 1px solid var(--z-border); border-radius: .75rem; padding: .75rem; min-width: 0; }
.wi-del-edit-head { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-bottom: .5rem; }
.wi-del-ico { display: inline-flex; align-items: center; justify-content: center; width: 2rem; height: 2rem; border-radius: .5rem; }
.wi-del-t { overflow-wrap: anywhere; }
.wi-del-add { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; padding: .75rem; border-radius: .5rem; background: var(--z-green-soft); font-size: .875rem; line-height: 1.5; max-height: 20rem; overflow: auto; }
</style>
