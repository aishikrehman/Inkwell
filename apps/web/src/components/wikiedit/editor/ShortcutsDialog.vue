<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import { t } from '@/lib/i18n';
import ZModal from '@/components/z/ZModal.vue';
import ShortcutsList from './ShortcutsList.vue';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ 'update:open': [open: boolean] }>();
const list = ref<InstanceType<typeof ShortcutsList> | null>(null);
watch(() => props.open, async (o) => { if (o) { await nextTick(); list.value?.focus(); } }, { immediate: true });
</script>

<template>
  <ZModal class="we-keys" :open="open" :title="t('Keyboard shortcuts')" icon="keyboard" :primary="t('Close')" @update:open="(v: boolean) => emit('update:open', v)" @primary="emit('update:open', false)">
    <ShortcutsList ref="list" />
  </ZModal>
</template>

<style>
.we-keys { width: min(38rem, calc(100vw - 1rem)); }
.we-keys .z-dlg-text { white-space: normal; flex: 1 1 auto; min-width: 0; }
</style>
