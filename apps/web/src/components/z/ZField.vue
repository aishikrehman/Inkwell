<script setup lang="ts">
defineProps<{ label?: string; help?: string; error?: string | false | null; disabled?: boolean; forId?: string }>();
</script>

<template>
  <div class="wi-field" :class="{ 'is-disabled': disabled, 'is-error': !!error }">
    <label v-if="label || $slots.label" class="form-label" :for="forId"><slot name="label">{{ label }}</slot></label>
    <fieldset class="wi-field-box" :disabled="disabled"><slot /></fieldset>
    <div v-if="error" class="invalid-feedback d-block">{{ error }}</div>
    <div v-else-if="help || $slots.help" class="form-hint"><slot name="help">{{ help }}</slot></div>
  </div>
</template>
