<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import { num } from './shared';

import type { Badge } from './shared';
const props = defineProps<{ badges: Badge[] }>();

const GROUPS: Record<string, string> = {
  edits: 'Edits', articles: 'Articles', commons: 'Commons', wikidata: 'Wikidata', crosswiki: 'Across wikis', streaks: 'Streaks', years: 'Years', site: '{site}',
};
const showLocked = ref(false);
const groups = computed(() => {
  const m = new Map<string, Badge[]>();
  for (const b of props.badges) if (b.unlocked || showLocked.value) m.set(b.group, [...(m.get(b.group) || []), b]);
  return [...m.entries()];
});
const unlocked = computed(() => props.badges.filter((b) => b.unlocked).length);
const next = computed(() => props.badges.filter((b) => !b.unlocked).sort((a, b) => b.have / b.need - a.have / a.need)[0] || null);
</script>

<template>
  <div class="wi-badges">
    <div class="wi-badges-top">
      <span class="badge bg-green-lt"><i class="ti ti-award me-1"></i>{{ t('{n} of {total} unlocked', { n: unlocked, total: badges.length }) }}</span>
      <span v-if="next" class="wi-hint"><i class="ti ti-arrow-right me-1"></i>{{ t('Next') }}: {{ t(next.label, { n: num(next.need) }) }} ({{ num(next.have) }}/{{ num(next.need) }})</span>
      <label class="form-check form-switch ms-auto mb-0">
        <input v-model="showLocked" class="form-check-input" type="checkbox" />
        <span class="form-check-label">{{ t('Show locked') }}</span>
      </label>
    </div>
    <p v-if="!groups.length" class="wi-hint">{{ t('No badges yet.') }}</p>
    <section v-for="[g, list] in groups" :key="g" class="wi-badges-group">
      <h4 class="wi-badges-h">{{ t(GROUPS[g] || g) }}</h4>
      <ul class="wi-badges-list">
        <li v-for="b in list" :key="b.id" class="wi-badge" :class="{ 'is-locked': !b.unlocked }" :data-wm="b.unlocked ? 'green' : undefined">
          <span class="wi-badge-ico" :class="{ 'wm-tint': b.unlocked }" aria-hidden="true"><i :class="`ti ti-${b.icon}`"></i></span>
          <span class="wi-badge-body">
            <span class="wi-badge-name">{{ t(b.label, { n: num(b.need) }) }}</span>
            <span v-if="b.unlocked" class="wi-badge-state"><i class="ti ti-circle-check"></i>{{ t('Unlocked') }}</span>
            <span v-else class="wi-badge-state"><i class="ti ti-lock"></i>{{ num(b.have) }}{{ b.capped ? '+' : '' }} / {{ num(b.need) }}</span>
            <span v-if="!b.unlocked" class="progress progress-sm" role="progressbar" :aria-valuenow="b.have" aria-valuemin="0" :aria-valuemax="b.need" :aria-label="t(b.label, { n: num(b.need) })">
              <span class="progress-bar" :style="{ width: `${Math.round((100 * b.have) / b.need)}%` }"></span>
            </span>
          </span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.wi-badges { display: flex; flex-direction: column; gap: 1rem; }
.wi-badges-top { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .75rem; }
.wi-badges-h { font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; color: var(--z-fg-muted); margin: 0 0 .5rem; font-weight: 600; }
.wi-badges-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(12.5rem, 1fr)); gap: .6rem; }
.wi-badge { display: flex; gap: .65rem; align-items: center; padding: .6rem .75rem; border: 1px solid var(--z-border); border-radius: .75rem; background: var(--z-surface); min-width: 0; }
.wi-badge.is-locked { background: var(--z-surface-2); }
.wi-badge-ico { flex: none; width: 2.5rem; height: 2.5rem; border-radius: 50%; display: grid; place-items: center; font-size: 1.25rem; background: var(--z-surface-2); color: var(--z-fg-muted); }
.wi-badge-body { display: flex; flex-direction: column; gap: .15rem; min-width: 0; flex: 1; }
.wi-badge-name { font-weight: 600; font-size: .875rem; line-height: 1.3; overflow-wrap: anywhere; }
.wi-badge-state { display: inline-flex; align-items: center; gap: .25rem; font-size: .8rem; color: var(--z-fg-muted); }
.wi-badge:not(.is-locked) .wi-badge-state { color: var(--wm-green); font-weight: 600; }
.wi-badge .progress { margin-top: .2rem; }
.wi-badge .progress-bar { background: var(--wm-blue); }
</style>
