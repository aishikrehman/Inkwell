<script setup lang="ts">
import { computed } from 'vue';
import { boot } from '@/lib/api';
import { t } from '@/lib/i18n';

const props = defineProps<{ loading?: boolean; blocked?: boolean; missingGrant?: boolean; noRight?: boolean; error?: string }>();
const msg = computed(() => {
  if (!boot.user || props.loading) return null;
  if (props.error) return { icon: 'alert-circle', cls: 'alert-danger', text: props.error };
  if (props.blocked) return { icon: 'ban', cls: 'alert-danger', text: t('You are blocked on this wiki.') };
  if (props.missingGrant) return { icon: 'key', cls: 'alert-warning', text: t("This {site} login can't upload, move, delete or protect files; the site admin needs to add those grants to the OAuth consumer on Meta.") };
  if (props.noRight) return { icon: 'lock', cls: 'alert-warning', text: t("Your account doesn't have this right on this wiki.") };
  return null;
});
</script>

<template>
  <div v-if="msg" class="alert wi-alert m-0" :class="msg.cls" role="status"><i :class="`ti ti-${msg.icon}`" aria-hidden="true"></i><span>{{ msg.text }}</span></div>
</template>
