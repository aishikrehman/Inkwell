<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { t } from '@/lib/i18n';
import { toolOf, type Step } from './shared';

const props = defineProps<{ step: Step; index: number; count: number }>();
const emit = defineEmits<{ up: []; down: []; remove: [] }>();

const o = computed(() => props.step.options);
const tidy = computed(() => {
  if (!o.value.tidy || typeof o.value.tidy !== 'object') o.value.tidy = {};
  return o.value.tidy as Record<string, unknown>;
});
const FIXES = [['links', 'Links'], ['cats', 'Categories'], ['templates', 'Templates'], ['renameAllTemplates', 'Rename all templates']] as const;
const PACKS = [['typography', 'Typography'], ['dashes', 'Dashes'], ['whitespace', 'Whitespace'], ['categories', 'Duplicate categories']] as const;

const lines = (k: string) => (Array.isArray(o.value[k]) ? (o.value[k] as string[]).join('\n') : '');
function setLines(k: string, v: string) {
  o.value[k] = [...new Set(v.split('\n').map((x) => x.trim()).filter(Boolean))];
}
const catLines = (op: 'add' | 'remove') => (Array.isArray(o.value.ops) ? (o.value.ops as { op: string; name: string }[]).filter((x) => x.op === op).map((x) => x.name).join('\n') : '');
function setCats(op: 'add' | 'remove', v: string) {
  const keep = (Array.isArray(o.value.ops) ? (o.value.ops as { op: string }[]) : []).filter((x) => x.op !== op);
  const names = [...new Set(v.split('\n').map((x) => x.trim()).filter(Boolean))];
  o.value.ops = [...keep, ...names.map((name) => ({ op, name }))];
}
const fix = (k: string) => o.value[k] !== false;
function setFix(k: string, on: boolean) {
  o.value[k] = on;
}

const raw = ref('');
const rawError = ref('');
const showRaw = ref(false);
watch(() => JSON.stringify(props.step.options), (v) => { if (!showRaw.value || !rawError.value) raw.value = JSON.stringify(JSON.parse(v), null, 2); }, { immediate: true });
function applyRaw() {
  try {
    const v = JSON.parse(raw.value || '{}') as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    props.step.options = v as Record<string, unknown>;
    rawError.value = '';
  } catch {
    rawError.value = t('Not valid JSON.');
  }
}
</script>

