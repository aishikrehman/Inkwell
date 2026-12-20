<script setup lang="ts">
import { nextTick, ref, watch, onMounted } from 'vue';
import { t } from '@/lib/i18n';

const props = defineProps<{ open: boolean; title: string; primary?: string; secondary?: string; danger?: boolean; icon?: string }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; primary: []; default: [] }>();
const dlg = ref<HTMLDialogElement | null>(null);

async function sync() {
  await nextTick();
  const d = dlg.value;
  if (!d) return;
  if (props.open && !d.open) d.showModal();
  else if (!props.open && d.open) d.close();
}
watch(() => props.open, sync);
onMounted(sync);
function away() { emit('default'); emit('update:open', false); }
function yes() { emit('primary'); }
</script>

<template>
  <dialog ref="dlg" class="z-dlg wi-dlg" :class="{ 'is-danger': danger }" @cancel.prevent="away" @click.self="away">
    <form method="dialog" @submit.prevent="yes">
      <div class="z-dlg-body">
        <span class="z-dlg-ico"><i :class="`ti ti-${icon || (danger ? 'alert-triangle' : 'help-circle')}`"></i></span>
        <div class="z-dlg-text"><strong class="d-block mb-1">{{ title }}</strong><slot /></div>
      </div>
      <div class="z-dlg-foot">
        <button type="button" class="btn" @click="away">{{ secondary || t('Cancel') }}</button>
        <button type="submit" class="btn" :class="danger ? 'btn-danger' : 'btn-primary'">{{ primary || t('Continue') }}</button>
      </div>
    </form>
  </dialog>
</template>
