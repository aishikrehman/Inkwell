<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines, removeLine } from '@/lib/store';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import ZField from '@/components/z/ZField.vue';
import LoginCard from '@/components/LoginCard.vue';
import CatLookup from './CatLookup.vue';
import SettingsPanel from './SettingsPanel.vue';
import {
  applyTidy, belowList, siteBelow, catLink, catPrefix, catStatus, logIt, opsDetail, parseCommands, saveCat, useBelow, useNamespaces, useSettings, useShortcuts,
  type Applied, type BaseSettings, type CatOp, type CatRedirect, type PageCats, type Tidy,
} from './shared';

interface EditSettings extends BaseSettings { showHidden: boolean; nextAfterSave: boolean; showKeys: boolean; keepInPlace: boolean; minor: boolean }
interface Row { name: string; sortkey: string | null; newName: string; newKey: string; removed: boolean; editing: 'name' | 'key' | null }
interface Pending { name: string; sortkey: string; exists: boolean | null; redirect: CatRedirect | null }
type DsMode = 'keep' | 'set' | 'remove';

const settings = useSettings<EditSettings>('edit', { showHidden: true, nextAfterSave: true, showKeys: false, keepInPlace: false, minor: true, delay: 0, confirmOver: 0, note: '' });
const s = settings.s;
const namespaces = useNamespaces(targetWiki);
const prefix = computed(() => catPrefix(namespaces.value));
const belowText = useBelow(targetWiki);

const titleInput = ref('');
const queueText = ref('');
const page = ref<PageCats | null>(null);
const rows = ref<Row[]>([]);
const adds = ref<Pending[]>([]);
const addInput = ref('');
const addKey = ref('');
const diff = ref<string | null>(null);
const preview = ref<Applied | null>(null);
const loading = ref(false);
const saving = ref(false);
const diffing = ref(false);
const error = ref('');
const commands = ref('');
const badCommands = ref<string[]>([]);
const sortCats = ref(false);
const removeRed = ref(false);
const dsMode = ref<DsMode>('keep');
const dsKey = ref('');
const summaryText = ref('');
const summaryTouched = ref(false);
const queue = computed(() => lines(queueText.value));

const norm = (v: string) => {
  let x = v.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\[\[|\]\]$/g, '').replace(/^:/, '');
  const i = x.indexOf(':');
  if (i > 0) {
    const head = x.slice(0, i).trim().toLowerCase();
    if (head === prefix.value.toLowerCase() || head === 'category') x = x.slice(i + 1).trim();
  }
  return x ? x[0].toUpperCase() + x.slice(1) : x;
};

const ops = computed<CatOp[]>(() => {
  const out: CatOp[] = [];
  for (const r of rows.value) {
    if (r.removed) { out.push({ op: 'remove', name: r.name }); continue; }
    const to = norm(r.newName) || r.name;
    if (to !== r.name) out.push({ op: 'rename', from: r.name, to });
    const key = r.newKey === '' ? null : r.newKey;
    if (key !== r.sortkey) out.push({ op: 'sortkey', name: to, sortkey: key });
  }
  for (const a of adds.value) out.push({ op: 'add', name: a.name, sortkey: a.sortkey || null });
  return out;
});

const dsValue = computed<string | null | undefined>(() => {
  if (!page.value || dsMode.value === 'keep') return undefined;
  if (dsMode.value === 'remove') return page.value.defaultsort.key === null ? undefined : null;
  const k = dsKey.value.trim();
  return k && k !== page.value.defaultsort.key ? k : undefined;
});

const redToRemove = computed(() => (page.value && removeRed.value ? page.value.missing.filter((n) => !rows.value.some((r) => r.name === n && r.removed)) : []));

const tidy = computed<Tidy | null>(() => {
  const o: Tidy = {};
  if (sortCats.value) { o.sort = true; o.keepInPlace = s.keepInPlace; o.below = belowList(belowText.value, targetWiki.value?.dbname); }
  if (redToRemove.value.length) o.removeRed = true;
  if (dsValue.value !== undefined) o.defaultsort = dsValue.value;
  return Object.keys(o).length ? o : null;
});

