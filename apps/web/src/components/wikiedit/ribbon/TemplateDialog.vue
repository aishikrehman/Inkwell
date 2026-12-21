<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import ZModal from '@/components/z/ZModal.vue';
import { cleanName, detectFormat, parseTemplate, templateAt, writeTemplate, type TemplateArg } from './templates';
import type { Ctx, Cursor, Span, TextEdit } from './types';

interface Def {
  name: string; label: string; description: string; type: string; required: boolean; suggested: boolean; deprecated: boolean | string;
  default: string; example: string; autovalue: string; aliases: string[]; suggestedvalues: string[];
}
interface Info { title: string; description: string; params: Def[]; paramOrder: string[]; format: string | null; missing: boolean; source: 'templatedata' | 'wikitext' | 'none' }
interface Hit { title: string; name: string; description: string }
interface Ns { template: string; file: string; user: string; category: string }
interface Row { id: number; name: string; value: string; positional: boolean; orig: boolean; keep: boolean }
type Group = 'req' | 'sug' | 'opt' | 'dep' | 'other';

const props = defineProps<{ open: boolean; ctx: Ctx; cursor: Cursor; mode: 'insert' | 'edit' }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; edit: [e: TextEdit] }>();

const uid = `we-t-${Math.random().toString(36).slice(2, 8)}`;
let nextId = 1;
const step = ref<'search' | 'form'>('search');
const query = ref('');
const hits = ref<Hit[]>([]);
const searching = ref(false);
const name = ref('');
const info = ref<Info | null>(null);
const rows = ref<Row[]>([]);
const span = ref<Span | null>(null);
const format = ref<string>('inline');
const busy = ref(false);
const error = ref('');
const showMore = ref(false);
const showDeprecated = ref(false);
const newName = ref('');
const ns = ref<Ns | null>(null);
const sugg = ref<Record<number, string[]>>({});

const nsCache = new Map<string, Promise<Ns>>();
function loadNs(wiki: string): Promise<Ns> {
  let p = nsCache.get(wiki);
  if (!p) {
    p = get<Ns>(`/api/wikiedit/templates/ns?wiki=${encodeURIComponent(wiki)}`);
    nsCache.set(wiki, p);
    p.catch(() => nsCache.delete(wiki));
  }
  return p;
}

const title = computed(() => (props.mode === 'edit' ? t('Edit template') : t('Insert template')));
const primary = computed(() => (step.value === 'search' ? t('Select') : props.mode === 'edit' ? t('Apply') : t('Insert')));

function defOf(row: Row): Def | undefined {
  return info.value?.params.find((p) => p.name === row.name || p.aliases.includes(row.name));
}
function groupOf(row: Row): Group {
  const d = defOf(row);
  if (!d) return 'other';
  if (d.deprecated) return 'dep';
  if (d.required) return 'req';
  if (d.suggested) return 'sug';
  return 'opt';
}
function included(row: Row): boolean {
  const d = defOf(row);
  return row.orig || row.keep || row.value !== '' || !!d?.required || (props.mode === 'insert' && !!d?.suggested);
}
function orderOf(row: Row): number {
  const d = defOf(row);
  const i = d ? info.value!.paramOrder.indexOf(d.name) : -1;
  return i < 0 ? 10_000 + rows.value.indexOf(row) : i;
}
const grouped = computed(() => {
  const out: Record<Group, Row[]> = { req: [], sug: [], opt: [], dep: [], other: [] };
  for (const r of [...rows.value].sort((a, b) => orderOf(a) - orderOf(b))) out[groupOf(r)].push(r);
  return out;
});
const depVisible = computed(() => grouped.value.dep.filter((r) => showDeprecated.value || r.value !== '' || r.orig));
const hiddenDep = computed(() => grouped.value.dep.length - depVisible.value.length);

const args = computed<TemplateArg[]>(() => rows.value.filter(included).map((r) => ({ name: r.name.trim(), value: r.value, positional: r.positional })));
const code = computed(() => (name.value.trim() ? writeTemplate(name.value, args.value, format.value) : ''));
const formats = computed(() => {
  const own = info.value?.format;
  const list: { value: string; label: string }[] = [{ value: 'inline', label: t('Inline') }, { value: 'block', label: t('One per line') }];
  if (own && own !== 'inline' && own !== 'block') list.push({ value: own, label: t("Template's own format") });
  return list;
});

