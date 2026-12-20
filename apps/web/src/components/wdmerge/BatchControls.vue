<script setup lang="ts">
import { t } from '@/lib/i18n';
import type { Batch } from './shared';

defineProps<{ batch: Batch }>();
</script>

<template>
  <div v-if="batch.state.running" class="wi-batch">
    <div class="wi-row">
      <span class="wi-grow wi-hint">{{ batch.state.paused ? t('Paused') : batch.state.current }} · {{ batch.state.done }}/{{ batch.state.total }}</span>
      <button v-if="!batch.state.paused" type="button" class="btn btn-sm" @click="batch.pause()"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
      <button v-else type="button" class="btn btn-sm" @click="batch.resume()"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
      <button type="button" class="btn btn-sm btn-outline-danger" :disabled="batch.state.stopping" @click="batch.stop()"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
    </div>
    <div class="progress progress-sm mt-2"><div class="progress-bar" :style="{ width: `${batch.progress.value}%` }"></div></div>
  </div>
</template>