const staged = computed(() => ops.value.length + (sortCats.value ? 1 : 0) + redToRemove.value.length + (dsValue.value !== undefined ? 1 : 0));

const detail = computed(() => {
  const p = prefix.value;
  const parts = opsDetail(p, ops.value);
  for (const r of redToRemove.value) parts.push(`−${catLink(p, r)}`);
  if (dsValue.value !== undefined && page.value) parts.push(dsValue.value === null ? `−{{${page.value.defaultsort.word}}}` : `{{${page.value.defaultsort.word}:${dsValue.value}}}`);
  if (sortCats.value) parts.push('⇅');
  return parts.join(', ');
});

let sumSeq = 0;
watch([detail, () => s.note, targetWiki], async () => {
  if (summaryTouched.value || !targetWiki.value) return;
  const mine = ++sumSeq;
  if (!detail.value) { summaryText.value = ''; return; }
  try {
    const r = await post<{ summary: string }>('/api/cat/summary', { wiki: targetWiki.value.dbname, kind: 'catedit', detail: detail.value, note: s.note });
    if (mine === sumSeq && !summaryTouched.value) summaryText.value = r.summary;
  } catch {}
});
watch([ops, tidy], () => { diff.value = null; preview.value = null; }, { deep: true });

function resetSummary() {
  summaryTouched.value = false;
  summaryText.value = '';
  sumSeq++;
  const d = detail.value;
  if (d && targetWiki.value) void post<{ summary: string }>('/api/cat/summary', { wiki: targetWiki.value.dbname, kind: 'catedit', detail: d, note: s.note }).then((r) => { if (!summaryTouched.value) summaryText.value = r.summary; }).catch(() => {});
}

function resetTidy() {
  sortCats.value = false;
  removeRed.value = false;
  dsMode.value = 'keep';
  dsKey.value = page.value?.defaultsort.key ?? '';
  commands.value = '';
  badCommands.value = [];
  summaryTouched.value = false;
}

