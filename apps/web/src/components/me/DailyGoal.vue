<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import { num } from './shared';

const props = defineProps<{ today: number; goal: number; current: number; best: number; saving?: boolean }>();
const emit = defineEmits<{ save: [goal: number] }>();

const editing = ref(false);
const draft = ref(props.goal);
const R = 42;
const C = 2 * Math.PI * R;
const pct = computed(() => Math.min(1, props.goal ? props.today / props.goal : 0));
const done = computed(() => props.today >= props.goal);
const left = computed(() => Math.max(0, props.goal - props.today));

function open() {
  draft.value = props.goal;
  editing.value = true;
}
function save() {
  const n = Math.round(Number(draft.value));
  if (n >= 1 && n <= 500) emit('save', n);
  editing.value = false;
}
</script>

<template>
  <div class="wi-goal">
    <div class="wi-goal-ring" role="progressbar" :aria-valuenow="today" aria-valuemin="0" :aria-valuemax="goal" :aria-label="t('{n} of {goal} edits today', { n: today, goal })">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" :r="R" class="wi-goal-track" />
        <circle cx="50" cy="50" :r="R" class="wi-goal-bar" :class="{ 'is-done': done }" :stroke-dasharray="C" :stroke-dashoffset="C * (1 - pct)" />
      </svg>
      <div class="wi-goal-mid"><b>{{ num(today) }}</b><small>/ {{ num(goal) }}</small></div>
    </div>
    <div class="wi-goal-info">
      <p class="wi-goal-msg" :class="done ? 'is-done' : ''">
        <i :class="`ti ti-${done ? 'circle-check' : 'target-arrow'}`" aria-hidden="true"></i>
        <span>{{ done ? t('Goal reached today') : t('{n} more edits today', { n: left }) }}</span>
      </p>
      <div class="wi-goal-stats">
        <div class="wi-goal-stat" :class="{ 'is-hot': current > 0 }"><i class="ti ti-flame" aria-hidden="true"></i><b>{{ num(current) }}</b><span>{{ t('day streak') }}</span></div>
        <div class="wi-goal-stat"><i class="ti ti-trophy" aria-hidden="true"></i><b>{{ num(best) }}</b><span>{{ t('best streak') }}</span></div>
      </div>
      <form v-if="editing" class="wi-goal-edit" @submit.prevent="save">
        <input v-model.number="draft" type="number" min="1" max="500" class="form-control" :aria-label="t('Edits a day')" />
        <button type="submit" class="btn btn-primary" :disabled="saving">{{ t('Save') }}</button>
        <button type="button" class="btn" @click="editing = false">{{ t('Cancel') }}</button>
      </form>
      <button v-else type="button" class="btn btn-sm btn-ghost-secondary" @click="open"><i class="ti ti-pencil me-1"></i>{{ t('Goal: {n} edits a day', { n: goal }) }}</button>
    </div>
  </div>
</template>

<style scoped>
.wi-goal { display: flex; flex-wrap: wrap; align-items: center; gap: 1.25rem; }
.wi-goal-ring { position: relative; flex: none; width: 7rem; height: 7rem; }
.wi-goal-ring svg { width: 100%; height: 100%; transform: rotate(-90deg); }
.wi-goal-track { fill: none; stroke: var(--z-surface-2); stroke-width: 10; }
.wi-goal-bar { fill: none; stroke: var(--wm-blue); stroke-width: 10; stroke-linecap: round; transition: stroke-dashoffset .6s ease; }
.wi-goal-bar.is-done { stroke: var(--wm-green); }
.wi-goal-mid { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.wi-goal-mid b { font-size: 1.6rem; line-height: 1; }
.wi-goal-mid small { color: var(--z-fg-muted); font-size: .8rem; }
.wi-goal-info { flex: 1 1 12rem; min-width: 0; display: flex; flex-direction: column; gap: .6rem; align-items: flex-start; }
.wi-goal-msg { display: flex; align-items: center; gap: .4rem; margin: 0; font-weight: 600; }
.wi-goal-msg .ti { color: var(--wm-blue); font-size: 1.2rem; }
.wi-goal-msg.is-done .ti { color: var(--wm-green); }
.wi-goal-stats { display: flex; flex-wrap: wrap; gap: .5rem; }
.wi-goal-stat { display: grid; grid-template-columns: auto auto; column-gap: .35rem; align-items: center; padding: .4rem .75rem; border-radius: .6rem; background: var(--z-surface-2); border: 1px solid var(--z-border); }
.wi-goal-stat .ti { grid-row: span 2; font-size: 1.3rem; color: var(--z-fg-muted); }
.wi-goal-stat.is-hot .ti { color: var(--wm-red); }
.wi-goal-stat b { font-size: 1.1rem; line-height: 1.2; }
.wi-goal-stat span { font-size: .8rem; color: var(--z-fg-muted); }
.wi-goal-edit { display: flex; flex-wrap: wrap; gap: .5rem; }
.wi-goal-edit .form-control { width: 6rem; }
@media (prefers-reduced-motion: reduce) { .wi-goal-bar { transition: none; } }
</style>