function reset() {
  step.value = 'search';
  query.value = '';
  hits.value = [];
  name.value = '';
  info.value = null;
  rows.value = [];
  span.value = null;
  error.value = '';
  showMore.value = false;
  showDeprecated.value = false;
  newName.value = '';
  sugg.value = {};
}

async function loadInfo(key: string): Promise<Info | null> {
  const r = await post<Record<string, Info>>('/api/wikiedit/templates/data', { wiki: props.ctx.wiki, titles: [key] });
  return r[key] || null;
}

const mkRow = (n: string, value: string, positional: boolean, orig: boolean, keep = false): Row => ({ id: nextId++, name: n, value, positional, orig, keep });

async function pick(h: { name: string }) {
  const n = h.name.trim();
  if (!n) return;
  name.value = n;
  step.value = 'form';
  busy.value = true;
  error.value = '';
  try {
    info.value = await loadInfo(n);
    const i = info.value;
    rows.value = (i?.paramOrder || []).map((p) => {
      const d = i!.params.find((x) => x.name === p)!;
      return mkRow(p, d.autovalue || '', /^\d+$/.test(p), false);
    });
    format.value = i?.format || 'inline';
    showMore.value = !grouped.value.req.length && !grouped.value.sug.length;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

async function startEdit() {
  const s = templateAt(props.ctx.text, props.cursor.from);
  if (!s) { error.value = t('Put the cursor inside a template first.'); return; }
  span.value = s;
  const src = props.ctx.text.slice(s.from, s.to);
  const parsed = parseTemplate(src);
  name.value = parsed.name;
  rows.value = parsed.params.map((p) => mkRow(p.name, p.value, p.positional, true));
  format.value = detectFormat(src);
  step.value = 'form';
  busy.value = true;
  try {
    info.value = await loadInfo(cleanName(parsed.name));
    for (const p of info.value?.paramOrder || []) {
      const d = info.value!.params.find((x) => x.name === p)!;
      if (!rows.value.some((r) => defOf(r) === d)) rows.value.push(mkRow(p, '', /^\d+$/.test(p), false));
    }
    showMore.value = !grouped.value.req.length && !grouped.value.sug.length || grouped.value.opt.some((r) => r.value !== '');
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

watch(() => props.open, (o) => {
  if (!o) return;
  reset();
  void loadNs(props.ctx.wiki).then((n) => { ns.value = n; }).catch(() => {});
  if (props.mode === 'edit') void startEdit();
}, { immediate: true });

let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchSeq = 0;
watch(query, (q) => {
  clearTimeout(searchTimer);
  if (!q.trim()) { hits.value = []; return; }
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    searching.value = true;
    try {
      const r = await get<Hit[]>(`/api/wikiedit/templates/search?wiki=${encodeURIComponent(props.ctx.wiki)}&q=${encodeURIComponent(q)}`);
      if (seq === searchSeq) hits.value = r;
    } catch (e) {
      if (seq === searchSeq) error.value = errText(e);
    } finally {
      if (seq === searchSeq) searching.value = false;
    }
  }, 250);
});

function kind(row: Row): string {
  const d = defOf(row);
  const type = d?.type || 'unknown';
  if (type === 'boolean') return 'boolean';
  if (row.value.includes('\n') || type === 'content' || type === 'string' || type === 'unbalanced-wikitext') return 'text';
  return type;
}
const onValue = (row: Row) => defOf(row)?.suggestedvalues[0] || defOf(row)?.autovalue || 'yes';
const isOn = (row: Row) => row.value.trim() !== '' && !/^(0|no|false|n)$/i.test(row.value.trim());
function toggle(row: Row, on: boolean) { row.value = on ? (isOn(row) ? row.value : onValue(row)) : ''; }
const dateType = (row: Row) => (!row.value || /^\d{4}-\d\d-\d\d$/.test(row.value) ? 'date' : 'text');

const PREFIX: Record<string, keyof Ns | ''> = { 'wiki-page-name': '', 'wiki-template-name': 'template', 'wiki-file-name': 'file', 'wiki-user-name': 'user' };
let suggTimer: ReturnType<typeof setTimeout> | undefined;
function suggest(row: Row) {
  const type = defOf(row)?.type || '';
  if (!(type in PREFIX)) return;
  clearTimeout(suggTimer);
  const v = row.value.trim();
  if (!v) return;
  suggTimer = setTimeout(async () => {
    const key = PREFIX[type];
    const prefix = key && ns.value ? `${ns.value[key]}:` : '';
    try {
      const r = await get<{ titles: string[] }>(`/api/wikiedit/suggest?wiki=${encodeURIComponent(props.ctx.wiki)}&q=${encodeURIComponent(prefix + v)}`);
      sugg.value = { ...sugg.value, [row.id]: r.titles.map((x) => (prefix && x.startsWith(prefix) ? x.slice(prefix.length) : x)) };
    } catch {}
  }, 200);
}
const options = (row: Row) => [...new Set([...(defOf(row)?.suggestedvalues || []), ...(sugg.value[row.id] || [])])];
const placeholder = (row: Row) => defOf(row)?.default || defOf(row)?.example || '';

function addParam() {
  const n = newName.value.trim();
  if (!n) return;
  const known = rows.value.find((r) => r.name === n && !r.orig && !r.keep && r.value === '');
  if (known) known.keep = true;
  else rows.value.push(mkRow(n, '', false, false, true));
  newName.value = '';
}
function removeRow(row: Row) {
  const d = defOf(row);
  rows.value = rows.value.filter((r) => r !== row);
  if (d && !rows.value.some((r) => defOf(r) === d)) rows.value.push(mkRow(d.name, '', /^\d+$/.test(d.name), false));
}

function apply() {
  if (step.value === 'search') {
    if (hits.value[0]) void pick(hits.value[0]);
    else if (query.value.trim()) void pick({ name: query.value });
    return;
  }
  if (busy.value || !code.value) return;
  if (props.mode === 'edit') {
    if (!span.value) return;
    emit('edit', { from: span.value.from, to: span.value.to, insert: code.value });
  } else {
    emit('edit', { from: props.cursor.from, to: props.cursor.to, insert: code.value });
  }
  emit('update:open', false);
}

const sections = computed(() => [
  { key: 'req' as const, label: t('Required'), rows: grouped.value.req },
  { key: 'sug' as const, label: t('Suggested'), rows: grouped.value.sug },
  { key: 'opt' as const, label: t('More parameters'), rows: grouped.value.opt },
]);
</script>

<template>
  <ZModal class="we-tpl" :open="open" :title="title" icon="braces" :primary="primary" @update:open="(v: boolean) => emit('update:open', v)" @primary="apply">
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

    <template v-if="step === 'search' && mode === 'insert'">
      <div class="we-t-search">
        <i class="ti ti-search"></i>
        <input v-model="query" class="form-control" :placeholder="t('Search templates')" :aria-label="t('Search templates')" autofocus />
        <span v-if="searching" class="spinner-border spinner-border-sm" aria-hidden="true"></span>
      </div>
      <div v-if="hits.length" class="we-t-hits" role="listbox">
        <button v-for="h in hits" :key="h.title" type="button" class="we-t-hit" role="option" @click="pick(h)">
          <span class="we-t-hname"><i class="ti ti-braces"></i>{{ h.name }}</span>
          <small v-if="h.description" class="we-t-hdesc">{{ h.description }}</small>
        </button>
      </div>
      <button v-else-if="query.trim() && !searching" type="button" class="btn btn-sm align-self-start" @click="pick({ name: query })"><i class="ti ti-arrow-right me-1"></i>{{ t('Use "{name}"', { name: query.trim() }) }}</button>
    </template>

    <template v-else-if="step === 'form'">
      <div class="we-t-head">
        <button v-if="mode === 'insert'" type="button" class="btn btn-sm btn-icon" :title="t('Back')" :aria-label="t('Back')" @click="step = 'search'"><i class="ti ti-arrow-left"></i></button>
        <div class="we-t-hd">
          <strong>{{ cleanName(name) }}</strong>
          <small v-if="info?.description">{{ info.description }}</small>
        </div>
        <span v-if="busy" class="spinner-border spinner-border-sm" aria-hidden="true"></span>
      </div>
      <p v-if="info?.missing" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('This template does not exist on this wiki.') }}</span></p>
      <p v-else-if="info?.source === 'wikitext'" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('No TemplateData: parameters read from the template code.') }}</span></p>
      <p v-else-if="info && info.source === 'none' && !rows.length" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('No parameters documented.') }}</span></p>

      <div class="we-t-form">
        <template v-for="s in sections" :key="s.key">
          <template v-if="s.rows.length">
            <button v-if="s.key === 'opt'" type="button" class="we-t-more" :aria-expanded="showMore" @click="showMore = !showMore">
              <i :class="showMore ? 'ti ti-chevron-down' : 'ti ti-chevron-right'"></i>{{ s.label }} <span class="badge">{{ s.rows.length }}</span>
            </button>
            <div v-else class="we-t-sec">{{ s.label }}</div>
            <template v-if="s.key !== 'opt' || showMore">
              <div v-for="row in s.rows" :key="row.id" class="we-t-row">
                <label class="we-t-lab" :for="`${uid}-${row.id}`">
                  <span>{{ defOf(row)?.label || row.name }}<b v-if="defOf(row)?.required" class="we-t-req" :title="t('Required')">*</b></span>
                  <code v-if="defOf(row)?.label && defOf(row)?.label !== row.name">{{ row.name }}</code>
                </label>
                <div class="we-t-in">
                  <label v-if="kind(row) === 'boolean'" class="form-check m-0"><input :id="`${uid}-${row.id}`" class="form-check-input" type="checkbox" :checked="isOn(row)" @change="toggle(row, ($event.target as HTMLInputElement).checked)" /><span class="form-check-label"><code>{{ row.value || '—' }}</code></span></label>
                  <textarea v-else-if="kind(row) === 'text'" :id="`${uid}-${row.id}`" v-model="row.value" class="form-control form-control-sm" rows="2" :placeholder="placeholder(row)"></textarea>
                  <input v-else-if="kind(row) === 'date'" :id="`${uid}-${row.id}`" v-model="row.value" class="form-control form-control-sm" :type="dateType(row)" />
                  <input v-else :id="`${uid}-${row.id}`" v-model="row.value" class="form-control form-control-sm" :inputmode="kind(row) === 'number' ? 'decimal' : kind(row) === 'url' ? 'url' : undefined" :list="options(row).length ? `${uid}-l${row.id}` : undefined" :placeholder="placeholder(row)" autocomplete="off" @input="suggest(row)" />
                  <datalist v-if="options(row).length" :id="`${uid}-l${row.id}`"><option v-for="o in options(row)" :key="o" :value="o"></option></datalist>
                  <small v-if="defOf(row)?.description" class="we-t-hint">{{ defOf(row)!.description }}</small>
                </div>
                <button v-if="row.orig || row.keep" type="button" class="btn btn-sm btn-icon" :title="t('Remove')" :aria-label="t('Remove')" @click="removeRow(row)"><i class="ti ti-x"></i></button>
              </div>
            </template>
          </template>
        </template>

        <template v-if="grouped.dep.length">
          <div v-if="depVisible.length" class="we-t-sec">{{ t('Deprecated') }}</div>
          <div v-for="row in depVisible" :key="row.id" class="we-t-row is-dep">
            <label class="we-t-lab" :for="`${uid}-${row.id}`"><span>{{ defOf(row)?.label || row.name }}</span><code>{{ row.name }}</code></label>
            <div class="we-t-in">
              <input :id="`${uid}-${row.id}`" v-model="row.value" class="form-control form-control-sm" />
              <small v-if="typeof defOf(row)?.deprecated === 'string'" class="we-t-hint">{{ defOf(row)!.deprecated }}</small>
            </div>
            <button v-if="row.orig || row.keep" type="button" class="btn btn-sm btn-icon" :title="t('Remove')" :aria-label="t('Remove')" @click="removeRow(row)"><i class="ti ti-x"></i></button>
          </div>
          <button v-if="hiddenDep" type="button" class="we-t-more" @click="showDeprecated = true"><i class="ti ti-eye"></i>{{ t('Show deprecated ({n})', { n: hiddenDep }) }}</button>
        </template>

        <template v-if="grouped.other.length">
          <div class="we-t-sec">{{ t('Other parameters') }}</div>
          <div v-for="row in grouped.other" :key="row.id" class="we-t-row">
            <input v-if="row.keep && !row.orig" v-model="row.name" class="form-control form-control-sm we-t-lab" :aria-label="t('Parameter name')" />
            <label v-else class="we-t-lab" :for="`${uid}-${row.id}`"><code>{{ row.positional ? `#${row.name}` : row.name }}</code></label>
            <div class="we-t-in">
              <textarea v-if="row.value.includes('\n')" :id="`${uid}-${row.id}`" v-model="row.value" class="form-control form-control-sm" rows="2"></textarea>
              <input v-else :id="`${uid}-${row.id}`" v-model="row.value" class="form-control form-control-sm" />
            </div>
            <button type="button" class="btn btn-sm btn-icon" :title="t('Remove')" :aria-label="t('Remove')" @click="removeRow(row)"><i class="ti ti-x"></i></button>
          </div>
        </template>

        <div class="we-t-add">
          <input v-model="newName" class="form-control form-control-sm" :placeholder="t('Add an unknown parameter')" :aria-label="t('Parameter name')" @keydown.enter.prevent="addParam" />
          <button type="button" class="btn btn-sm" :disabled="!newName.trim()" @click="addParam"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
        </div>
      </div>

      <div class="we-t-foot">
        <select v-model="format" class="form-select form-select-sm" :aria-label="t('Format')">
          <option v-for="f in formats" :key="f.value" :value="f.value">{{ f.label }}</option>
        </select>
      </div>
      <pre class="we-t-code" :aria-label="t('Preview')">{{ code }}</pre>
    </template>
  </ZModal>
