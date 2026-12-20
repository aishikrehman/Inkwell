<script setup lang="ts">
import { t } from '@/lib/i18n';
import { dismissToast, toasts } from './toast';

const ICON = { success: 'circle-check', error: 'alert-circle', info: 'info-circle' } as const;
const WM = { success: 'green', error: 'red', info: 'blue' } as const;
</script>

<template>
  <div class="wi-toasts" role="status" aria-live="polite">
    <TransitionGroup name="wi-toast">
      <div v-for="x in toasts" :key="x.id" class="wi-toast" :class="'is-' + x.kind" :data-wm="WM[x.kind]">
        <i :class="`ti ti-${ICON[x.kind]} wm-text`" aria-hidden="true"></i>
        <span class="wi-toast-text">{{ x.text }}<a v-if="x.href" :href="x.href" target="_blank" rel="noopener" class="ms-1">{{ t(x.link || 'Open') }}</a></span>
        <button type="button" class="wi-toast-x" :aria-label="t('Close')" @click="dismissToast(x.id)"><i class="ti ti-x"></i></button>
      </div>
    </TransitionGroup>
  </div>
</template>
