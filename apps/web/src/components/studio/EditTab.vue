<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import { toast } from '@/components/z/toast';
import CodeEditor from '@/components/wikiedit/CodeEditor.vue';
import CodeBox from '@/components/devdata/CodeBox.vue';
import { setTdBlock, tdFromParams, type Caps, type StudioPage } from './studio';

type Pane = 'code' | 'doc' | 'td';
interface Diff { title: string; exists: boolean; revid: number; same: boolean; diff: string }
interface Line { kind: 'in' | 'out' | 'err'; text: string }

const props = defineProps<{ initial?: string }>();
const titleIn = ref(props.initial || '');
const page = ref<StudioPage | null>(null);
const caps = ref<Caps | null>(null);
const code = ref('');
const doc = ref('');
const td = ref('');
const pane = ref<Pane>('code');
const error = ref('');
const busy = ref(false);
const callsKey = () => `wi-studio:calls:${target.value}:${page.value?.title || ''}`;
const calls = ref<string[]>([]);
const previews = ref<{ call: string; html: string; mode: string; error: string }[]>([]);
const consoleIn = ref('');
const consoleLog = ref<Line[]>([]);
const session = ref<number | null>(null);
const errorLine = ref<number | null>(null);
const saveTo = reactive({ code: '', doc: '' });
const diffs = ref<Diff[] | null>(null);
const note = ref('');
const saving = ref(false);

const isModule = computed(() => page.value?.kind === 'module');
const dirty = computed(() => !!page.value && (code.value !== page.value.code || doc.value !== page.value.doc.text));
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
const sandboxTitle = computed(() => {
  const u = boot.user?.username;
  const p = page.value;
  if (!u || !p) return '';
  return `User:${u}/sandbox/${p.title.replace(/^[^:]+:/, '')}`;
});

watch(calls, (v) => { if (page.value) writeStore(callsKey(), v); }, { deep: true });
watch(target, () => { page.value = null; caps.value = null; });

