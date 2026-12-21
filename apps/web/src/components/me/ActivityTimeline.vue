<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import { diffLink, num, pageLink, shortDate, shortTime, toolOf, type ActivityItem } from './shared';

const props = defineProps<{ items: ActivityItem[]; today: string }>();

const LOG: Record<string, { verb: string; icon: string }> = {
  thanks: { verb: 'Thanked', icon: 'heart' },
  patrol: { verb: 'Patrolled', icon: 'eye-check' },
  move: { verb: 'Moved', icon: 'arrows-right-left' },
  delete: { verb: 'Deleted', icon: 'trash' },
  protect: { verb: 'Protected', icon: 'lock' },
  block: { verb: 'Blocked', icon: 'ban' },
  upload: { verb: 'Uploaded', icon: 'upload' },
  review: { verb: 'Reviewed', icon: 'checks' },
  pagetriage: { verb: 'Reviewed', icon: 'checks' },
  merge: { verb: 'Merged', icon: 'git-merge' },
  import: { verb: 'Imported', icon: 'download' },
  rights: { verb: 'Changed rights', icon: 'shield' },
  newusers: { verb: 'Account', icon: 'user-plus' },
};
const FILTERS = [
  { id: 'all', label: 'All', icon: 'list' },
  { id: 'edit', label: 'Edits', icon: 'pencil' },
  { id: 'new', label: 'New pages', icon: 'file-plus' },
  { id: 'log', label: 'Actions', icon: 'bolt' },
] as const;
const filter = ref<(typeof FILTERS)[number]['id']>('all');

function look(i: ActivityItem): { verb: string; icon: string; wm: 'blue' | 'green' | 'red' } {
  if (i.kind === 'new') return { verb: 'Created', icon: 'file-plus', wm: 'green' };
  if (i.kind === 'edit') return { verb: i.minor ? 'Minor edit' : 'Edited', icon: 'pencil', wm: 'blue' };
  const type = i.action.split('/')[0].replace(/_.*$/, '');
  const m = LOG[type];
  return m ? { ...m, wm: 'red' } : { verb: i.action, icon: 'bolt', wm: 'red' };
}

const counts = computed(() => ({
  all: props.items.length,
  edit: props.items.filter((i) => i.kind === 'edit').length,
  new: props.items.filter((i) => i.kind === 'new').length,
  log: props.items.filter((i) => i.kind === 'log').length,
}));

const groups = computed(() => {
  const list = filter.value === 'all' ? props.items : props.items.filter((i) => i.kind === filter.value);
  const m = new Map<string, ActivityItem[]>();
  for (const i of list.slice(0, 200)) {
    const d = new Date(i.at);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    m.set(key, [...(m.get(key) || []), i]);
  }
  return [...m.entries()];
});

function dayLabel(key: string): string {
  if (key === props.today) return t('Today');
  const y = new Date(`${props.today}T12:00:00`);
  y.setDate(y.getDate() - 1);
  const yk = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  return key === yk ? t('Yesterday') : shortDate(`${key}T12:00:00`);
}
</script>

<template>
  <div class="wi-tl">
    <div class="wi-tl-filters" role="group" :aria-label="t('Show')">
      <button v-for="f in FILTERS" :key="f.id" type="button" class="btn btn-sm" :class="filter === f.id ? 'btn-primary' : ''" :aria-pressed="filter === f.id" @click="filter = f.id">
        <i :class="`ti ti-${f.icon} me-1`"></i>{{ t(f.label) }}<span class="wi-tl-count">{{ num(counts[f.id]) }}</span>
      </button>
    </div>
    <p v-if="!groups.length" class="wi-hint">{{ t('Nothing in these days.') }}</p>
    <section v-for="[day, list] in groups" :key="day" class="wi-tl-day">
      <h4 class="wi-tl-h">{{ dayLabel(day) }}</h4>
      <ol class="wi-tl-list">
        <li v-for="i in list" :key="i.id" class="wi-tl-row">
          <span class="wi-tl-ico wm-tint" :data-wm="look(i).wm" aria-hidden="true"><i :class="`ti ti-${look(i).icon}`"></i></span>
          <div class="wi-tl-main">
            <div class="wi-tl-line">
              <span class="wi-tl-verb">{{ t(look(i).verb) }}</span>
              <a v-if="i.title" :href="pageLink(i.url, i.title)" target="_blank" rel="noopener" class="wi-tl-title">{{ i.title }}</a>
            </div>
            <div class="wi-tl-meta">
              <span class="badge bg-secondary-lt">{{ i.wiki }}</span>
              <span>{{ shortTime(i.at) }}</span>
              <span v-if="i.delta !== null" :class="i.delta > 0 ? 'wi-tl-plus' : i.delta < 0 ? 'wi-tl-minus' : ''">{{ i.delta > 0 ? '+' : '' }}{{ num(i.delta) }}</span>
              <span v-if="i.tool" class="badge bg-blue-lt"><i :class="`ti ti-${toolOf(i.tool).icon} me-1`"></i>{{ t(toolOf(i.tool).name) }}</span>
              <span v-if="i.comment" class="wi-tl-comment">{{ i.comment }}</span>
            </div>
          </div>
          <a v-if="i.revid" :href="diffLink(i.url, i.revid)" target="_blank" rel="noopener" class="btn btn-sm btn-ghost-secondary" :title="t('diff')"><i class="ti ti-arrows-diff"></i><span class="wi-visually-hidden">{{ t('diff') }}</span></a>
        </li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.wi-tl { display: flex; flex-direction: column; gap: 1rem; }
.wi-tl-filters { display: flex; flex-wrap: wrap; gap: .4rem; }
.wi-tl-count { margin-inline-start: .4rem; font-size: .75rem; opacity: .8; }
.wi-tl-h { font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; color: var(--z-fg-muted); margin: 0 0 .4rem; font-weight: 600; }
.wi-tl-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.wi-tl-row { display: flex; align-items: flex-start; gap: .65rem; padding: .55rem 0; border-top: 1px solid var(--z-border); min-width: 0; }
.wi-tl-row:first-child { border-top: 0; }
.wi-tl-ico { flex: none; width: 2rem; height: 2rem; border-radius: 50%; display: grid; place-items: center; }
.wi-tl-main { flex: 1; min-width: 0; }
.wi-tl-line { display: flex; flex-wrap: wrap; gap: .35rem; align-items: baseline; }
.wi-tl-verb { color: var(--z-fg-muted); font-size: .875rem; }
.wi-tl-title { font-weight: 600; overflow-wrap: anywhere; }
.wi-tl-meta { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .6rem; font-size: .8rem; color: var(--z-fg-muted); margin-top: .15rem; }
.wi-tl-plus { color: var(--wm-green); font-weight: 600; }
.wi-tl-minus { color: var(--wm-red); font-weight: 600; }
.wi-tl-comment { overflow-wrap: anywhere; flex-basis: 100%; }
</style>
