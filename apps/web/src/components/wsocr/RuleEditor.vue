<script setup lang="ts">
import { ref } from 'vue';
import { t } from '@/lib/i18n';
import { parseRules, ruleError, rulesText, type Rule } from './clean';

const rules = defineModel<Rule[]>({ required: true });
defineProps<{ wiki: string }>();
const bulk = ref<string | null>(null);

function add() {
  rules.value = [...rules.value, { find: '', replace: '', regex: false, on: true }];
}
function remove(i: number) {
  rules.value = rules.value.filter((_, j) => j !== i);
}
function move(i: number, d: number) {
  const j = i + d;
  if (j < 0 || j >= rules.value.length) return;
  const next = [...rules.value];
  [next[i], next[j]] = [next[j], next[i]];
  rules.value = next;
}
function openBulk() {
  bulk.value = rulesText(rules.value);
}
function applyBulk() {
  if (bulk.value === null) return;
  rules.value = parseRules(bulk.value);
  bulk.value = null;
}
</script>

<template>
  <div class="wi-ocr-rules">
    <p class="wi-hint">{{ t('Find and replace rules for {wiki}, applied in order after the clean-up. Kept in this browser.', { wiki: wiki || '—' }) }}</p>
    <p v-if="!rules.length" class="wi-hint">{{ t('No rules yet.') }}</p>
    <div v-for="(r, i) in rules" :key="i" class="wi-ocr-rule" :class="{ 'is-off': !r.on }">
      <input v-model="r.on" class="form-check-input" type="checkbox" :aria-label="t('Use this rule')" />
      <input v-model="r.find" class="form-control form-control-sm" :placeholder="t('Find')" spellcheck="false" :aria-label="t('Find')" />
      <input v-model="r.replace" class="form-control form-control-sm" :placeholder="t('Replace with')" spellcheck="false" :aria-label="t('Replace with')" />
      <label class="form-check form-check-inline m-0" :title="t('Regular expression')"><input v-model="r.regex" class="form-check-input" type="checkbox" /><span class="form-check-label">.*</span></label>
      <span class="wi-ocr-rule-btns">
        <button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" :aria-label="t('Move up')" :disabled="i === 0" @click="move(i, -1)"><i class="ti ti-arrow-up"></i></button>
        <button type="button" class="btn btn-sm btn-ghost-danger btn-icon" :aria-label="t('Remove')" @click="remove(i)"><i class="ti ti-x"></i></button>
      </span>
      <div v-if="ruleError(r)" class="wi-ocr-rule-err text-red">{{ ruleError(r) }}</div>
    </div>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm" @click="add"><i class="ti ti-plus me-1"></i>{{ t('Add rule') }}</button>
      <button type="button" class="btn btn-sm btn-ghost-secondary" @click="openBulk"><i class="ti ti-file-text me-1"></i>{{ t('Edit as text') }}</button>
    </div>
    <div v-if="bulk !== null" class="wi-ocr-bulk">
      <p class="wi-hint">{{ t('One rule per line: find, a tab, then the replacement. Start a line with re: for a regular expression.') }}</p>
      <textarea v-model="bulk" class="form-control wi-ocr-mono" rows="6" spellcheck="false"></textarea>
      <div class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" @click="applyBulk">{{ t('Use these rules') }}</button>
        <button type="button" class="btn btn-sm" @click="bulk = null">{{ t('Cancel') }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-ocr-rule { display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(0, 1fr) auto auto; gap: .375rem; align-items: center; margin-bottom: .375rem; }
.wi-ocr-rule.is-off input.form-control { opacity: .55; }
.wi-ocr-rule-btns { display: flex; gap: .125rem; }
.wi-ocr-rule-err { grid-column: 2 / -1; font-size: .75rem; }
.wi-ocr-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .8rem; }
@media (max-width: 480px) {
  .wi-ocr-rule { grid-template-columns: auto minmax(0, 1fr) minmax(0, 1fr); }
  .wi-ocr-rule > label { grid-column: 2; }
}
</style>
