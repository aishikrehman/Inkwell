<script setup lang="ts">
export type StatusKind = 'ok' | 'warn' | 'bad' | 'info' | 'busy' | 'wait';
defineProps<{ kind: StatusKind; text: string }>();
const LOOK: Record<StatusKind, { cls: string; icon: string }> = {
  ok: { cls: 'bg-green-lt', icon: 'circle-check' },
  warn: { cls: 'bg-yellow-lt', icon: 'alert-triangle' },
  bad: { cls: 'bg-red-lt', icon: 'circle-x' },
  info: { cls: 'bg-blue-lt', icon: 'info-circle' },
  busy: { cls: 'bg-azure-lt', icon: 'loader-2' },
  wait: { cls: 'bg-secondary-lt', icon: 'clock' },
};
</script>

<template>
  <span class="badge md-status" :class="LOOK[kind].cls"><i :class="['ti', `ti-${LOOK[kind].icon}`, { 'md-spin': kind === 'busy' }]" aria-hidden="true"></i>{{ text }}</span>
</template>

<style scoped>
.md-status { display: inline-flex; align-items: center; gap: .3rem; white-space: normal; text-align: start; }
.md-spin { animation: md-spin 1s linear infinite; }
@keyframes md-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .md-spin { animation: none; } }
</style>