<template>
  <li class="wi-rstep" :class="{ 'is-off': step.enabled === false }">
    <div class="wi-rstep-head">
      <span class="wi-rstep-n">{{ index + 1 }}</span>
      <i :class="`ti ti-${toolOf(step.tool).icon}`" aria-hidden="true"></i>
      <strong class="wi-grow">{{ t(toolOf(step.tool).label) }}</strong>
      <label class="form-check form-switch m-0" :title="t('On')"><input class="form-check-input" type="checkbox" :checked="step.enabled !== false" :aria-label="t('On')" @change="step.enabled = ($event.target as HTMLInputElement).checked ? undefined : false" /></label>
      <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :disabled="index === 0" :title="t('Move up')" :aria-label="t('Move up')" @click="emit('up')"><i class="ti ti-arrow-up"></i></button>
      <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :disabled="index === count - 1" :title="t('Move down')" :aria-label="t('Move down')" @click="emit('down')"><i class="ti ti-arrow-down"></i></button>
      <button type="button" class="btn btn-sm btn-icon btn-ghost-danger" :title="t('Remove')" :aria-label="t('Remove')" @click="emit('remove')"><i class="ti ti-x"></i></button>
    </div>

    <div class="wi-rstep-body">
      <template v-if="step.tool === 'linkfixer'">
        <div class="wi-rstep-checks">
          <label v-for="[k, l] in FIXES" :key="k" class="form-check form-check-inline"><input class="form-check-input" type="checkbox" :checked="k === 'renameAllTemplates' ? o[k] === true : fix(k)" @change="setFix(k, ($event.target as HTMLInputElement).checked)" /><span class="form-check-label">{{ t(l) }}</span></label>
        </div>
      </template>

      <template v-else-if="step.tool === 'kitcat'">
        <div class="wi-rstep-checks">
          <label class="form-check form-check-inline"><input v-model="tidy.sort" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Sort') }}</span></label>
          <label class="form-check form-check-inline"><input v-model="tidy.removeRed" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove red categories') }}</span></label>
        </div>
        <div class="wi-rstep-grid">
          <textarea class="form-control" rows="2" :placeholder="t('Add (one per line)')" :aria-label="t('Add (one per line)')" :value="catLines('add')" @change="setCats('add', ($event.target as HTMLTextAreaElement).value)"></textarea>
          <textarea class="form-control" rows="2" :placeholder="t('Remove (one per line)')" :aria-label="t('Remove (one per line)')" :value="catLines('remove')" @change="setCats('remove', ($event.target as HTMLTextAreaElement).value)"></textarea>
        </div>
      </template>

      <template v-else-if="step.tool === 'reffill'">
        <input v-model="o.accessDate" class="form-control form-control-sm" :placeholder="t('Access date')" :aria-label="t('Access date')" maxlength="40" />
      </template>

      <template v-else-if="step.tool === 'tagger'">
        <div class="wi-rstep-grid">
          <textarea class="form-control" rows="2" :placeholder="t('Add (one per line)')" :aria-label="t('Add (one per line)')" :value="lines('add')" @change="setLines('add', ($event.target as HTMLTextAreaElement).value)"></textarea>
          <textarea class="form-control" rows="2" :placeholder="t('Remove (one per line)')" :aria-label="t('Remove (one per line)')" :value="lines('remove')" @change="setLines('remove', ($event.target as HTMLTextAreaElement).value)"></textarea>
        </div>
      </template>

      <template v-else-if="step.tool === 'batchedit'">
        <select v-model="o.pack" class="form-select form-select-sm" :aria-label="t('Rule pack')">
          <option v-for="[k, l] in PACKS" :key="k" :value="k">{{ t(l) }}</option>
        </select>
      </template>

      <template v-else-if="step.tool === 'translate'">
        <div class="wi-rstep-grid">
          <select v-model="o.engine" class="form-select form-select-sm" :aria-label="t('Engine')"><option value="mint">MinT</option><option value="google">Google</option></select>
          <input v-model="o.from" class="form-control form-control-sm" :placeholder="t('From (language code)')" :aria-label="t('From (language code)')" maxlength="20" />
        </div>
      </template>

      <template v-else-if="step.tool === 'fileusage'">
        <div class="wi-rstep-grid">
          <input v-model="o.from" class="form-control form-control-sm" :placeholder="t('Old file')" :aria-label="t('Old file')" />
          <input v-model="o.to" class="form-control form-control-sm" :placeholder="t('New file')" :aria-label="t('New file')" />
        </div>
      </template>

      <button type="button" class="btn btn-link btn-sm p-0 wi-rstep-raw" @click="showRaw = !showRaw"><i class="ti ti-braces me-1"></i>JSON</button>
      <div v-if="showRaw">
        <textarea v-model="raw" class="form-control wi-mono" rows="4" spellcheck="false" aria-label="JSON" @change="applyRaw"></textarea>
        <p v-if="rawError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ rawError }}</span></p>
      </div>
    </div>
  </li>
</template>

<style scoped>
.wi-rstep { border: 1px solid var(--z-border); border-radius: 8px; padding: .5rem .6rem; min-width: 0; }
.wi-rstep.is-off { opacity: .6; }
.wi-rstep-head { display: flex; align-items: center; gap: .4rem; }
.wi-rstep-n { display: inline-grid; place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 50%; background: var(--wm-soft, var(--z-bg-muted, #f1f3f5)); font-size: .75rem; font-weight: 600; }
.wi-rstep-body { margin-top: .4rem; display: flex; flex-direction: column; gap: .35rem; }
.wi-rstep-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: .4rem; }
.wi-rstep-checks { display: flex; flex-wrap: wrap; gap: .25rem .75rem; }
.wi-rstep-raw { align-self: flex-start; font-size: .75rem; }
.wi-mono { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .8rem; }
</style>
