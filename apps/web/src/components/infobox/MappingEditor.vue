<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { get } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import { cleanField, FORMATS, PROP_RE, readSourcePage, writeSourcePage, type DateStyle, type Field, type Format, type Mapping, type Suggestion, type TemplateInfo } from './mapping';

const props = defineProps<{ wiki: string; modelValue: Mapping }>();
const emit = defineEmits<{ 'update:modelValue': [m: Mapping] }>();

interface Row { name: string; label: string; description: string; aliases: string[]; suggestion: Suggestion | null; property: string; format: Format; max: number; style: DateStyle; template: string; link: boolean; unit: boolean }

const names = computed(() => Object.keys(props.modelValue).sort((a, b) => a.localeCompare(b)));
const current = ref('');
const newName = ref('');
const rows = ref<Row[]>([]);
const info = ref<TemplateInfo | null>(null);
const busy = reactive({ params: false, suggest: false, page: false });
const error = ref('');
const notice = ref('');
const extraParam = ref('');
const pageTitle = ref(readSourcePage(props.wiki));
const jsonText = ref('');
const onlyMapped = ref(false);

watch(() => props.wiki, (w) => { pageTitle.value = readSourcePage(w); current.value = ''; rows.value = []; info.value = null; });

function rowFrom(name: string, f: Field | undefined, extra: Partial<Row> = {}): Row {
  return {
    name, label: '', description: '', aliases: [], suggestion: null,
    property: f?.property || '', format: f?.format || 'auto', max: f?.max || 1, style: f?.style || 'long',
    template: f?.template || '', link: f?.link !== false, unit: f?.unit !== false, ...extra,
  };
}

function open(name: string) {
  current.value = name;
  info.value = null;
  error.value = '';
  notice.value = '';
  const m = props.modelValue[name] || {};
  rows.value = Object.entries(m).map(([p, f]) => rowFrom(p, f));
  void loadParams(false);
}

function commit() {
  if (!current.value) return;
  const fields: Record<string, Field> = {};
  for (const r of rows.value) {
    const p = r.property.trim().toUpperCase();
    if (!PROP_RE.test(p)) continue;
    fields[r.name] = cleanField({ property: p, format: r.format, max: r.max, style: r.style, template: r.template, link: r.link, unit: r.unit });
  }
  emit('update:modelValue', { ...props.modelValue, [current.value]: fields });
}

async function loadParams(suggest: boolean) {
  if (!current.value || !props.wiki) return;
  error.value = '';
  busy[suggest ? 'suggest' : 'params'] = true;
  try {
    const r = await get<TemplateInfo>(`/api/infobox/template?wiki=${encodeURIComponent(props.wiki)}&template=${encodeURIComponent(current.value)}${suggest ? '&suggest=1' : ''}`);
    info.value = r;
    const have = new Map(rows.value.map((x) => [x.name, x]));
    const next: Row[] = [];
    for (const p of r.params) {
      const old = have.get(p.name);
      have.delete(p.name);
      next.push({ ...(old || rowFrom(p.name, undefined)), label: p.label, description: p.description, aliases: p.aliases, suggestion: p.suggestion || old?.suggestion || null });
    }
    rows.value = [...next, ...have.values()];
    if (r.missing) notice.value = t('{name} does not exist on this wiki.', { name: current.value });
    else if (!r.params.length) notice.value = t('No parameter list found. Add parameters by hand.');
    else if (suggest) notice.value = t('{n} suggestions.', { n: r.params.filter((p) => p.suggestion).length });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.params = false;
    busy.suggest = false;
  }
}

function addTemplate() {
  const n = newName.value.replace(/_/g, ' ').trim();
  if (!n) return;
  newName.value = '';
  if (!props.modelValue[n]) emit('update:modelValue', { ...props.modelValue, [n]: {} });
  open(n);
}

function removeTemplate(name: string) {
  if (!window.confirm(t('Remove the mapping for {name}?', { name }))) return;
  const next = { ...props.modelValue };
  delete next[name];
  emit('update:modelValue', next);
  if (current.value === name) { current.value = ''; rows.value = []; }
}

function addParam() {
  const n = extraParam.value.trim();
  if (!n || /[|{}=\n]/.test(n) || rows.value.some((r) => r.name === n)) return;
  rows.value.push(rowFrom(n, undefined));
  extraParam.value = '';
}

function useSuggestion(r: Row) {
  if (!r.suggestion) return;
  r.property = r.suggestion.property;
  r.format = r.suggestion.format;
  commit();
}

function useAllSuggestions() {
  for (const r of rows.value) if (r.suggestion && !r.property) { r.property = r.suggestion.property; r.format = r.suggestion.format; }
  commit();
}

const shownRows = computed(() => (onlyMapped.value ? rows.value.filter((r) => r.property.trim()) : rows.value));
const openSuggestions = computed(() => rows.value.filter((r) => r.suggestion && !r.property).length);
const fieldCount = (name: string) => Object.keys(props.modelValue[name] || {}).length;
const propBad = (r: Row) => !!r.property.trim() && !PROP_RE.test(r.property.trim().toUpperCase());

