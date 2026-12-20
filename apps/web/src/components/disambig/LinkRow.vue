<script setup lang="ts">
import { t } from '@/lib/i18n';
import type { Choice, DabOption, LinkOccurrence } from './shared';

defineProps<{ link: LinkOccurrence; options: DabOption[] | null; disabled?: boolean; firstSection?: string | null }>();
const choice = defineModel<Choice>({ required: true });
const optLabel = (o: DabOption) => `${o.target}${o.description && o.description !== o.target ? ' — ' + o.description.slice(0, 90) : ''}${o.missing ? ' ' + t('(missing)') : o.disambig ? ' ' + t('(disambiguation)') : ''}`;
</script>

<template>
  <div class="wi-dab-link" :class="{ 'is-changed': choice.value !== 'keep' }">
    <p class="wi-dab-ctx wi-mono"><span class="wi-hint">…{{ link.before }}</span><mark>{{ link.raw }}</mark><span class="wi-hint">{{ link.after }}…</span></p>
    <p class="wi-hint">
      <span v-if="link.section">{{ t('Section: {name}', { name: link.section }) }}</span>
      <span v-if="firstSection !== undefined && firstSection !== null"> · {{ t('First linked in: {name}', { name: firstSection || t('lead') }) }}</span>
    </p>
    <div class="wi-row">
      <select v-model="choice.value" class="form-select form-select-sm" :disabled="disabled" :aria-label="t('What to do with this link')">
        <option value="keep">{{ t('Keep as it is') }}</option>
        <option value="unlink">{{ t('Remove the link, keep the text') }}</option>
        <optgroup v-if="options && options.length" :label="t('Link to')">
          <option v-for="o in options" :key="o.target" :value="`to:${o.target}`">{{ optLabel(o) }}</option>
        </optgroup>
        <option value="other">{{ t('Link to another page…') }}</option>
      </select>
      <input v-if="choice.value === 'other'" v-model="choice.other" class="form-control form-control-sm" :disabled="disabled" :placeholder="t('Page title')" :aria-label="t('Page title')" />
    </div>
  </div>
</template>

<style scoped>
.wi-dab-link { border: 1px solid var(--z-border); border-radius: 8px; padding: .5rem .65rem; display: flex; flex-direction: column; gap: .35rem; min-width: 0; }
.wi-dab-link.is-changed { border-color: var(--z-brand); }
.wi-dab-ctx { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.wi-dab-ctx mark { background: var(--z-brand-soft); color: inherit; padding: 0 .15rem; border-radius: 3px; }
.wi-row > .form-select { flex: 1 1 14rem; min-width: 0; width: auto; }
</style>
