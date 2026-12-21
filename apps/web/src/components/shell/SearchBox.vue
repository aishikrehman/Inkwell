<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import { openPalette } from '@/lib/palette';

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const hint = computed(() => (mac ? '⌘K' : 'Ctrl K'));
</script>

<template>
  <div role="search" class="z-search wi-search">
    <i class="ti ti-search"></i>
    <button type="button" class="wi-search-btn" aria-haspopup="dialog" :aria-label="t('Search')" :aria-keyshortcuts="mac ? 'Meta+K' : 'Control+K'" @click="openPalette()">
      <span>{{ t('Search {site}') }}</span>
    </button>
    <kbd>{{ hint }}</kbd>
  </div>
</template>
