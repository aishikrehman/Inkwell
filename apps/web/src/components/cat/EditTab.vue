<script setup lang="ts">
import { computed, ref } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines, removeLine } from '@/lib/store';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import ZField from '@/components/z/ZField.vue';
import LoginCard from '@/components/LoginCard.vue';
import CatLookup from './CatLookup.vue';
import SettingsPanel from './SettingsPanel.vue';
import { applyOps, catLink, catPrefix, logIt, saveText, useNamespaces, useSettings, useShortcuts, type BaseSettings, type CatOp, type PageCats } from './shared';

interface EditSettings extends BaseSettings { showHidden: boolean; nextAfterSave: boolean }
interface Row { name: string; sortkey: string | null; newName: string; newKey: string; removed: boolean; editing: 'name' | 'key' | null }
interface Pending { name: string; sortkey: string }

const settings = useSettings<EditSettings>('edit', { showHidden: true, nextAfterSave: true, delay: 0, confirmOver: 0, note: '' });
const s = settings.s;
const namespaces = useNamespaces(targetWiki);
const prefix = computed(() => catPrefix(namespaces.value));

const titleInput = ref('');
const queueText = ref('');
const page = ref<PageCats | null>(null);
const rows = ref<Row[]>([]);
const adds = ref<Pending[]>([]);
const addInput = ref('');
const addKey = ref('');
const diff = ref<string | null>(null);
const loading = ref(false);
const saving = ref(false);
const diffing = ref(false);
const error = ref('');
const queue = computed(() => lines(queueText.value));

const norm = (v: string) => {
  let x = v.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/^:/, '');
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

