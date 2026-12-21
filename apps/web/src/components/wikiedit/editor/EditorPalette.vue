<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { t } from '@/lib/i18n';
import { TABS, type Cmd } from './commands';
import { fuzzy } from './shortcuts';
import { recentBoost, rememberCommand } from './recent';

const props = defineProps<{ open: boolean; commands: Cmd[]; query?: string }>();
const emit = defineEmits<{ 'update:open': [open: boolean] }>();

const dlg = ref<HTMLDialogElement | null>(null);
const input = ref<HTMLInputElement | null>(null);
const list = ref<HTMLUListElement | null>(null);
const q = ref('');
const at = ref(0);

const tabName = (c: Cmd) => (c.tab ? t(TABS.find((x) => x.id === c.tab)?.label || '') : '');
const items = computed(() => props.commands
  .filter((c) => !c.hidden && !c.options)
  .map((c) => { const label = t(c.label); const hit = Math.max(fuzzy(q.value, label), fuzzy(q.value, c.label), c.keys ? fuzzy(q.value, c.keys) / 2 : 0); return { c, label, score: hit ? hit + recentBoost(c.id) * (q.value.trim() ? 1 : 10) : 0 }; })
  .filter((x) => x.score > 0)
  .sort((a, b) => b.score - a.score || Number(!!a.c.disabled) - Number(!!b.c.disabled))
  .slice(0, 60));

watch(() => props.open, async (o) => {
  await nextTick();
  if (!dlg.value) return;
  if (o && !dlg.value.open) {
    q.value = props.query || '';
    at.value = 0;
    dlg.value.showModal();
    input.value?.focus();
  } else if (!o && dlg.value.open) dlg.value.close();
});
watch(q, () => { at.value = 0; });

function close() { emit('update:open', false); }
function choose(i: number) {
  const x = items.value[i];
  if (!x || x.c.disabled) return;
  rememberCommand(x.c.id);
  close();
  setTimeout(() => x.c.run(), 0);
}
function scroll() {
  void nextTick(() => list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }));
}
function key(e: KeyboardEvent) {
  const n = items.value.length;
  if (e.key === 'ArrowDown' && n) { e.preventDefault(); at.value = (at.value + 1) % n; scroll(); }
  else if (e.key === 'ArrowUp' && n) { e.preventDefault(); at.value = (at.value - 1 + n) % n; scroll(); }
  else if (e.key === 'Enter') { e.preventDefault(); choose(at.value); }
}
</script>

<template>
  <dialog ref="dlg" class="we-pal" :aria-label="t('Editor commands')" @cancel.prevent="close" @click.self="close" @close="close">
    <div class="we-pal-in">
      <div class="we-pal-q">
        <i class="ti ti-terminal-2" aria-hidden="true"></i>
        <input
          ref="input" v-model="q" class="form-control" type="search" :placeholder="t('Type a command')" :aria-label="t('Type a command')"
          role="combobox" aria-expanded="true" aria-controls="we-pal-list" :aria-activedescendant="items[at] ? `we-pal-${items[at].c.id}` : undefined" @keydown="key"
        />
      </div>
      <ul id="we-pal-list" ref="list" class="we-pal-list" role="listbox">
        <li
          v-for="(x, i) in items" :id="`we-pal-${x.c.id}`" :key="x.c.id" role="option" :aria-selected="i === at" :aria-disabled="x.c.disabled || undefined"
          :class="{ on: i === at, off: x.c.disabled }" @mousemove="at = i" @click="choose(i)"
        >
          <i :class="`ti ti-${x.c.icon}`" aria-hidden="true"></i>
          <span class="we-pal-label">{{ x.label }}</span>
          <span class="we-pal-tab">{{ tabName(x.c) }}</span>
          <kbd v-if="x.c.keys">{{ x.c.keys }}</kbd>
        </li>
        <li v-if="!items.length" class="we-pal-none">{{ t('No matching command') }}</li>
      </ul>
    </div>
  </dialog>
</template>

<style>
.we-pal { width: min(36rem, calc(100vw - 1.5rem)); margin: 10vh auto auto; padding: 0; border: 1px solid var(--z-border-strong); border-radius: 14px; background: var(--z-surface); color: var(--z-fg); box-shadow: 0 20px 50px rgba(0,0,0,.25); }
.we-pal::backdrop { background: rgba(28,28,28,.35); }
.we-pal-in { display: flex; flex-direction: column; max-height: 70vh; }
.we-pal-q { display: flex; align-items: center; gap: .5rem; padding: .6rem .75rem; border-bottom: 1px solid var(--z-border); }
.we-pal-q i { font-size: 1.2rem; color: var(--z-fg-muted); }
.we-pal-q .form-control { border: 0; box-shadow: none; background: transparent; font-size: 1rem; }
.we-pal-list { list-style: none; margin: 0; padding: .35rem; overflow-y: auto; }
.we-pal-list li { display: flex; align-items: center; gap: .6rem; min-height: 40px; padding: .35rem .6rem; border-radius: 8px; cursor: pointer; }
.we-pal-list li.on { background: var(--z-brand-soft); }
.we-pal-list li.off { opacity: .5; cursor: default; }
.we-pal-list li i { font-size: 1.1rem; color: var(--z-fg-muted); }
.we-pal-label { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.we-pal-tab { font-size: .78rem; color: var(--z-fg-muted); }
.we-pal-list kbd { font-size: .75rem; padding: .1rem .35rem; border-radius: 5px; background: var(--z-surface-2); color: var(--z-fg); border: 1px solid var(--z-border); white-space: nowrap; }
@media (max-width: 575.98px) { .we-pal { width: 100vw; max-width: 100vw; margin: auto 0 0; border-radius: 16px 16px 0 0; border-bottom: 0; } .we-pal-in { max-height: 80vh; } }
.we-pal-none { color: var(--z-fg-muted); cursor: default !important; }
</style>
