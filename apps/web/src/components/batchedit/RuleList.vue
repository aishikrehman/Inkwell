<script setup lang="ts">
import { t } from '@/lib/i18n';
import { blankRule, type Rule } from './shared';

const rules = defineModel<Rule[]>({ required: true });
defineProps<{ disabled?: boolean }>();
const HELP = '"Only in the main text" skips templates, comments, <nowiki>, <pre>, <math> and similar tags, link targets and URLs. In regex replacements use $1, $<name>, \\n for a new line.';

function add(kind: Rule['kind']) {
  rules.value = [...rules.value, blankRule(kind)];
}
function remove(i: number) {
  rules.value = rules.value.filter((_, j) => j !== i);
}
function move(i: number, by: number) {
  const j = i + by;
  if (j < 0 || j >= rules.value.length) return;
  const next = [...rules.value];
  [next[i], next[j]] = [next[j], next[i]];
  rules.value = next;
}
function setAll(on: boolean) {
  rules.value = rules.value.map((r) => ({ ...r, enabled: on }));
}
function badRegex(r: Rule): boolean {
  if (r.kind !== 'regex' || !r.find) return false;
  try {
    new RegExp(r.find, 'g' + (r.flags || '').replace(/[^imsu]/g, ''));
    return false;
  } catch {
    return true;
  }
}
</script>

<template>
  <fieldset class="wi-be-rules" :disabled="disabled">
    <p v-if="!rules.length" class="wi-hint">{{ t('No rules yet. Add one or load a rule pack.') }}</p>
    <div v-for="(r, i) in rules" :key="i" class="wi-be-rule" :class="{ 'is-off': r.enabled === false }">
      <div class="wi-be-rule-head">
        <label class="form-check m-0"><input v-model="r.enabled" class="form-check-input" type="checkbox" :aria-label="t('Use this rule')" /><span class="form-check-label">{{ i + 1 }}</span></label>
        <select v-model="r.kind" class="form-select form-select-sm wi-be-kind" :aria-label="t('Rule type')">
          <option value="plain">{{ t('Plain text') }}</option>
          <option value="regex">{{ t('Regular expression') }}</option>
          <option value="dupcats">{{ t('Remove duplicate categories') }}</option>
        </select>
        <input v-model="r.name" class="form-control form-control-sm wi-grow" :placeholder="t('Name (optional, used in the summary)')" :aria-label="t('Rule name')" />
        <button type="button" class="btn btn-sm btn-icon" :title="t('Move up')" :aria-label="t('Move up')" :disabled="i === 0" @click="move(i, -1)"><i class="ti ti-arrow-up"></i></button>
        <button type="button" class="btn btn-sm btn-icon" :title="t('Move down')" :aria-label="t('Move down')" :disabled="i === rules.length - 1" @click="move(i, 1)"><i class="ti ti-arrow-down"></i></button>
        <button type="button" class="btn btn-sm btn-icon btn-ghost-danger" :title="t('Remove')" :aria-label="t('Remove')" @click="remove(i)"><i class="ti ti-x"></i></button>
      </div>
      <template v-if="r.kind !== 'dupcats'">
        <div class="wi-be-fr">
          <input v-model="r.find" class="form-control form-control-sm wi-mono" :class="{ 'is-invalid': badRegex(r) }" :placeholder="t('Find')" :aria-label="t('Find')" spellcheck="false" />
          <input v-model="r.replace" class="form-control form-control-sm wi-mono" :placeholder="t('Replace with')" :aria-label="t('Replace with')" spellcheck="false" />
        </div>
        <div class="wi-row wi-be-opts">
          <label class="form-check m-0"><input v-model="r.mainOnly" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Only in the main text') }}</span></label>
          <label v-if="r.kind === 'plain'" class="form-check m-0"><input class="form-check-input" type="checkbox" :checked="(r.flags || '').includes('i')" @change="r.flags = ($event.target as HTMLInputElement).checked ? 'i' : ''" /><span class="form-check-label">{{ t('Ignore case') }}</span></label>
          <label v-else class="wi-row wi-be-flags"><span class="wi-hint">{{ t('Flags') }}</span><input v-model="r.flags" class="form-control form-control-sm wi-mono" placeholder="ims" maxlength="4" /></label>
        </div>
        <p v-if="badRegex(r)" class="wi-hint text-danger">{{ t('This is not a valid regular expression.') }}</p>
      </template>
      <p v-else class="wi-hint">{{ t("Keeps the first of each category and removes the repeats, in any of the wiki's names for the category namespace.") }}</p>
    </div>
    <div class="wi-actions">
      <button type="button" class="btn btn-sm" @click="add('plain')"><i class="ti ti-plus me-1"></i>{{ t('Plain rule') }}</button>
      <button type="button" class="btn btn-sm" @click="add('regex')"><i class="ti ti-regex me-1"></i>{{ t('Regex rule') }}</button>
      <template v-if="rules.length">
        <button type="button" class="btn btn-sm" @click="setAll(true)">{{ t('Select all') }}</button>
        <button type="button" class="btn btn-sm" @click="setAll(false)">{{ t('Select none') }}</button>
        <button type="button" class="btn btn-sm btn-ghost-danger" @click="rules = []"><i class="ti ti-trash me-1"></i>{{ t('Clear') }}</button>
      </template>
    </div>
    <p class="wi-hint">{{ t(HELP) }}</p>
  </fieldset>
</template>

<style scoped>
.wi-be-rules { border: 0; padding: 0; margin: 0; min-width: 0; }
.wi-be-rule { border: 1px solid var(--z-border); border-radius: 8px; padding: .5rem .6rem; margin-bottom: .5rem; display: flex; flex-direction: column; gap: .4rem; min-width: 0; }
.wi-be-rule.is-off { opacity: .6; }
.wi-be-rule-head { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; min-width: 0; }
.wi-be-kind { width: auto; flex: 0 1 12rem; min-width: 0; }
.wi-be-rule-head .wi-grow { flex: 1 1 8rem; width: auto; }
.wi-be-fr { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: .4rem; }
.wi-be-opts { gap: .25rem 1rem; }
.wi-be-flags { gap: .35rem; }
.wi-be-flags input { width: 4.5rem; flex: none; }
</style>
