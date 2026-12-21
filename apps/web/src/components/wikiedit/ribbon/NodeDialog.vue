<script setup lang="ts">
import { ref, watch } from 'vue';
import { t } from '@/lib/i18n';
import ZModal from '@/components/z/ZModal.vue';

const props = defineProps<{ open: boolean; text: string; busy?: boolean; error?: string; rtl?: boolean }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; apply: [text: string] }>();

const value = ref('');
watch(() => [props.open, props.text] as const, ([o, v]) => { if (o) value.value = v; }, { immediate: true });

function done() {
  if (props.busy) return;
  emit('apply', value.value);
  emit('update:open', false);
}
</script>

<template>
  <ZModal class="we-node" :open="open" :title="t('Edit as wikitext')" icon="code" :primary="t('Apply')" @update:open="(v: boolean) => emit('update:open', v)" @primary="done">
    <p v-if="busy" class="wi-hint">{{ t('Loading…') }}</p>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <textarea v-model="value" class="form-control wi-mono we-node-text" :dir="rtl ? 'rtl' : 'ltr'" :aria-label="t('Wikitext')" :disabled="busy"></textarea>
  </ZModal>
</template>

<style>
.we-node { width: min(40rem, calc(100vw - 1rem)); }
.we-node .z-dlg-text { white-space: normal; flex: 1 1 auto; min-width: 0; }
.we-node-text { min-height: 12rem; font-size: .85rem; }
</style>
