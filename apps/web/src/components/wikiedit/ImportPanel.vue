<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import type { Ctx, Proposal, Sel } from './shared';

const props = defineProps<{ ctx: Ctx; selection: Sel }>();
const emit = defineEmits<{ propose: [p: Proposal] }>();

interface Draft { sourceTitle: string; sourceRevid: number; ns: number; text: string; summary: string; analysis: { changes: unknown[]; missing: string[] } }

const title = ref('');
const engine = ref<'none' | 'mint' | 'google'>('none');
const busy = ref(false);
const error = ref('');
const draft = ref<Draft | null>(null);
const section = ref(0);
watch(() => [props.ctx.source, props.ctx.wiki], () => { draft.value = null; });

const sections = computed(() => {
  const text = draft.value?.text || '';
  const out: { name: string; text: string }[] = [];
  const heads = [...text.matchAll(/^==([^=].*?)==[ \t]*$/gm)];
  out.push({ name: t('Lead'), text: text.slice(0, heads[0]?.index ?? text.length) });
  heads.forEach((h, i) => out.push({ name: h[1].trim(), text: text.slice(h.index!, heads[i + 1]?.index ?? text.length) }));
  return out.filter((s) => s.text.trim());
});

async function fromItem() {
  if (!props.ctx.title || !props.ctx.source) return;
  busy.value = true;
  error.value = '';
  try {
    const r = await post<{ qid: string | null; sitelinks: { site: string; title: string }[] }>('/api/wikiedit/item', { wiki: props.ctx.wiki, title: props.ctx.title });
    const hit = r.sitelinks.find((s) => s.site === props.ctx.source);
    if (hit) title.value = hit.title;
    else error.value = r.qid ? t('The item has no page on {wiki}.', { wiki: props.ctx.source }) : t('This page is not connected to a Wikidata item.');
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function prepare() {
  const tt = title.value.trim();
  if (!tt || !props.ctx.source) return;
  busy.value = true;
  error.value = '';
  draft.value = null;
  try {
    draft.value = await post<Draft>('/api/import/prepare', { source: props.ctx.source, wiki: props.ctx.wiki, title: tt, engine: engine.value, translateTitle: false });
    section.value = 0;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

function replaceAll() {
  const d = draft.value;
  if (!d) return;
  emit('propose', { tool: 'import', label: t('Import'), basis: props.ctx.text, text: d.text, use: { imported: d.summary }, note: t('{n} links and templates changed to local pages', { n: d.analysis.changes.length }) });
}

function insertSection() {
  const d = draft.value;
  const sec = sections.value[section.value];
  if (!d || !sec) return;
  const text = props.ctx.text;
  const at = props.selection.text ? props.selection.from : text.length;
  const before = text.slice(0, at);
  const after = text.slice(props.selection.text ? props.selection.to : at);
  const chunk = sec.text.replace(/^\n+|\n+$/g, '');
  const sep = (s: string) => (s && !s.endsWith('\n\n') ? (s.endsWith('\n') ? '\n' : '\n\n') : '');
  const next = before + sep(before) + chunk + (after ? '\n\n' + after.replace(/^\n+/, '') : '\n');
  emit('propose', { tool: 'import', label: t('Insert a section'), basis: text, text: next, use: { imported: d.summary } });
}
</script>

<template>
  <div class="we-panel">
    <p v-if="!ctx.source" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a source wiki first.') }}</span></p>
    <template v-else>
      <div class="wi-row">
        <input v-model="title" class="form-control form-control-sm" :placeholder="t('Title on {wiki}', { wiki: ctx.source })" :aria-label="t('Source page')" @keydown.enter.prevent="prepare" />
        <button type="button" class="btn btn-sm" :disabled="busy || !ctx.title" :title="t('Use the page linked on Wikidata')" @click="fromItem"><i class="ti ti-database"></i></button>
      </div>
      <label class="form-label mb-0">{{ t('Translate templates') }}</label>
      <select v-model="engine" class="form-select form-select-sm" :aria-label="t('Translate templates')">
        <option value="none">{{ t('No translation') }}</option>
        <option value="mint">MinT</option>
        <option value="google">Google</option>
      </select>
      <div class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !title.trim()" @click="prepare"><i class="ti ti-download me-1"></i>{{ busy ? t('Working…') : t('Prepare') }}</button>
      </div>
    </template>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
    <template v-if="draft">
      <p class="wi-hint">{{ draft.sourceTitle }} · {{ t('Revision {id}', { id: draft.sourceRevid }) }} · {{ t('{n} red links left', { n: draft.analysis.missing.length }) }}</p>
      <div class="wi-actions">
        <button type="button" class="btn btn-sm btn-primary" @click="replaceAll"><i class="ti ti-replace me-1"></i>{{ ctx.text.trim() ? t('Replace the whole text') : t('Use as the text') }}</button>
      </div>
      <div v-if="sections.length > 1" class="we-sub">
        <label class="form-label mb-0">{{ t('Insert a section') }}</label>
        <select v-model.number="section" class="form-select form-select-sm" :aria-label="t('Section')">
          <option v-for="(s, i) in sections" :key="i" :value="i">{{ s.name }}</option>
        </select>
        <p class="wi-hint">{{ selection.text ? t('It replaces the selected text.') : t('It goes at the end of the text.') }}</p>
        <div class="wi-actions"><button type="button" class="btn btn-sm" @click="insertSection"><i class="ti ti-row-insert-bottom me-1"></i>{{ t('Insert a section') }}</button></div>
      </div>
    </template>
  </div>
</template>
