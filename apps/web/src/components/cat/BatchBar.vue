<script setup lang="ts">
import { t } from '@/lib/i18n';
import { ref, watch } from 'vue';
import ZRunStats from '@/components/z/ZRunStats.vue';
import type { Batch } from './shared';

const props = defineProps<{ batch: Batch }>();
const startedAt = ref<number | null>(null);
watch(() => props.batch.state.running, (on) => { if (on) startedAt.value = Date.now(); }, { immediate: true });
</script>

<template>
  <div v-if="batch.state.running || batch.state.total" class="wi-cat-batch">
    <ZRunStats :done="batch.state.done" :total="batch.state.total" :saved="batch.state.saved" :unchanged="batch.state.unchanged" :skipped="batch.state.skipped" :errors="batch.state.error" :running="batch.state.running" :paused="batch.state.paused" :current="batch.state.current" :started-at="startedAt" />
    <div v-if="batch.state.running" class="wi-actions wi-sticky-m">
      <template v-if="batch.state.running">
        <button v-if="!batch.state.paused" type="button" class="btn btn-sm" :disabled="batch.state.stopping" @click="batch.pause()"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
        <button v-else type="button" class="btn btn-sm btn-primary" @click="batch.resume()"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
        <button type="button" class="btn btn-sm btn-outline-danger" :disabled="batch.state.stopping" @click="batch.stop()"><i class="ti ti-player-stop me-1"></i>{{ batch.state.stopping ? t('Stopping…') : t('Stop') }}</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.wi-cat-batch { margin: 0.75rem 0; }
</style>