async function load(title?: string) {
  const want = (title ?? titleInput.value).trim();
  if (!want || !targetWiki.value) return;
  titleInput.value = want;
  loading.value = true;
  error.value = '';
  diff.value = null;
  try {
    const p = await get<PageCats>(`/api/cat/page?wiki=${encodeURIComponent(targetWiki.value.dbname)}&title=${encodeURIComponent(want)}`);
    page.value = p;
    titleInput.value = p.title;
    rows.value = p.inText.map((c) => ({ name: c.name, sortkey: c.sortkey, newName: c.name, newKey: c.sortkey ?? '', removed: false, editing: null }));
    adds.value = [];
    resetTidy();
  } catch (e) {
    page.value = null;
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

async function checkAdds(list: Pending[]) {
  const wiki = targetWiki.value;
  if (!wiki || !list.length) return;
  try {
    const st = await catStatus(wiki, list.map((a) => a.name));
    for (const a of list) {
      const x = st.get(a.name);
      if (x) { a.exists = x.exists; a.redirect = x.redirect; }
    }
  } catch {}
}

function stageAdd(name: string, sortkey: string): Pending | null {
  if (!name) return null;
  const row = rows.value.find((r) => r.name === name);
  if (row) {
    row.removed = false;
    if (sortkey) row.newKey = sortkey;
    return null;
  }
  if (adds.value.some((a) => a.name === name)) return null;
  const p: Pending = { name, sortkey, exists: null, redirect: null };
  adds.value.push(p);
  return adds.value[adds.value.length - 1];
}

function addPending() {
  const p = stageAdd(norm(addInput.value), addKey.value.trim());
  addInput.value = '';
  addKey.value = '';
  if (p) void checkAdds([p]);
}

function useTarget(a: Pending) {
  if (!a.redirect) return;
  const to = a.redirect.to;
  adds.value = adds.value.filter((x) => x !== a);
  const p = stageAdd(to, a.sortkey);
  if (p) void checkAdds([p]);
}

function applyCommands() {
  const { ops: list, bad } = parseCommands(commands.value);
  const fresh: Pending[] = [];
  for (const o of list) {
    if (o.op === 'add') {
      const p = stageAdd(norm(o.name), o.sortkey || '');
      if (p) fresh.push(p);
    } else if (o.op === 'remove') {
      const n = norm(o.name);
      const row = rows.value.find((r) => r.name === n);
      if (row) row.removed = true;
      else if (adds.value.some((a) => a.name === n)) adds.value = adds.value.filter((a) => a.name !== n);
      else bad.push(`-${o.name}`);
    } else if (o.op === 'rename') {
      const row = rows.value.find((r) => r.name === norm(o.from));
      if (row) { row.removed = false; row.newName = norm(o.to); } else bad.push(`${o.from} → ${o.to}`);
    } else {
      const n = norm(o.name);
      const row = rows.value.find((r) => r.name === n);
      if (row) row.newKey = o.sortkey ?? '';
      else { const p = stageAdd(n, o.sortkey ?? ''); if (p) fresh.push(p); }
    }
  }
  badCommands.value = bad;
  if (!bad.length) commands.value = '';
  void checkAdds(fresh);
}

function backspaceEmpty() {
  if (adds.value.length) {
    adds.value.pop();
    return;
  }
  const last = [...rows.value].reverse().find((r) => !r.removed);
  if (last) last.removed = true;
}

function undoAll() {
  for (const r of rows.value) Object.assign(r, { newName: r.name, newKey: r.sortkey ?? '', removed: false, editing: null });
  adds.value = [];
  diff.value = null;
  resetTidy();
}

async function showChanges() {
  if (!page.value || !targetWiki.value || diffing.value) return;
  if (!staged.value) {
    diff.value = '';
    return;
  }
  diffing.value = true;
  error.value = '';
  try {
    const ap = await applyTidy(targetWiki.value, page.value.title, ops.value, tidy.value);
    preview.value = ap;
    diff.value = ap.text === ap.oldText ? '' : (await post<{ html: string }>('/api/diff', { wiki: targetWiki.value.dbname, title: ap.title, text: ap.text })).html;
  } catch (e) {
    error.value = errText(e);
  } finally {
    diffing.value = false;
  }
}

function nextPage() {
  if (page.value) queueText.value = removeLine(removeLine(queueText.value, page.value.title), titleInput.value);
  const next = queue.value[0];
  if (next) {
    void load(next);
  } else {
    page.value = null;
    rows.value = [];
    adds.value = [];
    diff.value = null;
  }
}

async function save() {
  const wiki = targetWiki.value;
  if (!page.value || !wiki || saving.value || !staged.value) return;
  saving.value = true;
  error.value = '';
  try {
    const ap = await applyTidy(wiki, page.value.title, ops.value, tidy.value);
    const added = ap.applied.flatMap((o) => (o.op === 'add' ? [o.name] : o.op === 'rename' ? [o.to] : []));
    const removed = [...ap.applied.flatMap((o) => (o.op === 'remove' ? [o.name] : o.op === 'rename' ? [o.from] : [])), ...(ap.red || [])];
    if (ap.text === ap.oldText) {
      logIt({ type: 'info', tab: 'edit', wiki, title: ap.title, message: t('No change needed') });
    } else {
      const r = await saveCat(wiki, ap.title, ap.text, ap.revid, { summary: summaryText.value.trim() || undefined, minor: s.minor, kind: 'catedit', detail: detail.value, note: s.note });
      logIt({ type: r.nochange ? 'info' : 'success', tab: 'edit', wiki, title: r.title || ap.title, message: r.nochange ? t('No change needed') : detail.value, revid: r.revid, add: added, remove: removed });
    }
    if (s.nextAfterSave && queue.value.length) nextPage();
    else await load(ap.title);
  } catch (e) {
    error.value = errText(e);
    logIt({ type: 'error', tab: 'edit', wiki, title: page.value.title, message: error.value });
  } finally {
    saving.value = false;
  }
}

useShortcuts({ s: () => void save(), k: () => nextPage(), p: () => void showChanges() }, () => !!page.value);
</script>

<template>
  <div class="wi-cat-edit">
    <p class="wi-lead">{{ t('Add, remove and change the categories of one page at a time, then save them in one edit.') }}</p>

    <ZField :label="t('Page')">
      <div class="wi-missing-row">
        <input v-model="titleInput" class="form-control" :placeholder="t('Page title')" spellcheck="false" @keydown.enter="load()" />
        <button type="button" class="btn btn-primary" :disabled="!titleInput.trim() || !targetWiki || loading" @click="load()"><i class="ti ti-refresh me-1"></i>{{ loading ? t('Loading…') : t('Load') }}</button>
      </div>
    </ZField>
    <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>

    <details class="wi-cat-queue">
      <summary>{{ t('Next pages') }} ({{ queue.length }})</summary>
      <ZField :help="t('One page title per line; Skip or Save moves to the next one.')">
        <textarea v-model="queueText" class="form-control" rows="4" spellcheck="false"></textarea>
      </ZField>
      <button type="button" class="btn" :disabled="!queue.length" @click="load(queue[0])"><i class="ti ti-arrow-right me-1"></i>{{ t('Load the first page') }}</button>
    </details>

    <section v-if="page" class="wi-review">
      <h2><a :href="pageUrl(targetWiki!, page.title)" target="_blank" rel="noopener">{{ page.title }}</a></h2>

      <p v-if="!rows.length && !adds.length" class="wi-hint">{{ t('This page has no categories in its text.') }}</p>
      <label v-if="rows.length" class="form-check form-switch wi-cat-keys-toggle"><input v-model="s.showKeys" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Show sort keys') }}</span></label>
      <ul class="wi-cat-rows">
        <li v-for="r in rows" :key="r.name" :class="{ 'is-removed': r.removed }">
          <template v-if="r.editing === 'name'">
            <CatLookup v-model="r.newName" class="wi-cat-grow" :wiki="target" @enter="r.editing = null" />
            <button type="button" class="btn btn-sm" @click="r.editing = null"><i class="ti ti-check me-1"></i>{{ t('OK') }}</button>
          </template>
          <template v-else-if="r.editing === 'key' && !s.showKeys">
            <span>{{ norm(r.newName) || r.name }}</span>
            <input v-model="r.newKey" class="form-control form-control-sm wi-cat-key" :placeholder="t('Sort key')" :aria-label="t('Sort key')" @keydown.enter="r.editing = null" />
            <button type="button" class="btn btn-sm" @click="r.editing = null"><i class="ti ti-check me-1"></i>{{ t('OK') }}</button>
          </template>
          <template v-else>
            <i class="ti ti-folder wi-cat-ico" aria-hidden="true"></i>
            <a :href="pageUrl(targetWiki!, `${prefix}:${r.name}`)" target="_blank" rel="noopener" :class="{ 'wi-cat-red': page.missing.includes(r.name) }">{{ r.name }}</a>
            <span v-if="page.missing.includes(r.name)" class="badge bg-red-lt">{{ t('does not exist') }}</span>
            <span v-if="norm(r.newName) && norm(r.newName) !== r.name"> → <strong>{{ norm(r.newName) }}</strong></span>
            <span v-if="page.redirects[r.name] && norm(r.newName) === r.name && !r.removed" class="wi-cat-redir">
              <span class="badge bg-yellow-lt">{{ page.redirects[r.name].kind === 'soft' ? t('category redirect') : t('redirect') }} → {{ page.redirects[r.name].to }}</span>
              <button type="button" class="btn btn-sm btn-ghost-primary" @click="r.newName = page.redirects[r.name].to">{{ t('Use the target') }}</button>
            </span>
            <input v-if="s.showKeys" v-model="r.newKey" class="form-control form-control-sm wi-cat-key" :disabled="r.removed" :placeholder="t('Sort key')" :aria-label="t('Sort key for {name}', { name: r.name })" />
            <span v-else-if="r.newKey" class="wi-hint">| {{ r.newKey }}</span>
            <span class="wi-cat-row-actions">
              <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :disabled="r.removed" :aria-label="t('Change')" :title="t('Change')" @click="r.editing = 'name'"><i class="ti ti-pencil"></i></button>
              <button v-if="!s.showKeys" type="button" class="btn btn-sm btn-ghost-secondary" :disabled="r.removed" @click="r.editing = 'key'">{{ t('Sort key') }}</button>
              <button v-if="!r.removed" type="button" class="btn btn-sm btn-icon btn-ghost-danger" :aria-label="t('Remove')" :title="t('Remove')" @click="r.removed = true"><i class="ti ti-trash"></i></button>
              <button v-else type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Undo')" :title="t('Undo')" @click="r.removed = false"><i class="ti ti-arrow-back-up"></i></button>
            </span>
          </template>
        </li>
        <li v-for="(a, i) in adds" :key="'+' + a.name" class="is-added">
          <span :class="{ 'wi-cat-red': a.exists === false }">+ {{ a.name }}</span>
          <span v-if="a.sortkey" class="wi-hint">| {{ a.sortkey }}</span>
          <span v-if="a.exists === false" class="badge bg-red-lt">{{ t('does not exist') }}</span>
          <span v-if="a.redirect" class="wi-cat-redir">
            <span class="badge bg-yellow-lt">{{ a.redirect.kind === 'soft' ? t('category redirect') : t('redirect') }} → {{ a.redirect.to }}</span>
            <button type="button" class="btn btn-sm btn-ghost-primary" @click="useTarget(a)">{{ t('Use the target') }}</button>
          </span>
          <span class="wi-cat-row-actions">
            <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Remove')" @click="adds.splice(i, 1)"><i class="ti ti-x"></i></button>
          </span>
        </li>
      </ul>

      <ZField :label="t('Add a category')" :help="t('Enter adds it; Backspace in the empty box takes the last one away. PageDown and PageUp walk to subcategories and parent categories.')">
        <div class="wi-missing-row">
          <CatLookup v-model="addInput" class="wi-cat-grow" :wiki="target" @enter="addPending" @backspace-empty="backspaceEmpty" />
          <input v-model="addKey" class="form-control wi-cat-key" :placeholder="t('Sort key')" :aria-label="t('Sort key')" @keydown.enter="addPending" />
          <button type="button" class="btn" :disabled="!addInput.trim()" @click="addPending"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
        </div>
      </ZField>

      <details class="wi-cat-queue" :open="!!badCommands.length">
        <summary>{{ t('Commands') }}</summary>
        <ZField :help="t('One per line: +Category, -Category, Old → New (or Old -> New), Category|sort key.')">
          <textarea v-model="commands" class="form-control font-monospace" rows="3" spellcheck="false" :placeholder="'+A\n-B\nC -> D\nE|key'"></textarea>
        </ZField>
        <p v-if="badCommands.length" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Not understood or not on the page:') }} {{ badCommands.join(' · ') }}</span></p>
        <button type="button" class="btn" :disabled="!commands.trim()" @click="applyCommands"><i class="ti ti-terminal-2 me-1"></i>{{ t('Stage these changes') }}</button>
      </details>

      <h3 class="wi-cat-h">{{ t('Tidy up') }}</h3>
      <label class="form-check"><input v-model="sortCats" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Sort categories') }} <span class="wi-hint">{{ t('(alphabetical, the category with the page’s own name first)') }}</span></span></label>
      <div v-if="sortCats" class="wi-cat-sub">
        <label class="form-check"><input v-model="s.keepInPlace" class="form-check-input" type="radio" :value="false" name="wi-cat-sortmode" /><span class="form-check-label">{{ t('Gather them in one block (after DEFAULTSORT, above stub templates)') }}</span></label>
        <label class="form-check"><input v-model="s.keepInPlace" class="form-check-input" type="radio" :value="true" name="wi-cat-sortmode" /><span class="form-check-label">{{ t('Keep each category where it is in the text') }}</span></label>
      </div>
      <label class="form-check"><input v-model="removeRed" class="form-check-input" type="checkbox" :disabled="!page.missing.length && !page.keptRed.length" /><span class="form-check-label">{{ t('Remove red-linked categories') }} <span class="wi-hint">({{ page.missing.length }})</span></span></label>
      <div v-if="removeRed" class="wi-cat-sub">
        <p v-if="redToRemove.length" class="m-0">{{ t('Will be removed:') }} <span v-for="n in redToRemove" :key="n" class="badge bg-red-lt me-1">{{ n }}</span></p>
        <p v-else class="wi-hint m-0">{{ t('No red-linked category is written in this page’s text.') }}</p>
        <p v-if="page.keptRed.length" class="wi-hint m-0">{{ t('Left alone, they come from templates:') }} {{ page.keptRed.join(', ') }}</p>
      </div>

      <div class="wi-cat-ds">
        <span class="fw-medium">{{ page.defaultsort.word.replace(/:$/, '') }}:</span>
        <template v-if="dsMode === 'set'">
          <input v-model="dsKey" class="form-control form-control-sm wi-cat-dskey" :placeholder="t('Sort key')" :aria-label="t('Default sort key')" @keydown.esc="dsMode = 'keep'" />
          <button type="button" class="btn btn-sm btn-ghost-secondary" @click="dsMode = 'keep'; dsKey = page.defaultsort.key ?? ''">{{ t('Cancel') }}</button>
        </template>
        <template v-else>
          <span v-if="dsMode === 'remove'" class="text-decoration-line-through wi-hint">{{ page.defaultsort.key }}</span>
          <code v-else-if="page.defaultsort.key !== null">{{ page.defaultsort.key }}</code>
          <span v-else class="wi-hint">{{ t('not set (the page title is used)') }}</span>
          <button type="button" class="btn btn-sm btn-ghost-primary" @click="dsMode = 'set'; dsKey = page.defaultsort.key ?? ''">{{ page.defaultsort.key === null ? t('Add') : t('Change') }}</button>
          <button v-if="page.defaultsort.key !== null && dsMode !== 'remove'" type="button" class="btn btn-sm btn-ghost-danger" @click="dsMode = 'remove'">{{ t('Remove (use the page title)') }}</button>
          <button v-if="dsMode === 'remove'" type="button" class="btn btn-sm btn-ghost-secondary" @click="dsMode = 'keep'">{{ t('Undo') }}</button>
        </template>
      </div>

      <template v-if="page.other.length && s.showHidden">
        <h3 class="wi-cat-h">{{ t('From templates or hidden') }}</h3>
        <div class="wi-chips">
          <span v-for="c in page.other" :key="c.name" class="badge" :class="c.hidden ? 'bg-blue-lt' : 'bg-yellow-lt'">{{ c.name }}<template v-if="c.hidden"> · {{ t('hidden') }}</template></span>
        </div>
      </template>

      <template v-if="diff !== null">
        <h3 class="wi-cat-h">{{ t('Show changes') }}</h3>
        <p v-if="preview && preview.skipped.length" class="wi-hint">{{ t('Skipped (nothing to do):') }} {{ opsDetail(prefix, preview.skipped).join(', ') }}</p>
        <DiffTable v-if="diff" :html="diff" />
        <p v-else class="wi-hint">{{ t('No change needed') }}</p>
      </template>
      <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

      <div v-if="boot.user && staged" class="wi-cat-summary">
        <ZField :label="t('Edit summary')">
          <div class="wi-missing-row">
            <input v-model="summaryText" class="form-control" maxlength="500" @input="summaryTouched = true" />
            <button v-if="summaryTouched" type="button" class="btn btn-ghost-secondary" :title="t('Use the automatic summary')" @click="resetSummary"><i class="ti ti-refresh"></i></button>
          </div>
        </ZField>
        <label class="form-check"><input v-model="s.minor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Minor edit') }}</span></label>
      </div>

      <div class="wi-cat-sticky wi-actions">
        <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="saving || !staged" title="Alt+Shift+S" @click="save"><i class="ti ti-check me-1"></i>{{ saving ? t('Saving…') : t('Save') }} ({{ staged }})</button>
        <button type="button" class="btn" :disabled="diffing" title="Alt+Shift+P" @click="showChanges"><i class="ti ti-eye me-1"></i>{{ diffing ? t('Loading…') : t('Show changes') }}</button>
        <button type="button" class="btn btn-ghost-secondary" :disabled="!staged" @click="undoAll"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Undo all') }}</button>
        <button type="button" class="btn btn-ghost-secondary" title="Alt+Shift+K" @click="nextPage"><i class="ti ti-arrow-right me-1"></i>{{ queue.length ? t('Skip') : t('Close') }}</button>
      </div>
      <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
    </section>
    <p v-else-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

    <SettingsPanel :handle="settings" name="edit">
      <label class="form-check"><input v-model="s.showHidden" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Show categories that come from templates or are hidden') }}</span></label>
      <label class="form-check"><input v-model="s.nextAfterSave" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Load the next page after saving') }}</span></label>
      <ZField :label="t('Templates that stay below categories')" :help="t('For this wiki; comma or one per line. Templates whose name ends in -stub always stay below.')">
        <textarea v-model="belowText" class="form-control" rows="2" spellcheck="false"></textarea>
        <p v-if="siteBelow(targetWiki?.dbname).length" class="wi-hint mt-1 mb-0">{{ t('Also from MediaWiki:{site}.json: {names}', { names: siteBelow(targetWiki?.dbname).join(', ') }) }}</p>
      </ZField>
    </SettingsPanel>
  </div>
</template>

<style scoped>
.wi-cat-h { margin: 1rem 0 0.5rem; font-size: 1rem; font-weight: 650; }
.wi-cat-rows { list-style: none; margin: 0 0 1rem; padding: 0; border: 1px solid var(--z-border); border-radius: 8px; }
.wi-cat-rows:empty { display: none; }
.wi-cat-rows > li { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding: 0.35rem 0.6rem; border-bottom: 1px solid var(--z-border); }
.wi-cat-rows > li:last-child { border-bottom: 0; }
.wi-cat-rows > li.is-removed > a { text-decoration: line-through; color: var(--z-fg-muted); }
.wi-cat-rows > li.is-added { color: var(--z-green); }
.wi-cat-red { color: var(--z-red) !important; }
.wi-cat-ico { color: var(--z-fg-muted); }
.wi-cat-redir { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 0.25rem; }
.wi-cat-row-actions { margin-inline-start: auto; display: inline-flex; gap: 0.25rem; }
.wi-cat-grow { flex: 1 1 12rem; min-width: 0; }
.wi-cat-key { max-width: 10em; }
.wi-cat-keys-toggle { margin-bottom: 0.5rem; }
.wi-cat-queue { margin: 0.75rem 0; }
.wi-cat-queue > summary { cursor: pointer; color: var(--z-brand); margin-bottom: 0.5rem; }
.wi-cat-sub { margin: 0 0 0.5rem 1.75rem; }
.wi-cat-ds { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 0.5rem 0; padding: 0.5rem 0.6rem; border: 1px solid var(--z-border); border-radius: 8px; }
.wi-cat-dskey { flex: 1 1 10rem; min-width: 0; width: auto; }
.wi-cat-summary { margin-top: 1rem; }
.wi-cat-sticky { position: sticky; bottom: 0; z-index: 2; background-color: var(--z-surface); border-top: 1px solid var(--z-border); padding: 0.5rem 0; }
</style>