</template>

<style scoped>
.we-tpl { width: min(46rem, calc(100vw - 1rem)); max-height: calc(100vh - 2rem); }
.we-tpl :deep(.z-dlg-text) { white-space: normal; flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: .6rem; }
.we-tpl :deep(.z-dlg-text > strong) { margin-bottom: 0 !important; }
@media (max-width: 575.98px) { .we-tpl :deep(.z-dlg-ico) { display: none; } }
.we-t-search { position: relative; display: flex; align-items: center; gap: .5rem; }
.we-t-search > .ti { position: absolute; left: .75rem; color: var(--z-fg-muted); pointer-events: none; }
.we-t-search .form-control { padding-left: 2.25rem; border-radius: 999px; }
.we-t-hits { display: flex; flex-direction: column; gap: .25rem; max-height: 22rem; overflow: auto; }
.we-t-hit { display: flex; flex-direction: column; align-items: flex-start; gap: .1rem; padding: .5rem .65rem; border: 1px solid var(--z-border); border-radius: 10px; background: var(--z-surface); text-align: start; }
.we-t-hit:hover, .we-t-hit:focus-visible { border-color: var(--z-brand); }
.we-t-hname { display: inline-flex; align-items: center; gap: .4rem; font-weight: 500; }
.we-t-hname .ti { color: var(--z-brand); }
.we-t-hdesc { color: var(--z-fg-muted); line-height: 1.35; }
.we-t-head { display: flex; align-items: center; gap: .5rem; }
.we-t-hd { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.we-t-hd small { color: var(--z-fg-muted); line-height: 1.35; }
.we-t-form { display: flex; flex-direction: column; gap: .45rem; max-height: 50vh; overflow: auto; padding: 2px; }
.we-t-sec { font-size: .75rem; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--z-fg-muted); margin-top: .35rem; }
.we-t-row { display: grid; grid-template-columns: minmax(7rem, 11rem) 1fr auto; gap: .5rem; align-items: start; }
.we-t-row.is-dep { opacity: .75; }
.we-t-lab { display: flex; flex-direction: column; gap: .05rem; padding-top: .3rem; font-size: .875rem; min-width: 0; overflow-wrap: anywhere; }
input.we-t-lab { padding-top: .25rem; }
.we-t-lab code { font-size: .75rem; color: var(--z-fg-muted); }
.we-t-req { color: var(--z-red); margin-inline-start: .15rem; }
.we-t-in { display: flex; flex-direction: column; gap: .15rem; min-width: 0; }
.we-t-hint { color: var(--z-fg-muted); line-height: 1.35; }
.we-t-more { display: inline-flex; align-items: center; gap: .35rem; align-self: flex-start; border: 0; background: none; padding: .25rem 0; color: var(--z-brand); font-size: .875rem; }
.we-t-add { display: flex; gap: .35rem; margin-top: .25rem; }
.we-t-foot { display: flex; justify-content: flex-end; }
.we-t-foot .form-select { width: auto; }
.we-t-code { margin: 0; max-height: 10rem; overflow: auto; padding: .6rem .75rem; border-radius: 10px; background: var(--z-surface-2); font-size: .8125rem; white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 575.98px) { .we-t-row { grid-template-columns: 1fr auto; } .we-t-row .we-t-lab { grid-column: 1 / -1; } }
</style>
