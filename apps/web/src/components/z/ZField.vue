<script setup lang="ts">
import { ref } from 'vue';
import { t } from '@/lib/i18n';

defineProps<{ label?: string; help?: string; error?: string | false | null; disabled?: boolean; forId?: string }>();
const open = ref(false);
</script>

<template>
  <div class="wi-field" :class="{ 'is-disabled': disabled, 'is-error': !!error }">
    <div v-if="label || $slots.label" class="wi-field-label">
      <label class="form-label" :for="forId"><slot name="label">{{ label }}</slot></label>
      <button v-if="help" type="button" class="wi-field-info" :class="{ 'is-on': open }" :title="help" :aria-label="t('More information')" :aria-expanded="open" @click="open = !open"><i class="ti ti-info-circle"></i></button>
    </div>
    <fieldset class="wi-field-box" :disabled="disabled"><slot /></fieldset>
    <div v-if="error" class="invalid-feedback d-block">{{ error }}</div>
    <div v-else-if="$slots.help" class="form-hint"><slot name="help" /></div>
    <div v-else-if="help && (open || !(label || $slots.label))" class="form-hint">{{ help }}</div>
  </div>
</template>
