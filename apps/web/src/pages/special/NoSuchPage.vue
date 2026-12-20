<script setup lang="ts">
import { t } from '@/lib/i18n';
import { pathOf } from '@/components/shell/nav';
</script>

<template>
  <div class="empty">
    <div class="empty-icon"><i class="ti ti-map-question"></i></div>
    <p class="empty-title">{{ t('There is no page at this address.') }}</p>
    <div class="empty-action btn-list justify-content-center">
      <router-link to="/" class="btn btn-primary"><i class="ti ti-home me-1"></i>{{ t('Main Page') }}</router-link>
      <router-link :to="pathOf('specialpages')" class="btn">{{ t('Special pages') }}</router-link>
    </div>
  </div>
</template>
