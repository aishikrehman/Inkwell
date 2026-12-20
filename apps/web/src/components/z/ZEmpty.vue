<script setup lang="ts">
defineProps<{ icon: string; title?: string; text?: string; wm?: 'blue' | 'green' | 'red' }>();
</script>

<template>
  <div class="wi-empty-card">
    <span class="wi-empty-ico" :class="{ 'wm-tint': wm }" :data-wm="wm" aria-hidden="true"><i :class="`ti ti-${icon}`"></i></span>
    <p v-if="title" class="wi-empty-title">{{ title }}</p>
    <p v-if="text || $slots.default" class="wi-empty-text"><slot>{{ text }}</slot></p>
  </div>
</template>
