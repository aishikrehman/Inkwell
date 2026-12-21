<script setup lang="ts">
import { t } from '@/lib/i18n';
import { EXTERNAL_TOOLS } from '@/lib/external';
</script>

<template>
  <div class="wi-ext">
    <a v-for="x in EXTERNAL_TOOLS" :key="x.id" :href="x.url" target="_blank" rel="noopener" class="wi-ext-card" :data-wm="x.color">
      <span class="wi-ext-ico wm-tint"><i :class="`ti ti-${x.icon}`"></i></span>
      <span class="wi-ext-txt"><b>{{ x.name }}</b><small>{{ t(x.short) }}</small></span>
      <i class="ti ti-external-link wi-ext-out" :aria-label="t('Opens in a new tab')"></i>
    </a>
  </div>
</template>

<style>
.wi-ext { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: .75rem; }
.wi-ext-card { display: flex; align-items: center; gap: .8rem; padding: .8rem 1rem; border: 1px dashed var(--z-border-strong, var(--z-border)); border-radius: 1rem; background: var(--z-surface); color: var(--z-fg); text-decoration: none; min-height: 3.75rem; }
.wi-ext-card:hover, .wi-ext-card:focus-visible { background: var(--z-hover); color: var(--z-fg); text-decoration: none; border-style: solid; }
.wi-ext-ico { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 2.5rem; height: 2.5rem; border-radius: .8rem; font-size: 1.3rem; }
.wi-ext-txt { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.wi-ext-txt small { color: var(--z-fg-muted); font-size: .8rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wi-ext-out { flex: none; color: var(--z-fg-muted); }
</style>
