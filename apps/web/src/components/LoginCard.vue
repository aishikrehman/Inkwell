<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { boot, loginHref } from '@/lib/api';
import { t } from '@/lib/i18n';
import { bootError, bootReady } from '@/lib/session';

defineProps<{ what?: string }>();
const route = useRoute();
const unavailable = computed(() => bootReady.value && !bootError.value && !boot.features.login);
</script>

<template>
  <div v-if="unavailable" class="alert alert-warning wi-alert"><i class="ti ti-alert-triangle"></i><span>{{ t('Saving is not available: login is not set up on this server.') }}</span></div>
  <div v-else class="alert alert-info wi-alert wi-login-card">
    <i class="ti ti-lock"></i><span class="wi-grow">{{ what || t('Log in to save.') }}</span>
    <a class="btn btn-primary btn-sm" :href="loginHref(route.fullPath)"><i class="ti ti-login me-1"></i>{{ t('Log in') }}</a>
  </div>
</template>
