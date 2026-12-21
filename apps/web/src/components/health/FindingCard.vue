<script setup lang="ts">
import { ref } from 'vue';
import { t } from '@/lib/i18n';
import { SEVERITY, type Finding } from './shared';

defineProps<{ finding: Finding; busy?: boolean }>();
const emit = defineEmits<{ fix: [] }>();
const open = ref(false);
</script>

<template>
  <div class="wi-finding" :data-wm="SEVERITY[finding.severity].wm">
    <div class="wi-finding-head">
      <span class="wi-finding-sev wm-tint"><i :class="`ti ti-${SEVERITY[finding.severity].icon}`" aria-hidden="true"></i>{{ t(SEVERITY[finding.severity].label) }}</span>
      <strong class="wi-grow">{{ t(finding.message, { n: finding.count }) }}</strong>
    </div>
    <p class="wi-hint m-0">{{ t(finding.hint) }}</p>
    <div class="wi-actions">
      <button v-if="finding.fix?.transform" type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="emit('fix')"><i class="ti ti-wand me-1"></i>{{ t('Fix') }}</button>
      <router-link v-if="finding.fix" :to="finding.fix.url" class="btn btn-sm"><i class="ti ti-edit me-1"></i>{{ finding.fix.tool === 'importer' ? t('Import') : t('Open in WikiEdit') }}</router-link>
      <button v-if="finding.items.length" type="button" class="btn btn-sm btn-ghost-secondary ms-auto" :aria-expanded="open" @click="open = !open"><i class="ti me-1" :class="open ? 'ti-chevron-up' : 'ti-list'"></i>{{ finding.items.length }}</button>
    </div>
    <ul v-if="open" class="wi-finding-items">
      <li v-for="x in finding.items" :key="x">{{ x }}</li>
    </ul>
  </div>
</template>

<style scoped>
.wi-finding { border: 1px solid var(--z-border); border-left: 4px solid var(--wm); border-radius: 8px; padding: .75rem 1rem; display: flex; flex-direction: column; gap: .35rem; min-width: 0; line-height: 1.5; }
.wi-finding-head { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; overflow-wrap: anywhere; }
.wi-finding-sev { display: inline-flex; align-items: center; gap: .25rem; padding: .1rem .5rem; border-radius: 999px; font-size: .8rem; font-weight: 600; }
.wi-finding-items { margin: 0; padding-left: 1.25rem; max-height: 220px; overflow-y: auto; font-size: .875rem; overflow-wrap: anywhere; }
</style>
