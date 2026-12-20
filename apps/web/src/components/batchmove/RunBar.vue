<script setup lang="ts">
import { t } from '@/lib/i18n';

defineProps<{ run: { running: boolean; paused: boolean; stopping: boolean; done: number; total: number; current: string }; progress: number }>();
defineEmits<{ pause: []; resume: []; stop: [] }>();
</script>

<template>
  <div v-if="run.running || run.total" class="wi-runbar">
    <div v-if="run.running" class="wi-actions">
      <button v-if="!run.paused" type="button" class="btn btn-sm" :disabled="run.stopping" @click="$emit('pause')"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
      <button v-else type="button" class="btn btn-sm btn-primary" @click="$emit('resume')"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
      <button type="button" class="btn btn-sm btn-outline-danger" :disabled="run.stopping" @click="$emit('stop')"><i class="ti ti-player-stop me-1"></i>{{ run.stopping ? t('Stopping…') : t('Stop') }}</button>
    </div>
    <div class="progress wi-progress" role="progressbar" :aria-label="t('Progress')" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" :style="{ width: progress + '%' }"></div></div>
    <p class="form-hint">{{ t('{done} of {total} done', { done: run.done, total: run.total }) }}<template v-if="run.current"> · {{ run.paused ? t('Paused') : t('Now: {title}', { title: run.current }) }}</template></p>
  </div>
</template>