async function loadPage(mode: 'replace' | 'merge') {
  const title = pageTitle.value.trim();
  if (!title || !props.wiki) return;
  error.value = '';
  notice.value = '';
  busy.page = true;
  try {
    const r = await get<{ title: string; revid: number; mapping: Mapping }>(`/api/infobox/mapping?wiki=${encodeURIComponent(props.wiki)}&title=${encodeURIComponent(title)}`);
    writeSourcePage(props.wiki, title);
    emit('update:modelValue', mode === 'replace' ? r.mapping : { ...props.modelValue, ...r.mapping });
    current.value = '';
    rows.value = [];
    notice.value = t('{n} templates loaded from {title}.', { n: Object.keys(r.mapping).length, title: r.title });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.page = false;
  }
}

function showJson() {
  jsonText.value = JSON.stringify(props.modelValue, null, 2);
}

function applyJson() {
  error.value = '';
  try {
    const raw = JSON.parse(jsonText.value) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(t('The JSON must be an object.'));
    const o = raw as Record<string, unknown>;
    const m = (o.templates && typeof o.templates === 'object' ? o.templates : o) as Mapping;
    emit('update:modelValue', m);
    current.value = '';
    rows.value = [];
    notice.value = t('Mapping replaced.');
  } catch (e) {
    error.value = errText(e);
  }
}

function copyJson() {
  navigator.clipboard?.writeText(JSON.stringify(props.modelValue, null, 2)).catch(() => {});
}
</script>

