<script setup lang="ts">
import { t } from '@/lib/i18n';
import ZField from '@/components/z/ZField.vue';
import { newAction, regexError, type ActionDraft, type ActionType } from './types';

const props = defineProps<{ modelValue: ActionDraft[]; prefix: string; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [list: ActionDraft[]] }>();

const TYPES: { value: ActionType; label: string; icon: string }[] = [
  { value: 'addcat', label: 'Add categories', icon: 'folder-plus' },
  { value: 'removecat', label: 'Remove categories', icon: 'folder-minus' },
  { value: 'replace', label: 'Replace text', icon: 'replace' },
  { value: 'template', label: 'Add or replace a template', icon: 'brackets' },
  { value: 'append', label: 'Add text', icon: 'text-plus' },
  { value: 'degrandparent', label: 'De-grandparent', icon: 'hierarchy-2' },
];

const typeOf = (v: ActionType) => TYPES.find((x) => x.value === v)!;

function add(type: ActionType) {
  emit('update:modelValue', [...props.modelValue, newAction(type)]);
}
function drop(id: number) {
  emit('update:modelValue', props.modelValue.filter((a) => a.id !== id));
}
function move(id: number, by: number) {
  const list = [...props.modelValue];
  const i = list.findIndex((a) => a.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  emit('update:modelValue', list);
}
</script>

<template>
  <div class="wi-fb-actions">
    <p v-if="!modelValue.length" class="wi-hint">{{ t('Add one or more changes. They run in this order on every selected file.') }}</p>
    <fieldset v-for="(a, i) in modelValue" :key="a.id" class="wi-fb-action" :disabled="disabled">
      <div class="wi-fb-action-head">
        <i :class="`ti ti-${typeOf(a.type).icon}`" aria-hidden="true"></i>
        <strong class="wi-grow">{{ i + 1 }}. {{ t(typeOf(a.type).label) }}</strong>
        <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Move up')" :disabled="i === 0" @click="move(a.id, -1)"><i class="ti ti-arrow-up"></i></button>
        <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Move down')" :disabled="i === modelValue.length - 1" @click="move(a.id, 1)"><i class="ti ti-arrow-down"></i></button>
        <button type="button" class="btn btn-sm btn-icon btn-ghost-danger" :aria-label="t('Remove')" @click="drop(a.id)"><i class="ti ti-x"></i></button>
      </div>

      <ZField v-if="a.type === 'addcat' || a.type === 'removecat'" :label="t('Categories')" :help="t('One per line, with or without the {prefix}: prefix', { prefix })">
        <textarea v-model="a.names" class="form-control" rows="3" spellcheck="false"></textarea>
      </ZField>

      <template v-else-if="a.type === 'replace'">
        <ZField :label="t('Find')" :error="regexError(a)">
          <textarea v-model="a.find" class="form-control wi-mono" rows="2" spellcheck="false"></textarea>
        </ZField>
        <ZField :label="t('Replace with')" :help="a.regex ? t('$1, $2 … insert groups; \\n inserts a new line.') : ''">
          <textarea v-model="a.replace" class="form-control wi-mono" rows="2" spellcheck="false"></textarea>
        </ZField>
        <div class="wi-actions wi-flush-top">
          <label class="form-check form-check-inline"><input v-model="a.regex" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Regular expression') }}</span></label>
          <label v-if="a.regex" class="wi-fb-flags">{{ t('Flags') }} <input v-model="a.flags" class="form-control form-control-sm" maxlength="4" placeholder="imsu" spellcheck="false" /></label>
        </div>
      </template>

      <template v-else-if="a.type === 'template'">
        <ZField :label="t('Template call')" :help="t('For example {{Cc-zero}} or {{Check categories|year=2026}}')">
          <textarea v-model="a.text" class="form-control wi-mono" rows="2" spellcheck="false"></textarea>
        </ZField>
        <ZField :label="t('If the file already has it')">
          <label class="form-check"><input v-model="a.mode" class="form-check-input" type="radio" :name="`wi-fb-mode-${a.id}`" value="replace" /><span class="form-check-label">{{ t('Replace it (and the templates listed below)') }}</span></label>
          <label class="form-check"><input v-model="a.mode" class="form-check-input" type="radio" :name="`wi-fb-mode-${a.id}`" value="add" /><span class="form-check-label">{{ t('Leave the file alone') }}</span></label>
        </ZField>
        <ZField v-if="a.mode === 'replace'" :label="t('Also replace these templates')" :help="t('Template names, one per line, e.g. an old licence template')">
          <textarea v-model="a.replaces" class="form-control" rows="2" spellcheck="false"></textarea>
        </ZField>
        <ZField :label="t('Where to add it when missing')">
          <div class="wi-inline-radios">
            <label class="form-check form-check-inline"><input v-model="a.position" class="form-check-input" type="radio" :name="`wi-fb-pos-${a.id}`" value="top" /><span class="form-check-label">{{ t('Top') }}</span></label>
            <label class="form-check form-check-inline"><input v-model="a.position" class="form-check-input" type="radio" :name="`wi-fb-pos-${a.id}`" value="bottom" /><span class="form-check-label">{{ t('Above the categories') }}</span></label>
          </div>
        </ZField>
      </template>

      <template v-else-if="a.type === 'append'">
        <ZField :label="t('Text')" :help="t('Files that already contain this text are left alone.')">
          <textarea v-model="a.text" class="form-control wi-mono" rows="3" spellcheck="false"></textarea>
        </ZField>
        <div class="wi-inline-radios">
          <label class="form-check form-check-inline"><input v-model="a.position" class="form-check-input" type="radio" :name="`wi-fb-apos-${a.id}`" value="top" /><span class="form-check-label">{{ t('At the top') }}</span></label>
          <label class="form-check form-check-inline"><input v-model="a.position" class="form-check-input" type="radio" :name="`wi-fb-apos-${a.id}`" value="bottom" /><span class="form-check-label">{{ t('At the end') }}</span></label>
        </div>
      </template>

      <template v-else>
        <ZField :label="t('Parent category')" :help="t('Removed from files that are also in one of its subcategories.')">
          <input v-model="a.category" class="form-control" spellcheck="false" />
        </ZField>
        <ZField :label="t('Subcategory depth')">
          <select v-model.number="a.depth" class="form-select">
            <option v-for="d in [1, 2, 3, 4, 5]" :key="d" :value="d">{{ d }}</option>
          </select>
        </ZField>
      </template>
    </fieldset>

    <div class="wi-actions">
      <div class="wi-fb-add">
        <select class="form-select" :disabled="disabled" :aria-label="t('Add a change')" @change="add(($event.target as HTMLSelectElement).value as ActionType); ($event.target as HTMLSelectElement).value = ''">
          <option value="">{{ t('Add a change…') }}</option>
          <option v-for="x in TYPES" :key="x.value" :value="x.value">{{ t(x.label) }}</option>
        </select>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-fb-action { border: 1px solid var(--z-border); border-radius: 8px; padding: .75rem; margin: 0 0 .75rem; min-width: 0; }
.wi-fb-action-head { display: flex; align-items: center; gap: .35rem; margin-bottom: .5rem; }
.wi-fb-flags { display: inline-flex; align-items: center; gap: .35rem; font-size: .875rem; }
.wi-fb-flags input { width: 5rem; }
.wi-fb-add { flex: 1 1 14rem; min-width: 0; }
.wi-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .85rem; }
</style>
