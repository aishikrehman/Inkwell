<script setup lang="ts">
import { computed, ref } from 'vue';
import { t } from '@/lib/i18n';
import { GROUPS, SHORTCUTS, fuzzy, type Shortcut } from './shortcuts';

const props = defineProps<{ extra?: Shortcut[] }>();

const q = ref('');
const input = ref<HTMLInputElement | null>(null);

const groups = computed(() => {
  const seen = new Set<string>();
  const all = [...SHORTCUTS, ...(props.extra || [])].filter((s) => {
    const k = `${s.keys}|${s.label}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return fuzzy(q.value, `${t(s.label)} ${s.label} ${s.keys} ${t(s.group)}`) > 0;
  });
  return GROUPS.map((g) => ({ ...g, rows: all.filter((s) => s.group === g.id) })).filter((g) => g.rows.length);
});

defineExpose({ focus: () => input.value?.focus(), clear: () => { q.value = ''; } });
</script>

<template>
  <div class="we-sl">
    <label class="we-sl-q">
      <i class="ti ti-search" aria-hidden="true"></i>
      <input ref="input" v-model="q" class="form-control" type="search" :placeholder="t('Search shortcuts')" :aria-label="t('Search shortcuts')" />
    </label>
    <div class="we-sl-body" role="region" :aria-label="t('Keyboard shortcuts')" aria-live="polite">
      <section v-for="g in groups" :key="g.id" class="we-sl-group">
        <h3><i :class="`ti ti-${g.icon}`" aria-hidden="true"></i>{{ t(g.id) }}</h3>
        <dl>
          <div v-for="s in g.rows" :key="s.keys + s.label" class="we-sl-row">
            <dt>{{ t(s.label) }}</dt>
            <dd><kbd v-for="(k, i) in s.keys.split(' / ')" :key="i">{{ k }}</kbd></dd>
          </div>
        </dl>
      </section>
      <p v-if="!groups.length" class="we-sl-none"><i class="ti ti-keyboard-off" aria-hidden="true"></i> {{ t('No matching shortcut') }}</p>
    </div>
  </div>
</template>

<style>
.we-sl { display: flex; flex-direction: column; gap: .75rem; min-width: 0; }
.we-sl-q { display: flex; align-items: center; gap: .5rem; margin: 0; padding: 0 .6rem; border: 1px solid var(--z-border); border-radius: 10px; background: var(--z-surface); }
.we-sl-q i { color: var(--z-fg-muted); font-size: 1.1rem; }
.we-sl-q .form-control { border: 0; box-shadow: none; background: transparent; min-height: 40px; padding-left: 0; }
.we-sl-body { max-height: min(60vh, 32rem); overflow-y: auto; display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr)); align-content: start; }
.we-sl-group h3 { display: flex; align-items: center; gap: .4rem; margin: 0 0 .35rem; font-size: .8rem; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; color: var(--z-fg-muted); }
.we-sl-group h3 i { font-size: 1rem; color: var(--z-brand); }
.we-sl-group dl { margin: 0; }
.we-sl-row { display: flex; align-items: center; justify-content: space-between; gap: .75rem; padding: .4rem .25rem; border-bottom: 1px solid var(--z-border); line-height: 1.5; }
.we-sl-row:last-child { border-bottom: 0; }
.we-sl-row dt { font-weight: 400; font-size: .9rem; min-width: 0; overflow-wrap: anywhere; }
.we-sl-row dd { margin: 0; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .25rem; flex: 0 0 auto; max-width: 55%; }
.we-sl-row kbd { font-family: inherit; font-size: .78rem; padding: .1rem .4rem; border-radius: 6px; background: var(--z-surface-2); color: var(--z-fg); border: 1px solid var(--z-border-strong); box-shadow: inset 0 -1px 0 var(--z-border-strong); white-space: nowrap; }
.we-sl-none { margin: 0; padding: 1rem; text-align: center; color: var(--z-fg-muted); grid-column: 1 / -1; }
</style>