const detail = computed(() => ops.value.map((o) => {
  const p = prefix.value;
  if (o.op === 'add') return `+${catLink(p, o.name)}`;
  if (o.op === 'remove') return `−${catLink(p, o.name)}`;
  if (o.op === 'rename') return `${catLink(p, o.from)} → ${catLink(p, o.to)}`;
  return `${catLink(p, o.name)} (${o.sortkey === null ? '−' : o.sortkey})`;
}).join(', '));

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
  } catch (e) {
    page.value = null;
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function addPending() {
  const name = norm(addInput.value);
  if (!name) return;
  const row = rows.value.find((r) => r.name === name);
  if (row) row.removed = false;
  else if (!adds.value.some((a) => a.name === name)) adds.value.push({ name, sortkey: addKey.value.trim() });
  addInput.value = '';
  addKey.value = '';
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
}

async function showChanges() {
  if (!page.value || !targetWiki.value || diffing.value) return;
  if (!ops.value.length) {
    diff.value = '';
    return;
  }
  diffing.value = true;
  error.value = '';
  try {
    const ap = await applyOps(targetWiki.value, page.value.title, ops.value);
    diff.value = (await post<{ html: string }>('/api/diff', { wiki: targetWiki.value.dbname, title: ap.title, text: ap.text })).html;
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
  if (!page.value || !wiki || saving.value || !ops.value.length) return;
  saving.value = true;
  error.value = '';
  try {
    const ap = await applyOps(wiki, page.value.title, ops.value);
    const added = ap.applied.flatMap((o) => (o.op === 'add' ? [o.name] : []));
    const removed = ap.applied.flatMap((o) => (o.op === 'remove' ? [o.name] : []));
    if (ap.text === ap.oldText) {
      logIt({ type: 'info', tab: 'edit', wiki, title: ap.title, message: t('No change needed') });
    } else {
      const r = await saveText(wiki, ap.title, ap.text, ap.revid, { kind: 'catedit', detail: detail.value, note: s.note });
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
      <ul class="wi-cat-rows">
        <li v-for="r in rows" :key="r.name" :class="{ 'is-removed': r.removed }">
          <template v-if="r.editing === 'name'">
            <CatLookup v-model="r.newName" class="wi-cat-grow" :wiki="target" @enter="r.editing = null" />
            <button type="button" class="btn btn-sm" @click="r.editing = null"><i class="ti ti-check me-1"></i>{{ t('OK') }}</button>
          </template>
          <template v-else-if="r.editing === 'key'">
            <span>{{ norm(r.newName) || r.name }}</span>
            <input v-model="r.newKey" class="form-control form-control-sm wi-cat-key" :placeholder="t('Sort key')" :aria-label="t('Sort key')" @keydown.enter="r.editing = null" />
            <button type="button" class="btn btn-sm" @click="r.editing = null"><i class="ti ti-check me-1"></i>{{ t('OK') }}</button>
          </template>
          <template v-else>
            <i class="ti ti-folder wi-cat-ico" aria-hidden="true"></i>
            <a :href="pageUrl(targetWiki!, `${prefix}:${r.name}`)" target="_blank" rel="noopener">{{ r.name }}</a>
            <span v-if="norm(r.newName) && norm(r.newName) !== r.name"> → <strong>{{ norm(r.newName) }}</strong></span>
            <span v-if="r.newKey" class="wi-hint">| {{ r.newKey }}</span>
            <span class="wi-cat-row-actions">
              <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :disabled="r.removed" :aria-label="t('Change')" :title="t('Change')" @click="r.editing = 'name'"><i class="ti ti-pencil"></i></button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="r.removed" @click="r.editing = 'key'">{{ t('Sort key') }}</button>
              <button v-if="!r.removed" type="button" class="btn btn-sm btn-icon btn-ghost-danger" :aria-label="t('Remove')" :title="t('Remove')" @click="r.removed = true"><i class="ti ti-trash"></i></button>
              <button v-else type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Undo')" :title="t('Undo')" @click="r.removed = false"><i class="ti ti-arrow-back-up"></i></button>
            </span>
          </template>
        </li>
        <li v-for="(a, i) in adds" :key="'+' + a.name" class="is-added">
          <span>+ {{ a.name }}</span>
          <span v-if="a.sortkey" class="wi-hint">| {{ a.sortkey }}</span>
          <span class="wi-cat-row-actions">
            <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Remove')" @click="adds.splice(i, 1)"><i class="ti ti-x"></i></button>
          </span>
        </li>
      </ul>

      <ZField :label="t('Add a category')" :help="t('Enter adds it; Backspace in the empty box takes the last one away.')">
        <div class="wi-missing-row">
          <CatLookup v-model="addInput" class="wi-cat-grow" :wiki="target" @enter="addPending" @backspace-empty="backspaceEmpty" />
          <input v-model="addKey" class="form-control wi-cat-key" :placeholder="t('Sort key')" :aria-label="t('Sort key')" @keydown.enter="addPending" />
          <button type="button" class="btn" :disabled="!addInput.trim()" @click="addPending"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
        </div>
      </ZField>

      <template v-if="page.other.length && s.showHidden">
        <h3 class="wi-cat-h">{{ t('From templates or hidden') }}</h3>
        <div class="wi-chips">
          <span v-for="c in page.other" :key="c.name" class="badge" :class="c.hidden ? 'bg-blue-lt' : 'bg-yellow-lt'">{{ c.name }}<template v-if="c.hidden"> · {{ t('hidden') }}</template></span>
        </div>
      </template>

      <template v-if="diff !== null">
        <h3 class="wi-cat-h">{{ t('Show changes') }}</h3>
        <DiffTable v-if="diff" :html="diff" />
        <p v-else class="wi-hint">{{ t('No change needed') }}</p>
      </template>
      <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

      <div class="wi-cat-sticky wi-actions">
        <button v-if="boot.user" type="button" class="btn btn-primary" :disabled="saving || !ops.length" title="Alt+Shift+S" @click="save"><i class="ti ti-check me-1"></i>{{ saving ? t('Saving…') : t('Save') }} ({{ ops.length }})</button>
        <button type="button" class="btn" :disabled="diffing" title="Alt+Shift+P" @click="showChanges"><i class="ti ti-eye me-1"></i>{{ diffing ? t('Loading…') : t('Show changes') }}</button>
        <button type="button" class="btn btn-ghost-secondary" :disabled="!ops.length" @click="undoAll"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Undo all') }}</button>
        <button type="button" class="btn btn-ghost-secondary" title="Alt+Shift+K" @click="nextPage"><i class="ti ti-arrow-right me-1"></i>{{ queue.length ? t('Skip') : t('Close') }}</button>
      </div>
      <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
    </section>
    <p v-else-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

    <SettingsPanel :handle="settings" name="edit">
      <label class="form-check"><input v-model="s.showHidden" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Show categories that come from templates or are hidden') }}</span></label>
      <label class="form-check"><input v-model="s.nextAfterSave" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Load the next page after saving') }}</span></label>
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
.wi-cat-ico { color: var(--z-fg-muted); }
.wi-cat-row-actions { margin-inline-start: auto; display: inline-flex; gap: 0.25rem; }
.wi-cat-grow { flex: 1 1 12rem; min-width: 0; }
.wi-cat-key { max-width: 10em; }
.wi-cat-queue { margin: 0.75rem 0; }
.wi-cat-queue > summary { cursor: pointer; color: var(--z-brand); margin-bottom: 0.5rem; }
.wi-cat-sticky { position: sticky; bottom: 0; z-index: 2; background-color: var(--z-surface); border-top: 1px solid var(--z-border); padding: 0.5rem 0; }
</style>
