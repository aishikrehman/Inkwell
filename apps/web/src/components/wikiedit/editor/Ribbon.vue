<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import { TABS, type Cmd, type RibbonTab } from './commands';

const props = defineProps<{ commands: Cmd[]; tab: RibbonTab; collapsed?: boolean }>();
const emit = defineEmits<{ 'update:tab': [tab: RibbonTab]; 'update:collapsed': [v: boolean] }>();

const groups = computed(() => {
  const out: { name: string; items: Cmd[] }[] = [];
  for (const c of props.commands) {
    if (c.tab !== props.tab || c.hidden) continue;
    const name = c.group || '';
    let g = out.find((x) => x.name === name);
    if (!g) out.push((g = { name, items: [] }));
    g.items.push(c);
  }
  return out;
});

function pickTab(id: RibbonTab) {
  if (id === props.tab && !props.collapsed) emit('update:collapsed', true);
  else {
    emit('update:tab', id);
    emit('update:collapsed', false);
  }
}
const tip = (c: Cmd) => (c.keys ? `${t(c.label)} (${c.keys})` : t(c.label));
</script>

<template>
  <div class="we-ribbon" :class="{ 'is-collapsed': collapsed }">
    <div class="we-rtabs" role="tablist" :aria-label="t('Ribbon')">
      <button
        v-for="x in TABS" :key="x.id" type="button" role="tab" class="we-rtab" :class="{ on: x.id === tab && !collapsed }"
        :aria-selected="x.id === tab" :aria-controls="'we-rpanel'" @click="pickTab(x.id)"
      ><i :class="`ti ti-${x.icon}`" aria-hidden="true"></i><span>{{ t(x.label) }}</span></button>
      <button type="button" class="we-rtab we-rfold" :title="collapsed ? t('Show the ribbon') : t('Hide the ribbon')" :aria-pressed="!collapsed" @click="emit('update:collapsed', !collapsed)">
        <i :class="collapsed ? 'ti ti-chevron-down' : 'ti ti-chevron-up'" aria-hidden="true"></i>
      </button>
    </div>
    <div v-if="!collapsed" id="we-rpanel" class="we-rpanel" role="tabpanel" :data-tab="tab">
      <div v-for="g in groups" :key="g.name" class="we-rgroup" role="group" :aria-label="t(g.name)">
        <div class="we-ritems">
          <template v-for="c in g.items" :key="c.id">
            <label v-if="c.options" class="we-rsel" :title="tip(c)">
              <i :class="`ti ti-${c.icon}`" aria-hidden="true"></i>
              <select class="form-select form-select-sm" :value="c.value" :disabled="c.disabled" :aria-label="t(c.label)" @change="c.pick?.(($event.target as HTMLSelectElement).value)">
                <option v-for="o in c.options" :key="o.value" :value="o.value">{{ t(o.label) }}</option>
              </select>
            </label>
            <button
              v-else type="button" class="we-rbtn" :class="{ big: c.big, on: c.active }" :disabled="c.disabled" :title="tip(c)"
              :aria-pressed="c.active === undefined ? undefined : c.active" @click="c.run()"
            >
              <i :class="`ti ti-${c.icon}`" aria-hidden="true"></i>
              <span class="we-rlabel">{{ t(c.label) }}</span>
            </button>
          </template>
        </div>
        <div v-if="g.name" class="we-rgname">{{ t(g.name) }}</div>
      </div>
    </div>
  </div>
</template>

<style>
.we-ribbon { background: var(--z-surface); border-bottom: 1px solid var(--z-border); }
.we-rtabs { display: flex; gap: .15rem; height: 40px; padding: 0 .5rem; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
.we-rtabs::-webkit-scrollbar { display: none; }
.we-rtab { display: inline-flex; align-items: center; gap: .35rem; height: 40px; flex: none; padding: 0 .8rem; border: 0; border-bottom: 3px solid transparent; background: transparent; color: var(--z-fg-muted); font: inherit; font-size: .9rem; white-space: nowrap; cursor: pointer; }
.we-rtab:hover { color: var(--z-fg); background: var(--z-hover); }
.we-rtab.on { color: var(--z-brand); border-bottom-color: var(--z-brand); font-weight: 600; }
.we-rtab:focus-visible { outline: 2px solid var(--z-brand); outline-offset: -2px; }
.we-rfold { margin-inline-start: auto; padding: 0 .6rem; }
.we-rpanel { display: flex; align-items: stretch; gap: .25rem; height: 98px; box-sizing: border-box; padding: .3rem .5rem .2rem; overflow-x: auto; overflow-y: hidden; background: var(--z-surface-2); border-top: 1px solid var(--z-border); scrollbar-width: thin; }
.we-rgroup { display: flex; flex-direction: column; justify-content: space-between; gap: 0; height: 100%; padding: 0 .5rem; border-inline-end: 1px solid var(--z-border); flex: none; }
.we-rgroup:last-child { border-inline-end: 0; }
.we-ritems { display: grid; grid-template-rows: repeat(2, 34px); grid-auto-flow: column; grid-auto-columns: max-content; align-items: center; gap: 2px .15rem; }
.we-rgname { height: 16px; line-height: 16px; text-align: center; font-size: .72rem; color: var(--z-fg-muted); letter-spacing: .02em; white-space: nowrap; }
.we-rbtn { display: inline-flex; align-items: center; gap: .35rem; height: 34px; min-width: 34px; box-sizing: border-box; padding: 0 .5rem; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--z-fg); font: inherit; font-size: .85rem; cursor: pointer; white-space: nowrap; }
.we-rbtn i { font-size: 1.1rem; }
.we-rbtn:hover:not(:disabled) { background: var(--z-hover); border-color: var(--z-border); }
.we-rbtn:focus-visible { outline: 2px solid var(--z-brand); outline-offset: 1px; }
.we-rbtn:disabled { opacity: .45; cursor: default; }
.we-rbtn.on { background: var(--z-brand-soft); border-color: color-mix(in srgb, var(--z-brand) 35%, transparent); color: var(--z-brand); }
.we-rbtn.big { grid-row: span 2; flex-direction: column; justify-content: center; gap: .1rem; height: 70px; min-width: 64px; padding: .25rem .5rem; font-size: .8rem; }
.we-rbtn.big i { font-size: 1.5rem; }
.we-rbtn:not(.big) .we-rlabel { display: none; }
.we-rsel { display: inline-flex; align-items: center; gap: .3rem; color: var(--z-fg-muted); }
.we-rsel { height: 34px; }
.we-rsel .form-select { min-width: 8.5rem; height: 32px; min-height: 0; padding-top: 0; padding-bottom: 0; }
@media (min-width: 1400px) { .we-rbtn:not(.big) .we-rlabel { display: inline; } }
@media (max-width: 767.98px) {
  .we-rtab span { display: none; }
  .we-rtab { padding: 0 .7rem; }
  .we-rtab.on span { display: inline; }
  .we-rpanel { height: 52px; padding: .3rem .5rem; }
  .we-rgroup { justify-content: center; }
  .we-ritems { grid-template-rows: 40px; }
  .we-rbtn.big { grid-row: auto; height: 40px; min-width: 40px; flex-direction: row; }
  .we-rbtn.big i { font-size: 1.15rem; }
  .we-rbtn.big .we-rlabel { display: none; }
  .we-rgname { display: none; }
  .we-rbtn { height: 40px; min-width: 40px; }
}
</style>
