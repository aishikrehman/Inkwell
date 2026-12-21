<script setup lang="ts">
import { computed } from 'vue';
import { t } from '@/lib/i18n';
import type { LocalRule } from './types';

const props = defineProps<{ rules: LocalRule[]; on: Record<string, boolean> }>();
const found = computed(() => props.rules.filter((r) => r.count > 0));
const quiet = computed(() => props.rules.length - found.value.length);
</script>

<template>
  <div class="card">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-language me-1"></i>{{ t('Bangla localisation') }} <span class="badge bg-blue-lt ms-1">{{ found.length }}</span></h3>
    </div>
    <div class="card-body">
      <p v-if="!found.length" class="wi-hint"><i class="ti ti-circle-check text-green me-1"></i>{{ t('Digits, dates and punctuation are already in Bangla.') }}</p>
      <div v-for="r in found" :key="r.id" class="wi-lr" :class="{ 'is-on': on[r.id] }">
        <label class="wi-lr-row">
          <input v-model="on[r.id]" class="form-check-input" type="checkbox" />
          <span class="wi-grow">{{ t(r.label) }}</span>
          <span class="badge bg-secondary-lt">{{ r.count }}</span>
        </label>
        <ul class="wi-lr-samples">
          <li v-for="(x, i) in r.samples" :key="i"><del>{{ x.before }}</del> → <ins>{{ x.after }}</ins></li>
        </ul>
      </div>
      <p v-if="quiet && found.length" class="wi-hint">{{ t('{n} other rules found nothing.', { n: quiet }) }}</p>
    </div>
  </div>
</template>

<style scoped>
.wi-lr { border: 1px solid var(--z-border); border-radius: 8px; padding: 0.4rem 0.75rem; margin-bottom: 0.6rem; }
.wi-lr.is-on { border-color: color-mix(in srgb, var(--wm-blue, #36c) 45%, transparent); }
.wi-lr-row { display: flex; align-items: center; gap: 0.6rem; min-height: 40px; cursor: pointer; margin: 0; }
.wi-lr-samples { margin: 0 0 0.25rem 1.9rem; padding: 0; list-style: none; font-size: 0.85rem; color: var(--z-fg-muted); overflow-wrap: anywhere; }
.wi-lr-samples del { text-decoration: line-through; }
.wi-lr-samples ins { text-decoration: none; color: var(--z-fg); }
</style>
