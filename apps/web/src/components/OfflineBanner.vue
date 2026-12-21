<script setup lang="ts">
import { t } from '@/lib/i18n';
import { applyUpdate, online, updateReady } from '@/lib/offline';
import { useCloudDrafts } from '@/lib/clouddrafts';

const { pending, state } = useCloudDrafts();
</script>

<template>
  <div v-if="!online || updateReady || state === 'error'" class="ob" role="status" aria-live="polite">
    <div v-if="!online" class="ob-bar is-off">
      <i class="ti ti-cloud-off" aria-hidden="true"></i>
      <span class="ob-text"><strong>{{ t('Offline') }}</strong> · {{ t('Pages you have read still open. Drafts stay on this device.') }}</span>
      <span v-if="pending" class="badge bg-orange-lt"><i class="ti ti-clock-up me-1"></i>{{ t('{n} drafts to sync', { n: pending }) }}</span>
    </div>
    <div v-else-if="state === 'error'" class="ob-bar is-warn">
      <i class="ti ti-cloud-x" aria-hidden="true"></i>
      <span class="ob-text"><strong>{{ t('Not synced') }}</strong> · {{ t('Drafts are safe on this device and will sync later.') }}</span>
    </div>
    <div v-if="updateReady" class="ob-bar is-new">
      <i class="ti ti-sparkles" aria-hidden="true"></i>
      <span class="ob-text">{{ t('A new version is ready.') }}</span>
      <button type="button" class="btn btn-sm btn-primary" @click="applyUpdate"><i class="ti ti-refresh me-1"></i>{{ t('Reload') }}</button>
    </div>
  </div>
</template>

<style scoped>
.ob { display: flex; flex-direction: column; gap: .5rem; }
.ob-bar { display: flex; align-items: center; flex-wrap: wrap; gap: .6rem; padding: .6rem 1rem; border-radius: .75rem; border: 1px solid; font-size: .9375rem; line-height: 1.5; }
.ob-bar > .ti { font-size: 1.25rem; flex: none; }
.ob-text { flex: 1 1 14rem; min-width: 0; }
.ob-bar.is-off { background: color-mix(in srgb, var(--z-fg-muted) 10%, var(--z-card, #fff)); border-color: color-mix(in srgb, var(--z-fg-muted) 30%, transparent); color: var(--z-fg); }
.ob-bar.is-warn { background: color-mix(in srgb, var(--z-orange, #e8a33d) 12%, var(--z-card, #fff)); border-color: color-mix(in srgb, var(--z-orange, #e8a33d) 40%, transparent); color: var(--z-fg); }
.ob-bar.is-new { background: var(--z-brand-soft); border-color: color-mix(in srgb, var(--z-brand) 35%, transparent); color: var(--z-fg); }
.ob-bar .btn { min-height: 40px; }
</style>
