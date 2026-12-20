<script setup lang="ts">
import { ref } from 'vue';
import { t } from '@/lib/i18n';
import ZModal from '@/components/z/ZModal.vue';

const open = ref(false);
const text = ref('');
const heading = ref('');
let done: ((ok: boolean) => void) | null = null;

function ask(message: string, title?: string): Promise<boolean> {
  text.value = message;
  heading.value = title || '';
  open.value = true;
  return new Promise((r) => { done = r; });
}
function close(ok: boolean) {
  open.value = false;
  const d = done;
  done = null;
  if (d) d(ok);
}
defineExpose({ ask });
</script>

<template>
  <ZModal :open="open" :title="heading || t('Save automatically?')" :primary="t('Continue')" @primary="close(true)" @default="close(false)" @update:open="(v: boolean) => { if (!v) close(false); }">
    <p class="m-0">{{ text }}</p>
  </ZModal>
</template>