<template>
  <div class="wi-ib-map">
    <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
    <div v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></div>

    <ZField :label="t('Infobox templates')" :help="t('Each template has its own list: parameter → Wikidata property. Kept in this browser for this wiki.')">
      <div v-if="names.length" class="wi-ib-chips">
        <span v-for="n in names" :key="n" class="wi-ib-chip" :class="{ 'is-on': n === current }">
          <button type="button" class="btn btn-sm" :class="n === current ? 'btn-primary' : ''" @click="open(n)"><i class="ti ti-template me-1"></i>{{ n }} <span class="badge bg-blue-lt ms-1">{{ fieldCount(n) }}</span></button>
          <button type="button" class="btn btn-sm btn-ghost-danger" :aria-label="t('Remove')" :title="t('Remove')" @click="removeTemplate(n)"><i class="ti ti-x"></i></button>
        </span>
      </div>
      <p v-else class="text-secondary mb-2">{{ t('No templates yet.') }}</p>
      <div class="wi-ib-inline">
        <input v-model="newName" class="form-control" :placeholder="t('Template name')" :aria-label="t('Template name')" @keydown.enter="addTemplate" />
        <button type="button" class="btn" :disabled="!newName.trim()" @click="addTemplate"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
      </div>
    </ZField>

    <div v-if="current" class="wi-ib-edit">
      <div class="wi-ib-edit-head">
        <h4 class="m-0"><i class="ti ti-template me-1"></i>{{ current }}</h4>
        <span v-if="info" class="badge" :class="info.source === 'templatedata' ? 'bg-green-lt' : info.source === 'wikitext' ? 'bg-yellow-lt' : 'bg-secondary-lt'">
          <i :class="info.source === 'templatedata' ? 'ti ti-circle-check' : 'ti ti-alert-triangle'"></i>
          {{ info.source === 'templatedata' ? t('TemplateData') : info.source === 'wikitext' ? t('From the template code') : t('No parameter list') }}
        </span>
      </div>
      <div class="wi-actions">
        <button type="button" class="btn" :disabled="busy.params || busy.suggest" @click="loadParams(true)"><i class="ti ti-bulb me-1"></i>{{ busy.suggest ? t('Looking…') : t('Suggest properties') }}</button>
        <button v-if="openSuggestions" type="button" class="btn" @click="useAllSuggestions"><i class="ti ti-checks me-1"></i>{{ t('Use {n} suggestions', { n: openSuggestions }) }}</button>
        <label class="form-check form-switch m-0"><input v-model="onlyMapped" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Only mapped') }}</span></label>
      </div>
      <div v-if="busy.params" class="text-secondary">{{ t('Loading…') }}</div>
      <div class="table-responsive wi-ib-scroll">
        <table class="table card-table table-vcenter wi-ib-table">
          <thead>
            <tr><th>{{ t('Parameter') }}</th><th>{{ t('Property') }}</th><th>{{ t('Format') }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="r in shownRows" :key="r.name" :class="{ 'is-mapped': r.property.trim() }">
              <td class="wi-ib-name">
                <code>{{ r.name }}</code>
                <div v-if="r.label" class="small text-secondary">{{ r.label }}</div>
              </td>
              <td>
                <input v-model="r.property" class="form-control form-control-sm wi-mono wi-ib-prop" :class="{ 'is-invalid': propBad(r) }" placeholder="P…" :aria-label="t('Property for {name}', { name: r.name })" @change="commit" />
                <button v-if="r.suggestion && r.suggestion.property !== r.property.trim().toUpperCase()" type="button" class="btn btn-sm btn-ghost-primary wi-ib-sug" :title="r.suggestion.from === 'maps' ? t('From TemplateData') : t('Found by label')" @click="useSuggestion(r)">
                  <i class="ti ti-bulb me-1"></i>{{ r.suggestion.property }}<template v-if="r.suggestion.label"> · {{ r.suggestion.label }}</template>
                </button>
              </td>
              <td>
                <select v-model="r.format" class="form-select form-select-sm" :aria-label="t('Format')" @change="commit">
                  <option v-for="f in FORMATS" :key="f.value" :value="f.value">{{ t(f.label) }}</option>
                </select>
                <div v-if="r.property.trim()" class="wi-ib-opts">
                  <label class="wi-ib-opt">{{ t('At most') }} <input v-model.number="r.max" class="form-control form-control-sm" type="number" min="1" max="20" @change="commit" /></label>
                  <label v-if="r.format === 'date' || r.format === 'auto'" class="wi-ib-opt">
                    <select v-model="r.style" class="form-select form-select-sm" :aria-label="t('Date style')" @change="commit">
                      <option value="long">{{ t('Long date') }}</option>
                      <option value="iso">YYYY-MM-DD</option>
                      <option value="year">{{ t('Year only') }}</option>
                    </select>
                  </label>
                  <label v-if="r.format === 'item' || r.format === 'auto'" class="form-check m-0"><input v-model="r.link" class="form-check-input" type="checkbox" @change="commit" /><span class="form-check-label">{{ t('Link') }}</span></label>
                  <label v-if="r.format === 'quantity' || r.format === 'auto'" class="form-check m-0"><input v-model="r.unit" class="form-check-input" type="checkbox" @change="commit" /><span class="form-check-label">{{ t('Unit') }}</span></label>
                  <input v-if="r.format === 'coord'" v-model="r.template" class="form-control form-control-sm" :placeholder="t('Template, e.g. coord')" :aria-label="t('Coordinates template')" @change="commit" />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="wi-ib-inline">
        <input v-model="extraParam" class="form-control form-control-sm" :placeholder="t('Another parameter')" :aria-label="t('Another parameter')" @keydown.enter="addParam" />
        <button type="button" class="btn btn-sm" :disabled="!extraParam.trim()" @click="addParam"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
      </div>
    </div>

    <ZFold :title="t('Load from a wiki page')" icon="file-download">
      <ZField :label="t('JSON page')" :help="t('A page on this wiki that holds the mapping as JSON, in the same shape as the JSON box.')">
        <input v-model="pageTitle" class="form-control" @keydown.enter="loadPage('replace')" />
      </ZField>
      <div class="wi-actions">
        <button type="button" class="btn" :disabled="busy.page || !pageTitle.trim()" @click="loadPage('replace')"><i class="ti ti-download me-1"></i>{{ t('Replace') }}</button>
        <button type="button" class="btn" :disabled="busy.page || !pageTitle.trim()" @click="loadPage('merge')"><i class="ti ti-arrow-merge me-1"></i>{{ t('Merge') }}</button>
      </div>
    </ZFold>

    <ZFold :title="t('JSON')" icon="braces" @update:model-value="(o) => o && showJson()">
      <textarea v-model="jsonText" class="form-control wi-mono" rows="8" :aria-label="t('JSON')"></textarea>
      <div class="wi-actions">
        <button type="button" class="btn" @click="copyJson"><i class="ti ti-copy me-1"></i>{{ t('Copy') }}</button>
        <button type="button" class="btn" :disabled="!jsonText.trim()" @click="applyJson"><i class="ti ti-upload me-1"></i>{{ t('Use this JSON') }}</button>
      </div>
    </ZFold>
  </div>
</template>

<style scoped>
.wi-ib-chips { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: .75rem; }
.wi-ib-chip { display: inline-flex; align-items: center; gap: .125rem; }
.wi-ib-inline { display: flex; gap: .5rem; align-items: center; }
.wi-ib-inline .form-control { flex: 1; min-width: 0; }
.wi-ib-edit { margin: 1rem 0; padding: 1rem; border: 1px solid var(--z-border, #dde1e6); border-radius: .75rem; background: var(--wm-tint, transparent); }
.wi-ib-edit-head { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; justify-content: space-between; margin-bottom: .75rem; }
.wi-ib-scroll { max-height: 55vh; overflow: auto; margin: .75rem 0; }
.wi-ib-table td { vertical-align: top; }
.wi-ib-name { overflow-wrap: anywhere; min-width: 7rem; }
.wi-ib-prop { max-width: 8rem; }
.wi-ib-sug { margin-top: .25rem; white-space: normal; text-align: start; }
.wi-ib-opts { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin-top: .375rem; }
.wi-ib-opt { display: inline-flex; align-items: center; gap: .25rem; font-size: .8125rem; }
.wi-ib-opt input { width: 4rem; }
tr.is-mapped td:first-child { box-shadow: inset 3px 0 0 var(--wm-blue, #36c); }
</style>
