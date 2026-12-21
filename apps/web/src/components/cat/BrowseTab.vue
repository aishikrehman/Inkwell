<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, formatDate, lang, t } from '@/lib/i18n';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import LoginCard from '@/components/LoginCard.vue';
import BatchBar from './BatchBar.vue';
import CatLookup from './CatLookup.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import PlanReview from './PlanReview.vue';
import SettingsPanel from './SettingsPanel.vue';
import { buildPlan, catPrefix, logIt, plain, useBatch, useNamespaces, useSettings, type BaseSettings, type CatOp, type PlanItem } from './shared';

type MemberType = 'page' | 'subcat' | 'file';
interface Member { pageid: number; title: string; ns: number; type: MemberType; sortkey: string; description: string | null; lastEdit: string | null; lastUser: string | null; talk: string | null; talkExists: boolean; on?: boolean }
interface Browse { category: string; exists: boolean; counts: { pages: number; subcats: number; files: number } | null; members: Member[]; truncated: boolean }
interface Change { page: string | null; added: boolean | null; bundled: boolean; user: string; timestamp: string; revid: number; comment: string }
type SortBy = 'title' | 'sortkey' | 'edit';
type Act = 'move' | 'copy' | 'remove';
interface BrowseSettings extends BaseSettings { limit: number; sortBy: SortBy; desc: boolean; minor: boolean }

const settings = useSettings<BrowseSettings>('browse', { limit: 5000, sortBy: 'title', desc: false, minor: true, delay: 5, confirmOver: 20, note: '' });
const s = settings.s;
const namespaces = useNamespaces(targetWiki);
const prefix = computed(() => catPrefix(namespaces.value));
const batch = useBatch();
const confirm = ref<InstanceType<typeof ConfirmDialog> | null>(null);

const catInput = ref('');
const data = ref<Browse | null>(null);
const members = ref<Member[]>([]);
const loading = ref(false);
const error = ref('');
const text = ref('');
const nsFilter = ref<number | 'all'>('all');
const descFilter = ref<'all' | 'with' | 'without'>('all');
const shownCount = ref(200);
const lastClicked = ref<number | null>(null);
const copied = ref('');
const act = ref<Act>('move');
const toCat = ref('');
const plan = ref<PlanItem[]>([]);
const changes = ref<Change[] | null>(null);
const changesLoading = ref(false);
const changesError = ref('');
const watching = ref<{ done: number; total: number; unwatch: boolean } | null>(null);

const nsList = computed(() => [...new Set(members.value.map((m) => m.ns))].sort((a, b) => a - b).map((id) => ({ id, name: namespaces.value.find((n) => n.id === id)?.name || (id === 0 ? t('(Main)') : String(id)) })));

const collator = computed(() => { try { return new Intl.Collator(targetWiki.value?.lang || undefined, { numeric: true }); } catch { return new Intl.Collator(undefined, { numeric: true }); } });

const filtered = computed(() => {
  const q = text.value.trim().toLowerCase();
  const list = members.value.filter((m) => (nsFilter.value === 'all' || m.ns === nsFilter.value)
    && (!q || m.title.toLowerCase().includes(q) || (m.description || '').toLowerCase().includes(q))
    && (descFilter.value === 'all' || (descFilter.value === 'with' ? !!m.description : !m.description)));
  const c = collator.value;
  const cmp = s.sortBy === 'edit'
    ? (a: Member, b: Member) => (a.lastEdit || '').localeCompare(b.lastEdit || '')
    : s.sortBy === 'sortkey'
      ? (a: Member, b: Member) => c.compare(a.sortkey || plain(a.title), b.sortkey || plain(b.title)) || c.compare(a.title, b.title)
      : (a: Member, b: Member) => c.compare(a.title, b.title);
  const out = [...list].sort(cmp);
  return s.desc ? out.reverse() : out;
});
const visible = computed(() => filtered.value.slice(0, shownCount.value));
const selected = computed(() => members.value.filter((m) => m.on));
const scope = computed(() => (selected.value.length ? selected.value : filtered.value));
watch([text, nsFilter, descFilter, () => s.sortBy, () => s.desc], () => { shownCount.value = 200; lastClicked.value = null; });