async function load() {
  const t0 = titleIn.value.trim();
  if (!t0 || !target.value) return;
  error.value = '';
  busy.value = true;
  diffs.value = null;
  try {
    const [p, c] = await Promise.all([
      get<StudioPage>(`/api/studio/page?wiki=${encodeURIComponent(target.value)}&title=${encodeURIComponent(t0)}`),
      get<Caps>(`/api/studio/caps?wiki=${encodeURIComponent(target.value)}`),
    ]);
    page.value = p;
    caps.value = c;
    code.value = p.code;
    doc.value = p.doc.text;
    td.value = p.templateData ? prettyJson(p.templateData) : '';
    saveTo.code = p.title;
    saveTo.doc = p.doc.title;
    const name = p.title.replace(/^[^:]+:/, '');
    calls.value = readStore<string[]>(callsKey(), [p.kind === 'module' ? `{{#invoke:${name}|main}}` : `{{${name}}}`]);
    previews.value = [];
    consoleLog.value = [];
    session.value = null;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

function prettyJson(s: string): string {
  try { return JSON.stringify(JSON.parse(s), null, '\t'); } catch { return s; }
}

const tdError = computed(() => {
  if (!td.value.trim()) return '';
  try { JSON.parse(td.value); return ''; } catch (e) { return (e as Error).message; }
});

function generateTd() { td.value = tdFromParams(page.value?.params || [], td.value || null); }
function tdToDoc() {
  if (tdError.value || !td.value.trim()) return;
  doc.value = setTdBlock(doc.value, td.value);
  toast('success', t('TemplateData put into the documentation.'));
}

async function render() {
  const p = page.value;
  if (!p) return;
  previews.value = [];
  for (const c of calls.value.filter((x) => x.trim())) {
    try {
      const r = await post<{ html: string; mode: string }>('/api/studio/preview', { wiki: target.value, title: p.title, code: code.value, call: c });
      previews.value.push({ call: c, html: r.html, mode: r.mode, error: '' });
    } catch (e) {
      previews.value.push({ call: c, html: '', mode: '', error: errText(e) });
    }
  }
}

async function ask() {
  const p = page.value;
  const q = consoleIn.value.trim();
  if (!p || !q) return;
  consoleLog.value.push({ kind: 'in', text: q });
  consoleIn.value = '';
  try {
    const r = await post<{ type: string; print: string; result: string; message: string; line: number | null; session: number | null }>('/api/studio/console', { wiki: target.value, title: p.title, code: code.value, question: q, session: session.value });
    session.value = r.session;
    if (r.print) consoleLog.value.push({ kind: 'out', text: r.print });
    if (r.type === 'error') { consoleLog.value.push({ kind: 'err', text: r.message }); errorLine.value = r.line; }
    else if (r.result) consoleLog.value.push({ kind: 'out', text: r.result });
  } catch (e) {
    consoleLog.value.push({ kind: 'err', text: errText(e) });
  }
}

async function review() {
  const p = page.value;
  if (!p) return;
  error.value = '';
  const items = [];
  if (code.value !== p.code || saveTo.code !== p.title) items.push({ title: saveTo.code.trim(), text: code.value });
  if (doc.value !== p.doc.text || (saveTo.doc !== p.doc.title && doc.value.trim())) items.push({ title: saveTo.doc.trim(), text: doc.value });
  if (!items.length) { diffs.value = []; return; }
  try {
    diffs.value = (await post<{ items: Diff[] }>('/api/studio/diff', { wiki: target.value, items })).items;
  } catch (e) {
    error.value = errText(e);
  }
}

async function save() {
  const list = diffs.value?.filter((d) => !d.same) || [];
  if (!list.length) return;
  saving.value = true;
  error.value = '';
  try {
    for (const d of list) {
      const text = d.title === saveTo.code.trim() ? code.value : doc.value;
      const r = await post<{ title: string; revid: number | null; nochange: boolean }>('/api/studio/save', { wiki: target.value, title: d.title, text, baseRevid: d.revid || undefined, note: note.value });
      toast('success', r.nochange ? t('No change') : t('Saved {title}.', { title: r.title }), r.revid && targetWiki.value ? { href: diffUrl(targetWiki.value, r.revid), link: t('diff') } : {});
    }
    diffs.value = null;
    await load();
  } catch (e) {
    error.value = errText(e);
  } finally {
    saving.value = false;
  }
}

function useSandbox() {
  if (!sandboxTitle.value) return;
  saveTo.code = sandboxTitle.value;
  saveTo.doc = `${sandboxTitle.value}/doc`;
  diffs.value = null;
}

if (props.initial) void load();
</script>

<template>
  <div class="row g-3">
    <div class="col-12 col-xl-7 wi-col">
      <div class="card">
        <div class="card-body">
          <div class="wi-st-load">
            <ZField :label="t('Template or module')"><input v-model="titleIn" class="form-control" :placeholder="'Template:… / Module:…'" @keydown.enter="load" /></ZField>
            <button type="button" class="btn btn-primary" :disabled="busy || !titleIn.trim() || !target" @click="load"><i class="ti ti-folder-open me-1"></i>{{ t('Open') }}</button>
          </div>
          <div v-if="page" class="wi-st-badges">
            <span class="badge" :class="isModule ? 'bg-purple-lt' : 'bg-blue-lt'"><i :class="`ti ti-${isModule ? 'moon' : 'template'} me-1`"></i>{{ isModule ? t('Module') : t('Template') }}</span>
            <span v-if="!page.exists" class="badge bg-yellow-lt"><i class="ti ti-file-plus me-1"></i>{{ t('New page') }}</span>
            <span v-if="caps" class="badge" :class="caps.templateSandbox ? 'bg-green-lt' : 'bg-secondary-lt'"><i :class="`ti ti-${caps.templateSandbox ? 'check' : 'minus'} me-1`"></i>{{ t('Live preview of unsaved code') }}</span>
            <span v-if="caps && isModule" class="badge" :class="caps.console ? 'bg-green-lt' : 'bg-secondary-lt'"><i :class="`ti ti-${caps.console ? 'check' : 'minus'} me-1`"></i>{{ t('Lua console') }}</span>
            <span v-if="dirty" class="badge bg-yellow-lt"><i class="ti ti-pencil me-1"></i>{{ t('Not saved') }}</span>
            <a class="ms-auto small" :href="wikiUrl(page.title)" target="_blank" rel="noopener">{{ page.title }}</a>
          </div>
        </div>
      </div>
      <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <div v-if="!page" class="card"><div class="card-body"><ZEmpty icon="code" :text="busy ? t('Loading…') : t('Open a template or a Lua module.')" wm="blue" /></div></div>
      <div v-else class="card">
        <div class="card-header">
          <ul class="nav nav-tabs card-header-tabs" role="tablist">
            <li class="nav-item"><button type="button" class="nav-link" :class="{ active: pane === 'code' }" role="tab" :aria-selected="pane === 'code'" @click="pane = 'code'"><i class="ti ti-code me-1"></i>{{ t('Code') }}</button></li>
            <li class="nav-item"><button type="button" class="nav-link" :class="{ active: pane === 'doc' }" role="tab" :aria-selected="pane === 'doc'" @click="pane = 'doc'"><i class="ti ti-file-text me-1"></i>/doc</button></li>
            <li class="nav-item"><button type="button" class="nav-link" :class="{ active: pane === 'td' }" role="tab" :aria-selected="pane === 'td'" @click="pane = 'td'"><i class="ti ti-braces me-1"></i>TemplateData</button></li>
          </ul>
        </div>
        <div class="card-body">
          <template v-if="pane === 'code'">
            <CodeBox v-if="isModule" v-model="code" lang="lua" :label="t('Lua code')" min-height="24rem" max-height="70vh" :error-line="errorLine" />
            <div v-else class="wi-st-wt"><CodeEditor v-model="code" :label="t('Template code')" :lang="targetWiki?.lang" :wiki="target" :wrap="true" /></div>
            <p v-if="page.params.length" class="form-hint mt-2">{{ t('Parameters') }}: <code v-for="p in page.params" :key="p" class="me-1">{{ p }}</code></p>
          </template>
          <div v-else-if="pane === 'doc'" class="wi-st-wt"><CodeEditor v-model="doc" :label="t('Documentation')" :lang="targetWiki?.lang" :wiki="target" :wrap="true" /></div>
          <template v-else>
            <CodeBox v-model="td" lang="json" :label="'TemplateData'" min-height="18rem" />
            <div v-if="tdError" class="wi-msg is-error mt-2"><i class="ti ti-alert-circle"></i><span class="wi-mono">{{ tdError }}</span></div>
            <div class="wi-actions">
              <button type="button" class="btn" @click="generateTd"><i class="ti ti-wand me-1"></i>{{ t('Add parameters from the code') }}</button>
              <button type="button" class="btn btn-primary" :disabled="!!tdError || !td.trim()" @click="tdToDoc"><i class="ti ti-arrow-bar-to-down me-1"></i>{{ t('Put into /doc') }}</button>
            </div>
          </template>
        </div>
      </div>
    </div>

    <div v-if="page" class="col-12 col-xl-5 wi-col">
      <div class="card" data-wm="green">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-test-pipe me-1"></i>{{ t('Test') }}</h3></div>
        <div class="card-body">
          <ZField :label="t('Sample calls')" :help="t('Rendered with the code in the editor, before saving.')">
            <div v-for="(_c, i) in calls" :key="i" class="wi-st-call">
              <textarea v-model="calls[i]" class="form-control wi-mono" rows="2" :aria-label="t('Sample call {n}', { n: i + 1 })"></textarea>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :aria-label="t('Remove')" @click="calls.splice(i, 1)"><i class="ti ti-trash"></i></button>
            </div>
          </ZField>
          <div class="wi-actions">
            <button type="button" class="btn" @click="calls.push(calls[calls.length - 1] || '')"><i class="ti ti-plus me-1"></i>{{ t('Add a call') }}</button>
            <button type="button" class="btn btn-primary" :disabled="!calls.some((c) => c.trim())" @click="render"><i class="ti ti-eye me-1"></i>{{ t('Render') }}</button>
          </div>
          <div v-for="(p, i) in previews" :key="i" class="wi-st-preview">
            <code class="small">{{ p.call }}</code>
            <span v-if="p.mode === 'substituted'" class="badge bg-yellow-lt ms-1" :title="t('This wiki cannot render unsaved code, so parameters were filled into the code first.')">{{ t('Approximate') }}</span>
            <div v-if="p.error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ p.error }}</span></div>
            <div v-else class="wi-st-html mw-parser-output" :lang="targetWiki?.lang" v-html="p.html"></div>
          </div>
        </div>
      </div>

      <div v-if="isModule && caps?.console" class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-terminal-2 me-1"></i>{{ t('Lua console') }}</h3></div>
        <div class="card-body">
          <div class="wi-st-log" role="log" aria-live="polite">
            <div v-for="(l, i) in consoleLog" :key="i" :class="`is-${l.kind}`"><span v-if="l.kind === 'in'">&gt; </span>{{ l.text }}</div>
            <div v-if="!consoleLog.length" class="text-secondary">=p.main(mw.getCurrentFrame())</div>
          </div>
          <div class="wi-st-call mt-2">
            <input v-model="consoleIn" class="form-control wi-mono" :aria-label="t('Lua line')" placeholder="=p" @keydown.enter="ask" />
            <button type="button" class="btn" :disabled="!consoleIn.trim()" @click="ask"><i class="ti ti-corner-down-left"></i><span class="visually-hidden">{{ t('Run') }}</span></button>
          </div>
          <button type="button" class="btn btn-sm btn-ghost-secondary mt-2" @click="consoleLog = []; session = null">{{ t('Clear') }}</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</h3></div>
        <div class="card-body">
          <ZField :label="t('Code page')"><input v-model="saveTo.code" class="form-control" @input="diffs = null" /></ZField>
          <ZField :label="t('Documentation page')"><input v-model="saveTo.doc" class="form-control" @input="diffs = null" /></ZField>
          <button v-if="sandboxTitle" type="button" class="btn btn-sm mb-2" @click="useSandbox"><i class="ti ti-box me-1"></i>{{ t('Use my sandbox') }}</button>
          <ZField :label="t('Edit summary note')"><input v-model="note" class="form-control" maxlength="200" /></ZField>
          <LoginCard v-if="!boot.user" :what="t('Log in to save.')" />
          <div class="wi-actions">
            <button v-if="diffs === null" type="button" class="btn btn-primary" @click="review"><i class="ti ti-git-compare me-1"></i>{{ t('Review changes') }}</button>
            <button v-else type="button" class="btn btn-primary" :disabled="!boot.user || saving || !diffs.some((d) => !d.same)" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ saving ? t('Saving…') : t('Save {n} pages', { n: diffs.filter((d) => !d.same).length }) }}</button>
          </div>
          <template v-if="diffs">
            <p v-if="!diffs.length || diffs.every((d) => d.same)" class="text-secondary mt-2">{{ t('Nothing to save.') }}</p>
            <div v-for="d in diffs.filter((x) => !x.same)" :key="d.title" class="mt-3">
              <strong>{{ d.title }}</strong> <span v-if="!d.exists" class="badge bg-green-lt ms-1">{{ t('New page') }}</span>
              <DiffTable v-if="d.diff" :html="d.diff" inline />
            </div>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-st-load { display: flex; gap: .75rem; align-items: flex-end; flex-wrap: wrap; }
.wi-st-load > :first-child { flex: 1 1 16rem; margin-bottom: 0; }
.wi-st-load .btn { min-height: 40px; margin-bottom: .25rem; }
.wi-st-badges { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin-top: .75rem; }
.wi-st-wt { min-height: 24rem; max-height: 70vh; display: flex; }
.wi-st-wt > * { flex: 1; }
.wi-st-call { display: flex; gap: .5rem; align-items: flex-start; margin-bottom: .5rem; }
.wi-st-call > :first-child { flex: 1; }
.wi-st-preview { margin-top: 1rem; padding-top: .75rem; border-top: 1px solid var(--z-border-color, #e5e7eb); }
.wi-st-html { margin-top: .5rem; padding: .75rem; border-radius: 8px; background: var(--z-bg-surface-secondary, #f8f9fa); overflow: auto; max-height: 50vh; }
.wi-st-log { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 18rem; overflow: auto; padding: .5rem; border-radius: 8px; background: var(--z-bg-surface-secondary, #f6f8fa); }
.wi-st-log .is-in { color: var(--z-fg-muted, #6d6d6d); }
.wi-st-log .is-err { color: var(--z-danger, #b3261e); }
</style>
