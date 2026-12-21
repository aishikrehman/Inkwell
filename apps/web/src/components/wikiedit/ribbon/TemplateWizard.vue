<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { writeStore } from '@/lib/store';
import ZModal from '@/components/z/ZModal.vue';
import { draftKey, type Draft } from '../shared';
import type { Ctx } from './types';

interface Ns { template: string; file: string; user: string; category: string }
interface P { id: number; name: string; label: string; description: string; type: string; need: 'required' | 'suggested' | 'optional'; default: string }

const props = defineProps<{ open: boolean; ctx: Ctx }>();
const emit = defineEmits<{ 'update:open': [open: boolean] }>();

const TYPES = ['unknown', 'line', 'string', 'content', 'unbalanced-wikitext', 'number', 'boolean', 'date', 'url', 'wiki-page-name', 'wiki-template-name', 'wiki-file-name', 'wiki-user-name'];

const tab = ref<'create' | 'copy'>('create');
const ns = ref<Ns | null>(null);
const error = ref('');
const busy = ref(false);

let nextId = 1;
const name = ref('');
const description = ref('');
const format = ref<'inline' | 'block'>('block');
const infobox = ref(false);
const params = ref<P[]>([]);
const mkParam = (): P => ({ id: nextId++, name: '', label: '', description: '', type: 'unknown', need: 'optional', default: '' });

const source = ref('');
const sourceTitle = ref('');
const engine = ref<'none' | 'mint' | 'google'>('none');
const copied = ref('');
const copyTarget = ref('');

watch(() => props.open, (o) => {
  if (!o) return;
  error.value = '';
  if (!source.value) source.value = props.ctx.source;
  if (!params.value.length) params.value = [mkParam()];
  get<Ns>(`/api/wikiedit/templates/ns?wiki=${encodeURIComponent(props.ctx.wiki)}`).then((n) => { ns.value = n; }).catch((e) => { error.value = errText(e); });
}, { immediate: true });

function bare(s: string): string {
  const v = s.replace(/_/g, ' ').trim();
  const i = v.indexOf(':');
  if (i < 0) return v;
  const p = v.slice(0, i).trim().toLowerCase();
  return p === 'template' || p === ns.value?.template.toLowerCase() ? v.slice(i + 1).trim() : v;
}
const full = (s: string) => (s ? `${ns.value?.template || 'Template'}:${bare(s)}` : '');

const used = computed(() => params.value.filter((p) => p.name.trim()));

function body(): string {
  const ps = used.value;
  const arg = (p: P) => `{{{${p.name.trim()}|${p.default}}}}`;
  if (!infobox.value) return ps.map(arg).join(format.value === 'block' ? '\n' : ' ');
  const lines = ['{| class="infobox" style="width:22em"', '|+ {{PAGENAME}}'];
  for (const p of ps) lines.push(`{{#if:${arg(p)}|`, '{{!}}-', `! ${p.label.trim() || p.name.trim()}`, `{{!}} ${arg(p)}`, '}}');
  lines.push('|}');
  return lines.join('\n');
}

function templatedata(): string {
  const lang = props.ctx.lang || 'en';
  const text = (s: string) => ({ [lang]: s.trim() });
  const out: Record<string, unknown> = {};
  if (description.value.trim()) out.description = text(description.value);
  const ps: Record<string, Record<string, unknown>> = {};
  for (const p of used.value) {
    const o: Record<string, unknown> = {};
    if (p.label.trim()) o.label = text(p.label);
    if (p.description.trim()) o.description = text(p.description);
    if (p.type !== 'unknown') o.type = p.type;
    if (p.need === 'required') o.required = true;
    if (p.need === 'suggested') o.suggested = true;
    if (p.default.trim()) o.default = text(p.default);
    ps[p.name.trim()] = o;
  }
  out.params = ps;
  out.paramOrder = used.value.map((p) => p.name.trim());
  out.format = format.value;
  return JSON.stringify(out, null, '\t');
}

const created = computed(() => `${body()}<noinclude>\n<templatedata>\n${templatedata()}\n</templatedata>\n</noinclude>`);
const dupes = computed(() => {
  const seen = new Set<string>();
  return used.value.some((p) => { const k = p.name.trim(); if (seen.has(k)) return true; seen.add(k); return false; });
});

function removeParam(p: P) {
  params.value = params.value.filter((x) => x !== p);
  if (!params.value.length) params.value = [mkParam()];
}
function move(p: P, d: number) {
  const i = params.value.indexOf(p);
  const j = i + d;
  if (j < 0 || j >= params.value.length) return;
  const list = [...params.value];
  [list[i], list[j]] = [list[j], list[i]];
  params.value = list;
}

