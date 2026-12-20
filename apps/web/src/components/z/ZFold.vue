<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{ title?: string; description?: string; icon?: string; modelValue?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [open: boolean] }>();
const open = ref(!!props.modelValue);
watch(() => props.modelValue, (v) => { if (v !== undefined) open.value = v; });
function toggle() {
  open.value = !open.value;
  emit('update:modelValue', open.value);
}
</script>

<template>
  <div class="card wi-fold" :class="{ 'is-open': open }">
    <button type="button" class="wi-fold-head" :aria-expanded="open" @click="toggle">
      <i v-if="icon" :class="`ti ti-${icon} wi-fold-ico`" aria-hidden="true"></i>
      <span class="wi-fold-text">
        <span class="wi-fold-title"><slot name="title">{{ title }}</slot></span>
        <small v-if="description || $slots.description" class="wi-fold-desc"><slot name="description">{{ description }}</slot></small>
      </span>
      <i :class="open ? 'ti ti-chevron-up wi-fold-car' : 'ti ti-chevron-down wi-fold-car'" aria-hidden="true"></i>
    </button>
    <div v-show="open" class="card-body wi-fold-body"><slot /></div>
  </div>
</template>
