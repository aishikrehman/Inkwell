<script setup lang="ts">
import { ref } from 'vue';
import { boot } from '@/lib/api';
import { t } from '@/lib/i18n';
import LoginCard from '@/components/LoginCard.vue';
import AudioTrim from '@/components/mediax/AudioTrim.vue';
import FileQueue from '@/components/mediax/FileQueue.vue';
import VideoCut from '@/components/mediax/VideoCut.vue';

const tab = ref<'audio' | 'video'>('audio');
const queue = ref<InstanceType<typeof FileQueue> | null>(null);
const add = (file: File) => { void queue.value?.add([{ file }]); };
</script>

<template>
  <div class="wi-tool wi-avtrim" data-wm="red">
    <LoginCard v-if="!boot.user" :what="t('Log in to upload.')" />
    <div class="row g-3">
      <div class="col-12 col-xl-6 wi-col">
        <ul class="nav nav-tabs av-tabs" role="tablist">
          <li class="nav-item" role="presentation"><button type="button" class="nav-link" :class="{ active: tab === 'audio' }" role="tab" :aria-selected="tab === 'audio'" @click="tab = 'audio'"><i class="ti ti-wave-sine me-1"></i>{{ t('Trim audio') }}</button></li>
          <li class="nav-item" role="presentation"><button type="button" class="nav-link" :class="{ active: tab === 'video' }" role="tab" :aria-selected="tab === 'video'" @click="tab = 'video'"><i class="ti ti-movie me-1"></i>{{ t('Cut video') }}</button></li>
        </ul>
        <AudioTrim v-show="tab === 'audio'" @result="add" />
        <VideoCut v-show="tab === 'video'" @result="add" />
        <p class="wi-hint"><i class="ti ti-shield-lock me-1"></i>{{ t('Files are cut in your browser; only the clip you upload leaves your computer.') }}</p>
      </div>
      <div class="col-12 col-xl-6 wi-col">
        <FileQueue ref="queue" empty-icon="scissors" :empty-text="t('Make a clip, then add it here to upload it.')" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.av-tabs .nav-link { min-height: 44px; }
</style>