async function copy() {
  const tt = sourceTitle.value.trim();
  if (!tt || !source.value.trim()) return;
  busy.value = true;
  error.value = '';
  copied.value = '';
  try {
    const title = tt.includes(':') ? tt : `Template:${tt}`;
    const r = await post<{ text: string; sourceTitle: string }>('/api/import/prepare', { source: source.value.trim(), wiki: props.ctx.wiki, title, engine: engine.value, translateTitle: false });
    copied.value = r.text;
    if (!copyTarget.value.trim()) copyTarget.value = bare(r.sourceTitle || tt);
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

const target = computed(() => full(tab.value === 'create' ? name.value : copyTarget.value));
const output = computed(() => (tab.value === 'create' ? (used.value.length || description.value.trim() || name.value.trim() ? created.value : '') : copied.value));
const ready = computed(() => !!target.value && !!output.value.trim() && !(tab.value === 'create' && dupes.value));

function openTab() {
  if (!ready.value) {
    error.value = tab.value === 'create' ? t('Give a template name and at least one parameter.') : t('Load a template first.');
    return;
  }
  const d: Draft = { text: output.value, revid: 0, at: Date.now() };
  writeStore(draftKey(props.ctx.wiki, target.value), d);
  window.open(`/tool/wikiedit?wiki=${encodeURIComponent(props.ctx.wiki)}&title=${encodeURIComponent(target.value)}`, '_blank', 'noopener');
}
</script>

<template>
  <ZModal class="we-tw" :open="open" :title="t('Template wizard')" icon="template" :primary="t('Open in a new editor tab')" :secondary="t('Close')" @update:open="(v: boolean) => emit('update:open', v)" @primary="openTab">
    <div class="we-tw-tabs" role="tablist">
      <button type="button" role="tab" class="we-tw-tab" :class="{ on: tab === 'create' }" :aria-selected="tab === 'create'" @click="tab = 'create'"><i class="ti ti-square-plus"></i>{{ t('Create a template') }}</button>
      <button type="button" role="tab" class="we-tw-tab" :class="{ on: tab === 'copy' }" :aria-selected="tab === 'copy'" @click="tab = 'copy'"><i class="ti ti-copy"></i>{{ t('Copy from another wiki') }}</button>
    </div>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

    <template v-if="tab === 'create'">
      <div class="we-tw-grid">
        <label class="we-tw-f"><span>{{ t('Template name') }}</span><span class="we-tw-pre"><small v-if="ns">{{ ns.template }}:</small><input v-model="name" class="form-control form-control-sm" /></span></label>
        <label class="we-tw-f"><span>{{ t('Description') }}</span><input v-model="description" class="form-control form-control-sm" /></label>
      </div>
      <div class="we-tw-params">
        <div v-for="(p, i) in params" :key="p.id" class="we-tw-p">
          <div class="we-tw-prow">
            <input v-model="p.name" class="form-control form-control-sm" :placeholder="t('Parameter name')" :aria-label="t('Parameter name')" />
            <input v-model="p.label" class="form-control form-control-sm" :placeholder="t('Label')" :aria-label="t('Label')" />
            <select v-model="p.type" class="form-select form-select-sm" :aria-label="t('Type')">
              <option v-for="ty in TYPES" :key="ty" :value="ty">{{ ty }}</option>
            </select>
            <select v-model="p.need" class="form-select form-select-sm" :aria-label="t('Status')">
              <option value="required">{{ t('Required') }}</option>
              <option value="suggested">{{ t('Suggested') }}</option>
              <option value="optional">{{ t('Optional') }}</option>
            </select>
          </div>
          <div class="we-tw-prow">
            <input v-model="p.description" class="form-control form-control-sm" :placeholder="t('Description')" :aria-label="t('Description')" />
            <input v-model="p.default" class="form-control form-control-sm" :placeholder="t('Default')" :aria-label="t('Default')" />
            <span class="we-tw-act">
              <button type="button" class="btn btn-sm btn-icon" :disabled="i === 0" :title="t('Move up')" :aria-label="t('Move up')" @click="move(p, -1)"><i class="ti ti-arrow-up"></i></button>
              <button type="button" class="btn btn-sm btn-icon" :disabled="i === params.length - 1" :title="t('Move down')" :aria-label="t('Move down')" @click="move(p, 1)"><i class="ti ti-arrow-down"></i></button>
              <button type="button" class="btn btn-sm btn-icon" :title="t('Remove')" :aria-label="t('Remove')" @click="removeParam(p)"><i class="ti ti-x"></i></button>
            </span>
          </div>
        </div>
      </div>
      <p v-if="dupes" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Two parameters have the same name.') }}</span></p>
      <div class="we-tw-row">
        <button type="button" class="btn btn-sm" @click="params.push(mkParam())"><i class="ti ti-plus me-1"></i>{{ t('Add parameter') }}</button>
        <select v-model="format" class="form-select form-select-sm w-auto" :aria-label="t('Format')">
          <option value="inline">{{ t('Inline') }}</option>
          <option value="block">{{ t('One per line') }}</option>
        </select>
        <label class="form-check m-0"><input v-model="infobox" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Infobox layout') }}</span></label>
      </div>
    </template>

    <template v-else>
      <div class="we-tw-grid">
        <label class="we-tw-f"><span>{{ t('Source wiki') }}</span><input v-model="source" class="form-control form-control-sm" placeholder="enwiki" /></label>
        <label class="we-tw-f"><span>{{ t('Template') }}</span><input v-model="sourceTitle" class="form-control form-control-sm" @keydown.enter.prevent="copy" /></label>
        <label class="we-tw-f"><span>{{ t('Translation') }}</span>
          <select v-model="engine" class="form-select form-select-sm">
            <option value="none">{{ t('None') }}</option>
            <option value="mint">MinT</option>
            <option value="google">Google</option>
          </select>
        </label>
        <label class="we-tw-f"><span>{{ t('New name') }}</span><span class="we-tw-pre"><small v-if="ns">{{ ns.template }}:</small><input v-model="copyTarget" class="form-control form-control-sm" /></span></label>
      </div>
      <div class="we-tw-row">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !sourceTitle.trim() || !source.trim()" @click="copy">
          <span v-if="busy" class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span><i v-else class="ti ti-download me-1"></i>{{ t('Load') }}
        </button>
      </div>
      <textarea v-if="copied" v-model="copied" class="form-control we-tw-code" rows="10" :aria-label="t('Code')" spellcheck="false"></textarea>
    </template>

    <pre v-if="tab === 'create' && output" class="we-tw-code">{{ output }}</pre>
    <small v-if="target" class="we-tw-target"><i class="ti ti-file-text"></i>{{ target }}</small>
  </ZModal>
</template>

<style scoped>
.we-tw { width: min(48rem, calc(100vw - 1rem)); max-height: calc(100vh - 2rem); }
.we-tw :deep(.z-dlg-text) { white-space: normal; flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: .6rem; }
.we-tw :deep(.z-dlg-text > strong) { margin-bottom: 0 !important; }
@media (max-width: 575.98px) { .we-tw :deep(.z-dlg-ico) { display: none; } }
.we-tw-tabs { display: flex; gap: .25rem; border-bottom: 1px solid var(--z-border); }
.we-tw-tab { display: inline-flex; align-items: center; gap: .35rem; border: 0; background: none; padding: .4rem .7rem; border-bottom: 2px solid transparent; color: var(--z-fg-muted); font-size: .875rem; }
.we-tw-tab.on { color: var(--z-brand); border-bottom-color: var(--z-brand); font-weight: 500; }
.we-tw-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: .5rem; }
.we-tw-f { display: flex; flex-direction: column; gap: .15rem; font-size: .8125rem; color: var(--z-fg-muted); min-width: 0; }
.we-tw-pre { display: flex; align-items: center; gap: .25rem; }
.we-tw-pre small { flex: none; }
.we-tw-params { display: flex; flex-direction: column; gap: .5rem; max-height: 40vh; overflow: auto; padding: 2px; }
.we-tw-p { display: flex; flex-direction: column; gap: .3rem; padding: .5rem; border: 1px solid var(--z-border); border-radius: 10px; }
.we-tw-prow { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: .35rem; align-items: center; }
.we-tw-act { display: flex; justify-content: flex-end; gap: .15rem; }
.we-tw-row { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.we-tw-code { margin: 0; max-height: 14rem; overflow: auto; padding: .6rem .75rem; border-radius: 10px; background: var(--z-surface-2); font-family: var(--z-font-mono, monospace); font-size: .8125rem; white-space: pre-wrap; overflow-wrap: anywhere; }
textarea.we-tw-code { max-height: none; }
.we-tw-target { display: inline-flex; align-items: center; gap: .35rem; color: var(--z-fg-muted); overflow-wrap: anywhere; }
</style>
