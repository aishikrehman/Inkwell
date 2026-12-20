<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';

const props = defineProps<{ step: number; labels?: string[] }>();
const items = computed(() => (props.labels || ['Pages', 'Options', 'Review', 'Saved']).map((label, i) => ({ n: i + 1, label })));
</script>

<template>
  <ol class="wi-steps" :aria-label="t('Steps')">
    <li v-for="it in items" :key="it.n" :class="{ 'is-done': it.n < step, 'is-on': it.n === step }" :aria-current="it.n === step ? 'step' : undefined">
      <span class="wi-step-n"><i v-if="it.n < step" class="ti ti-check"></i><template v-else>{{ it.n }}</template></span>
      <span class="wi-step-l">{{ t(it.label) }}</span>
    </li>
  </ol>
</template>
