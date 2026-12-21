<script setup lang="ts">
import { t } from '@/lib/i18n';

defineProps<{ icon: string; wm: 'blue' | 'green' | 'red'; description: string }>();
const LINKS = [
  { to: '/wiki/Help:Contents', icon: 'help-circle', label: 'Help' },
  { to: '/wiki/Special:Preferences', icon: 'settings', label: 'Preferences' },
  { to: '/wiki/Special:MyEdits', icon: 'history', label: 'My edits' },
];
</script>

<template>
  <div class="wi-toolhead" :data-wm="wm">
    <span class="wi-toolhead-ico wm-tint" aria-hidden="true"><i :class="`ti ti-${icon}`"></i></span>
    <p class="wi-toolhead-desc" :title="description">{{ description }}</p>
    <nav class="wi-toolhead-links" :aria-label="t('Quick links')">
      <router-link v-for="l in LINKS" :key="l.to" :to="l.to" class="btn btn-sm btn-ghost-secondary" :title="t(l.label)"><i :class="`ti ti-${l.icon}`"></i><span class="wi-toolhead-lbl">{{ t(l.label) }}</span></router-link>
    </nav>
  </div>
</template>