async function load() {
  const wiki = targetWiki.value;
  const name = catInput.value.trim();
  if (!wiki || !name) return;
  loading.value = true;
  error.value = '';
  changes.value = null;
  plan.value = [];
  try {
    const r = await get<Browse>(`/api/cat/browse?wiki=${encodeURIComponent(wiki.dbname)}&category=${encodeURIComponent(name)}&limit=${s.limit}`);
    data.value = r;
    members.value = r.members.map((m) => ({ ...m, on: false }));
    nsFilter.value = 'all';
    shownCount.value = 200;
  } catch (e) {
    data.value = null;
    members.value = [];
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function click(m: Member, e: MouseEvent) {
  const idx = filtered.value.indexOf(m);
  if (e.shiftKey && lastClicked.value !== null) {
    const [a, b] = [Math.min(lastClicked.value, idx), Math.max(lastClicked.value, idx)];
    const on = !m.on;
    for (const x of filtered.value.slice(a, b + 1)) x.on = on;
    e.preventDefault();
  } else {
    m.on = !m.on;
  }
  lastClicked.value = idx;
}

function setAll(on: boolean | null) {
  for (const m of filtered.value) m.on = on === null ? !m.on : on;
}

const DAY = 24 * 3600 * 1000;
function age(iso: string | null): { label: string; cls: string } {
  if (!iso) return { label: '—', cls: '' };
  const days = (Date.now() - new Date(iso).getTime()) / DAY;
  const rtf = new Intl.RelativeTimeFormat(lang.value === 'bn' ? 'bn' : 'en', { numeric: 'auto', style: 'short' });
  const label = days < 1 ? rtf.format(-Math.round(days * 24), 'hour') : days < 60 ? rtf.format(-Math.round(days), 'day') : days < 730 ? rtf.format(-Math.round(days / 30.4), 'month') : rtf.format(-Math.round(days / 365), 'year');
  return { label, cls: days < 30 ? 'wi-age is-new' : days < 365 ? 'wi-age is-mid' : 'wi-age is-old' };
}

function wikiAction(title: string, action: string): string {
  const w = targetWiki.value!;
  return `${w.url}/w/index.php?title=${encodeURIComponent(title.replace(/ /g, '_'))}&action=${action}`;
}

function linkText(m: Member): string {
  return m.ns === 14 || m.ns === 6 ? `[[:${m.title}]]` : `[[${m.title}]]`;
}

async function copy(kind: 'plain' | 'links' | 'list') {
  const list = scope.value;
  const out = list.map((m) => (kind === 'plain' ? m.title : kind === 'links' ? linkText(m) : `* ${linkText(m)}`)).join('\n');
  try {
    await navigator.clipboard.writeText(out);
    copied.value = kind;
    setTimeout(() => { if (copied.value === kind) copied.value = ''; }, 1500);
  } catch {
    error.value = t('Could not copy to the clipboard.');
  }
}

async function loadChanges() {
  const wiki = targetWiki.value;
  if (!wiki || !data.value) return;
  changesLoading.value = true;
  changesError.value = '';
  try {
    const r = await get<{ changes: Change[]; truncated: boolean }>(`/api/cat/changes?wiki=${encodeURIComponent(wiki.dbname)}&category=${encodeURIComponent(data.value.category)}&days=30`);
    changes.value = r.changes;
  } catch (e) {
    changesError.value = errText(e);
  } finally {
    changesLoading.value = false;
  }
}

async function watchAll(unwatch: boolean) {
  const wiki = targetWiki.value;
  if (!wiki || !boot.user || watching.value) return;
  const list = scope.value.map((m) => m.title);
  if (!list.length) return;
  const msg = unwatch ? t('Remove {n} pages from your watchlist?', { n: list.length }) : t('Add {n} pages to your watchlist?', { n: list.length });
  if (!(await confirm.value!.ask(msg, unwatch ? t('Unwatch all') : t('Watch all')))) return;
  watching.value = { done: 0, total: list.length, unwatch };
  let ok = 0;
  try {
    for (let i = 0; i < list.length; i += 50) {
      const r = await post<{ done: number }>('/api/cat/watch', { wiki: wiki.dbname, titles: list.slice(i, i + 50), unwatch });
      ok += r.done;
      watching.value.done = Math.min(list.length, i + 50);
    }
    logIt({ type: 'success', tab: 'browse', wiki, title: data.value?.category || '', message: unwatch ? t('{n} pages removed from your watchlist', { n: ok }) : t('{n} pages added to your watchlist', { n: ok }) });
  } catch (e) {
    logIt({ type: 'error', tab: 'browse', wiki, title: data.value?.category || '', message: errText(e) });
  } finally {
    watching.value = null;
  }
}

const here = computed(() => (data.value ? plain(data.value.category) : ''));
const canPlan = computed(() => !!targetWiki.value && !!data.value && selected.value.length > 0 && !batch.state.running && (act.value === 'remove' || (!!toCat.value.trim() && toCat.value.trim() !== here.value)));

async function review() {
  const wiki = targetWiki.value;
  if (!canPlan.value || !wiki) return;
  const todo = selected.value.map((m) => m.title);
  if (s.confirmOver && todo.length > s.confirmOver && !(await confirm.value!.ask(t('{n} pages will be read to prepare the edits. Continue?', { n: todo.length }), t('Many pages')))) return;
  const ops: CatOp[] = act.value === 'move' ? [{ op: 'rename', from: here.value, to: toCat.value }] : act.value === 'copy' ? [{ op: 'add', name: toCat.value }] : [{ op: 'remove', name: here.value }];
  plan.value = [];
  await buildPlan(wiki, todo, ops, null, batch, prefix.value, (i) => plan.value.push(i));
}
</script>

<template>
  <div class="wi-cat-browse">
    <p class="wi-lead">{{ t('List the members of a category, check their short descriptions and last edits, copy them, or move them to another category.') }}</p>
    <ZField :label="t('Category')">
      <div class="wi-missing-row">
        <CatLookup v-model="catInput" class="wi-cat-grow" :wiki="target" @enter="load" />
        <select v-model.number="s.limit" class="form-select wi-cat-limit" :aria-label="t('Most members')">
          <option :value="500">500</option>
          <option :value="1000">1000</option>
          <option :value="5000">5000</option>
        </select>
        <button type="button" class="btn btn-primary" :disabled="!catInput.trim() || !targetWiki || loading" @click="load"><i class="ti ti-list-search me-1"></i>{{ loading ? t('Loading…') : t('Load') }}</button>
      </div>
    </ZField>
    <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
    <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

    <template v-if="data && targetWiki">
      <h2 class="wi-cat-title">
        <a :href="pageUrl(targetWiki, data.category)" target="_blank" rel="noopener" :class="{ 'wi-cat-red': !data.exists }">{{ data.category }}</a>
        <span v-if="!data.exists" class="badge bg-red-lt">{{ t('does not exist') }}</span>
      </h2>
      <p class="wi-hint">
        <template v-if="data.counts">{{ t('{pages} pages, {subcats} subcategories, {files} files', data.counts) }} · </template>{{ t('{n} loaded', { n: members.length }) }}<template v-if="data.truncated"> · {{ t('more not loaded') }}</template>
      </p>

      <div class="wi-cat-filters">
        <input v-model="text" type="search" class="form-control" :placeholder="t('Filter by name or description')" :aria-label="t('Filter')" />
        <select v-model="nsFilter" class="form-select" :aria-label="t('Namespace')">
          <option value="all">{{ t('All namespaces') }}</option>
          <option v-for="n in nsList" :key="n.id" :value="n.id">{{ n.name }}</option>
        </select>
        <select v-model="descFilter" class="form-select" :aria-label="t('Short description')">
          <option value="all">{{ t('Any short description') }}</option>
          <option value="with">{{ t('With a short description') }}</option>
          <option value="without">{{ t('Without a short description') }}</option>
        </select>
        <div class="wi-cat-sortby">
          <select v-model="s.sortBy" class="form-select" :aria-label="t('Sort by')">
            <option value="title">{{ t('Sort by title') }}</option>
            <option value="sortkey">{{ t('Sort by sort key') }}</option>
            <option value="edit">{{ t('Sort by last edit') }}</option>
          </select>
          <button type="button" class="btn btn-icon" :aria-label="s.desc ? t('Descending') : t('Ascending')" :title="s.desc ? t('Descending') : t('Ascending')" @click="s.desc = !s.desc"><i class="ti" :class="s.desc ? 'ti-sort-descending' : 'ti-sort-ascending'"></i></button>
        </div>
      </div>

      <div class="wi-actions">
        <span class="wi-hint">{{ t('Selected') }}: {{ selected.length }} / {{ filtered.length }}</span>
        <button type="button" class="btn btn-sm" @click="setAll(true)">{{ t('Select all') }}</button>
        <button type="button" class="btn btn-sm" @click="setAll(false)">{{ t('Select none') }}</button>
        <button type="button" class="btn btn-sm" @click="setAll(null)">{{ t('Invert') }}</button>
      </div>

      <ul class="wi-cat-members" :aria-label="t('Members')">
        <li v-for="m in visible" :key="m.pageid" :class="{ 'is-on': m.on }" @click="click(m, $event)">
          <input class="form-check-input" type="checkbox" :checked="m.on" :aria-label="m.title" @click.stop="click(m, $event)" />
          <div class="wi-cat-m-main">
            <div class="wi-cat-m-line">
              <i class="ti" :class="m.type === 'subcat' ? 'ti-folder' : m.type === 'file' ? 'ti-photo' : 'ti-file-text'" aria-hidden="true"></i>
              <a :href="pageUrl(targetWiki, m.title)" target="_blank" rel="noopener" @click.stop>{{ m.title }}</a>
              <code v-if="m.sortkey.trim()" class="wi-cat-sk" :title="t('Sort key')">{{ m.sortkey }}</code>
            </div>
            <div class="wi-cat-m-desc" :class="{ 'wi-hint': !m.description }">{{ m.description || t('No short description') }}</div>
          </div>
          <div class="wi-cat-m-side" @click.stop>
            <span class="badge" :class="age(m.lastEdit).cls" :title="m.lastEdit ? `${formatDate(m.lastEdit)}${m.lastUser ? ' · ' + m.lastUser : ''}` : ''">{{ age(m.lastEdit).label }}</span>
            <a v-if="m.talk" class="btn btn-sm btn-icon btn-ghost-secondary" :class="{ 'wi-cat-red': !m.talkExists }" :href="pageUrl(targetWiki, m.talk)" target="_blank" rel="noopener" :title="m.ns % 2 ? t('Subject page') : t('Talk page')" :aria-label="m.ns % 2 ? t('Subject page') : t('Talk page')"><i class="ti" :class="m.ns % 2 ? 'ti-file' : 'ti-messages'"></i></a>
            <a class="btn btn-sm btn-icon btn-ghost-secondary" :href="wikiAction(m.title, 'edit')" target="_blank" rel="noopener" :title="t('Edit')" :aria-label="t('Edit')"><i class="ti ti-pencil"></i></a>
            <a class="btn btn-sm btn-icon btn-ghost-secondary" :href="wikiAction(m.title, 'history')" target="_blank" rel="noopener" :title="t('History')" :aria-label="t('History')"><i class="ti ti-history"></i></a>
          </div>
        </li>
      </ul>
      <p v-if="!filtered.length" class="wi-hint">{{ t('Nothing matches.') }}</p>
      <div v-if="filtered.length > shownCount" class="wi-actions">
        <button type="button" class="btn btn-sm" @click="shownCount += 200">{{ t('Show more') }} ({{ filtered.length - shownCount }})</button>
      </div>

      <div class="wi-actions">
        <span class="wi-hint">{{ selected.length ? t('Copy the selected pages:') : t('Copy the listed pages:') }}</span>
        <button type="button" class="btn btn-sm" :disabled="!scope.length" @click="copy('plain')"><i class="ti me-1" :class="copied === 'plain' ? 'ti-check' : 'ti-copy'"></i>{{ t('Titles') }}</button>
        <button type="button" class="btn btn-sm" :disabled="!scope.length" @click="copy('links')"><i class="ti me-1" :class="copied === 'links' ? 'ti-check' : 'ti-copy'"></i>[[{{ t('links') }}]]</button>
        <button type="button" class="btn btn-sm" :disabled="!scope.length" @click="copy('list')"><i class="ti me-1" :class="copied === 'list' ? 'ti-check' : 'ti-copy'"></i>* [[{{ t('list') }}]]</button>
      </div>

      <div v-if="boot.user" class="wi-actions">
        <button type="button" class="btn btn-sm" :disabled="!!watching || !scope.length" @click="watchAll(false)"><i class="ti ti-eye me-1"></i>{{ t('Watch all') }} ({{ scope.length }})</button>
        <button type="button" class="btn btn-sm" :disabled="!!watching || !scope.length" @click="watchAll(true)"><i class="ti ti-eye-off me-1"></i>{{ t('Unwatch all') }} ({{ scope.length }})</button>
        <span v-if="watching" class="wi-hint">{{ watching.done }} / {{ watching.total }}</span>
      </div>

      <h3 class="wi-cat-h">{{ t('With the selected pages') }}</h3>
      <div class="wi-actions wi-cat-acts">
        <label class="form-check form-check-inline"><input v-model="act" class="form-check-input" type="radio" value="move" name="wi-cat-browse-act" /><span class="form-check-label">{{ t('Move to') }}</span></label>
        <label class="form-check form-check-inline"><input v-model="act" class="form-check-input" type="radio" value="copy" name="wi-cat-browse-act" /><span class="form-check-label">{{ t('Copy to') }}</span></label>
        <label class="form-check form-check-inline"><input v-model="act" class="form-check-input" type="radio" value="remove" name="wi-cat-browse-act" /><span class="form-check-label">{{ t('Remove from this category') }}</span></label>
      </div>
      <ZField v-if="act !== 'remove'" :label="t('To category')">
        <CatLookup v-model="toCat" :wiki="target" :disabled="batch.state.running" />
      </ZField>
      <div class="wi-actions">
        <button type="button" class="btn btn-primary" :disabled="!canPlan" @click="review"><i class="ti ti-list-check me-1"></i>{{ t('Review the edits for {n} pages', { n: selected.length }) }}</button>
      </div>
      <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
      <BatchBar :batch="batch" />
      <PlanReview :items="plan" :wiki="targetWiki" tab="browse" kind="catbulk" :delay="s.delay" :note="s.note" :minor="s.minor" @clear="plan = []" />

      <details class="wi-cat-rc" @toggle="(e: Event) => { if ((e.target as HTMLDetailsElement).open && changes === null) void loadChanges(); }">
        <summary>{{ t('Recent changes (30 days)') }}</summary>
        <p v-if="changesLoading" class="wi-hint">{{ t('Loading…') }}</p>
        <p v-else-if="changesError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ changesError }}</span></p>
        <template v-else-if="changes">
          <p v-if="!changes.length" class="wi-hint">{{ t('No pages were added or removed in the last 30 days.') }}</p>
          <ul v-else class="wi-cat-rclist">
            <li v-for="c in changes" :key="`${c.revid}-${c.timestamp}-${c.page}`">
              <span class="badge" :class="c.added === true ? 'bg-green-lt' : c.added === false ? 'bg-red-lt' : 'bg-blue-lt'">{{ c.added === true ? t('added') : c.added === false ? t('removed') : t('changed') }}</span>
              <a v-if="c.page" :href="pageUrl(targetWiki, c.page)" target="_blank" rel="noopener">{{ c.page }}</a>
              <span v-if="c.bundled" class="wi-hint">{{ t('and more') }}</span>
              <span class="wi-hint">{{ c.user }} · <a v-if="c.revid" :href="`${targetWiki.url}/w/index.php?diff=${c.revid}`" target="_blank" rel="noopener">{{ formatDate(c.timestamp) }}</a><template v-else>{{ formatDate(c.timestamp) }}</template></span>
            </li>
          </ul>
        </template>
      </details>
    </template>

    <SettingsPanel :handle="settings" name="browse">
      <label class="form-check"><input v-model="s.minor" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Minor edit') }}</span></label>
    </SettingsPanel>
    <ConfirmDialog ref="confirm" />
  </div>
</template>

<style scoped>
.wi-cat-h { margin: 1.25rem 0 0.5rem; font-size: 1rem; font-weight: 650; }
.wi-cat-title { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 1rem 0 0.25rem; font-size: 1.1rem; overflow-wrap: anywhere; }
.wi-cat-red { color: var(--z-red) !important; }
.wi-cat-grow { flex: 1 1 12rem; min-width: 0; }
.wi-cat-limit { flex: 0 0 6.5rem; width: 6.5rem; min-width: 0; max-width: 6.5rem; }
.wi-cat-filters { display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); gap: 0.5rem; margin: 0.75rem 0; }
.wi-cat-sortby { display: flex; gap: 0.25rem; min-width: 0; }
.wi-cat-sortby > .form-select { flex: 1 1 0; width: 0; min-width: 0; }
.wi-cat-filters > .form-select, .wi-cat-filters > .form-control { width: 100%; min-width: 0; }
.wi-cat-members { list-style: none; margin: 0 0 0.5rem; padding: 0; border: 1px solid var(--z-border); border-radius: 8px; max-height: 640px; overflow-y: auto; }
.wi-cat-members > li { display: flex; align-items: flex-start; gap: 0.6rem; padding: 0.45rem 0.6rem; border-bottom: 1px solid var(--z-border); cursor: pointer; user-select: none; }
.wi-cat-members > li:last-child { border-bottom: 0; }
.wi-cat-members > li.is-on { background: var(--z-brand-soft); }
.wi-cat-members .form-check-input { margin-top: 0.2rem; flex: 0 0 auto; }
.wi-cat-m-main { flex: 1 1 auto; min-width: 0; }
.wi-cat-m-line { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; overflow-wrap: anywhere; }
.wi-cat-m-desc { font-size: 0.875rem; overflow-wrap: anywhere; }
.wi-cat-sk { font-size: 0.75rem; }
.wi-cat-m-side { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 0.15rem; flex: 0 0 auto; cursor: default; }
.wi-age { font-weight: 600; }
.wi-age.is-new { background: #dbf3ec !important; color: #14866d !important; }
.wi-age.is-mid { background: #fef6e7 !important; color: #886425 !important; }
.wi-age.is-old { background: #ffe9e5 !important; color: #bf3c2c !important; }
.wi-cat-rc { margin: 1.25rem 0 0.5rem; }
.wi-cat-rc > summary { cursor: pointer; color: var(--z-brand); margin-bottom: 0.5rem; }
.wi-cat-rclist { list-style: none; padding: 0; margin: 0; }
.wi-cat-rclist > li { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; padding: 0.25rem 0; border-bottom: 1px solid var(--z-border); overflow-wrap: anywhere; }
@media (max-width: 575px) {
  .wi-cat-members > li { flex-wrap: wrap; }
  .wi-cat-m-side { width: 100%; justify-content: flex-start; padding-inline-start: 1.6rem; }
}
</style>
