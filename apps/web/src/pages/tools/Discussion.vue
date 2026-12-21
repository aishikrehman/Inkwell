<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, formatDate, t } from '@/lib/i18n';
import { lines, readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import ZModal from '@/components/z/ZModal.vue';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';

interface Comment { prefix: string; depth: number; author: string | null; time: number | null; timeText: string | null; text: string }
interface Tally { groups: { label: string; count: number; users: string[] }[]; unsigned: number; voters: number }
interface Thread { key: string; heading: string; occurrence: number; level: number; bytes: number; firstTime: number | null; lastTime: number | null; authors: string[]; comments: Comment[]; votes: Tally | null }
interface Loaded { title: string; exists: boolean; revid: number; threads: Thread[] }
interface Preview { title: string; revid: number; inserted: string; html: string; diff: string | null; summary: string; changed: boolean }
interface Draft { kind: 'reply' | 'topic'; thread: Thread | null; index: number; heading: string; text: string }
interface WikiSettings { votes: string; unsigned: string }

const wikiKey = (w: string) => `wi-discussion:wiki:${w}`;
const SIGN_KEY = 'wi-discussion:sign';
const WIKI_DEFAULTS: WikiSettings = { votes: 'Support: support, keep, agree\nOppose: oppose, delete, disagree\nNeutral: neutral, comment', unsigned: '' };

const w = reactive<WikiSettings>({ ...WIKI_DEFAULTS });
let loadingWiki = false;
function loadWiki(name: string) {
  loadingWiki = true;
  const got = name ? readStore<Partial<WikiSettings>>(wikiKey(name), {}) : {};
  for (const k of Object.keys(WIKI_DEFAULTS) as (keyof WikiSettings)[]) w[k] = typeof got[k] === 'string' ? got[k]! : WIKI_DEFAULTS[k];
  loadingWiki = false;
}
loadWiki(target.value);
watch(w, (v) => { if (!loadingWiki && target.value) writeStore(wikiKey(target.value), v); }, { deep: true });

const prefill = usePrefill();
const page = ref(prefill.title);
const data = ref<Loaded | null>(null);
const busy = ref<'' | 'load' | 'preview' | 'save'>('');
const error = ref('');
const search = ref('');
const order = ref<'page' | 'latest'>('page');
const open = ref<Set<string>>(new Set());
const sign = ref(readStore<boolean>(SIGN_KEY, true));
watch(sign, (v) => writeStore(SIGN_KEY, v));
const draft = reactive<Draft>({ kind: 'topic', thread: null, index: -1, heading: '', text: '' });
const preview = ref<Preview | null>(null);
const previewErr = ref('');
const confirmOpen = ref(false);
const saved = ref<{ title: string; revid: number | null } | null>(null);

const threads = computed(() => {
  const q = search.value.trim().toLowerCase();
  let list = (data.value?.threads || []).filter((x) => !q || x.heading.toLowerCase().includes(q) || x.authors.some((a) => a.toLowerCase().includes(q)));
  if (order.value === 'latest') list = [...list].sort((a, b) => (b.lastTime ?? 0) - (a.lastTime ?? 0));
  return list;
});
const stats = computed(() => {
  const all = data.value?.threads || [];
  return {
    threads: all.length,
    comments: all.reduce((n, x) => n + x.comments.length, 0),
    people: new Set(all.flatMap((x) => x.authors)).size,
  };
});
const canPreview = computed(() => !!targetWiki.value && !!draft.text.trim() && (draft.kind === 'reply' ? !!draft.thread : !!draft.heading.trim()) && !busy.value);

watch(target, (n) => { loadWiki(n); data.value = null; cancel(); });
watch(() => [draft.text, draft.heading, sign.value], () => { preview.value = null; });

async function load(keepOpen = false) {
  const wiki = targetWiki.value;
  if (!wiki || !page.value.trim()) return;
  error.value = '';
  busy.value = 'load';
  try {
    data.value = await post<Loaded>('/api/discussion/load', { wiki: wiki.dbname, page: page.value.trim(), votes: w.votes, unsigned: lines(w.unsigned) });
    page.value = data.value.title;
    if (!keepOpen) open.value = new Set(data.value.threads.length <= 3 ? data.value.threads.map((x) => x.key) : []);
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

function toggle(key: string) {
  const n = new Set(open.value);
  if (n.has(key)) n.delete(key); else n.add(key);
  open.value = n;
}

function replyTo(thread: Thread, index: number) {
  Object.assign(draft, { kind: 'reply', thread, index, heading: '' });
  preview.value = null;
  previewErr.value = '';
  saved.value = null;
}
function newTopic() {
  Object.assign(draft, { kind: 'topic', thread: null, index: -1 });
  preview.value = null;
  saved.value = null;
}
function cancel() {
  Object.assign(draft, { kind: 'topic', thread: null, index: -1, text: '' });
  preview.value = null;
  previewErr.value = '';
}
const replying = (thread: Thread, index: number) => draft.kind === 'reply' && draft.thread?.key === thread.key && draft.index === index;

function payload() {
  const c = draft.thread && draft.index >= 0 ? draft.thread.comments[draft.index] : null;
  return {
    wiki: targetWiki.value!.dbname, page: data.value?.title || page.value.trim(), baseRevid: data.value?.revid || 0,
    text: draft.text, sign: sign.value, unsigned: lines(w.unsigned),
    ...(draft.kind === 'topic'
      ? { newTopic: draft.heading.trim() }
      : { anchor: { heading: draft.thread!.heading, occurrence: draft.thread!.occurrence, commentIndex: draft.index, author: c?.author ?? null, timeText: c?.timeText ?? null } }),
  };
}

async function showPreview() {
  if (!canPreview.value) return;
  previewErr.value = '';
  busy.value = 'preview';
  try {
    preview.value = await post<Preview>('/api/discussion/preview', payload());
  } catch (e) {
    preview.value = null;
    previewErr.value = errText(e);
  } finally {
    busy.value = '';
  }
}

async function save() {
  confirmOpen.value = false;
  if (!preview.value) return;
  previewErr.value = '';
  busy.value = 'save';
  try {
    const r = await post<{ title: string; revid: number | null }>('/api/discussion/save', payload());
    saved.value = r;
    const key = draft.thread?.key;
    cancel();
    busy.value = '';
    await load(true);
    if (key) open.value = new Set([...open.value, key]);
  } catch (e) {
    previewErr.value = errText(e);
  } finally {
    busy.value = '';
  }
}

const when = (ms: number | null) => (ms === null ? '' : formatDate(new Date(ms).toISOString()));
const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);
const VOTE_TINT = ['bg-green-lt', 'bg-red-lt', 'bg-secondary-lt', 'bg-blue-lt', 'bg-orange-lt', 'bg-purple-lt'];
</script>

<template>
  <div class="wi-tool wi-discussion">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-messages me-1"></i>{{ t('Discussion page') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Page')">
              <input v-model="page" class="form-control" :placeholder="t('Talk:Example')" @keydown.enter.prevent="load()" />
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!!busy || !targetWiki || !page.trim()" @click="load()"><i class="ti ti-download me-1"></i>{{ data ? t('Load again') : t('Load') }}</button>
            </div>
            <div v-if="busy === 'load'" class="progress wi-progress progress-sm" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar progress-bar-indeterminate"></div></div>
            <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </div>

        <div class="card" :class="{ 'wi-dc-active': draft.kind === 'topic' && data }">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-message-plus me-1"></i>{{ t('Start a topic') }}</h3></div>
          <div class="card-body">
            <template v-if="draft.kind === 'topic'">
              <ZField :label="t('Heading')"><input v-model="draft.heading" class="form-control" maxlength="250" /></ZField>
              <ZField :label="t('Message')"><textarea v-model="draft.text" class="form-control wi-wikitext" rows="5"></textarea></ZField>
              <label class="form-check"><input v-model="sign" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Sign with ~~~~') }}</span></label>
              <div class="wi-actions">
                <button type="button" class="btn" :disabled="!canPreview || !data" @click="showPreview"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button>
              </div>
            </template>
            <button v-else type="button" class="btn" @click="newTopic"><i class="ti ti-message-plus me-1"></i>{{ t('Write a new topic instead') }}</button>
          </div>
        </div>

        <ZFold :title="t('Vote words')" icon="checkbox">
          <ZField :label="t('Groups')" :help="t('One group per line: Label: word, word. A comment counts when a word is bold or a template. The last vote of each user counts. Kept for this wiki.')">
            <textarea v-model="w.votes" class="form-control wi-mono" rows="4" spellcheck="false"></textarea>
          </ZField>
          <ZField :label="t('Unsigned templates')" :help="t('One per line, used to find who wrote a comment.')">
            <textarea v-model="w.unsigned" class="form-control wi-mono" rows="2" spellcheck="false"></textarea>
          </ZField>
          <div class="wi-actions"><button type="button" class="btn" :disabled="!data || !!busy" @click="load(true)"><i class="ti ti-refresh me-1"></i>{{ t('Count again') }}</button></div>
        </ZFold>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <div v-if="saved" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span class="wi-grow">{{ t('Posted on {title}.', { title: saved.title }) }}</span>
          <a v-if="targetWiki && saved.revid" :href="diffUrl(targetWiki, saved.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
        </div>

        <div v-if="preview || previewErr" class="card wi-dc-preview">
          <div class="card-header">
            <h3 class="card-title wi-grow"><i class="ti ti-eye me-1"></i>{{ draft.kind === 'topic' ? t('New topic') : t('Reply in {thread}', { thread: draft.thread?.heading || '' }) }}</h3>
            <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Close')" @click="preview = null; previewErr = ''"><i class="ti ti-x"></i></button>
          </div>
          <div class="card-body">
            <p v-if="previewErr" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ previewErr }}</span></p>
            <template v-if="preview">
              <p v-if="preview.changed" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('The page changed since you loaded it; the reply is placed in the newest version.') }}</span></p>
              <div class="wi-preview" v-html="preview.html"></div>
              <ZFold v-if="preview.diff" :title="t('Changes')" icon="git-compare"><DiffTable :html="preview.diff" /></ZFold>
              <p class="wi-hint">{{ preview.summary }}</p>
              <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || !!busy" @click="confirmOpen = true"><i class="ti ti-send me-1"></i>{{ t('Post') }}</button>
              </div>
            </template>
          </div>
        </div>

        <div v-if="data" class="card">
          <div class="card-header wi-dc-head">
            <h3 class="card-title wi-grow"><i class="ti ti-list me-1"></i>
              <a v-if="targetWiki" :href="pageUrl(targetWiki, data.title)" target="_blank" rel="noopener">{{ data.title }}</a>
            </h3>
            <span class="badge bg-blue-lt"><i class="ti ti-hash me-1"></i>{{ t('{n} threads', { n: stats.threads }) }}</span>
            <span class="badge bg-green-lt"><i class="ti ti-message me-1"></i>{{ t('{n} comments', { n: stats.comments }) }}</span>
            <span class="badge bg-secondary-lt"><i class="ti ti-users me-1"></i>{{ t('{n} people', { n: stats.people }) }}</span>
          </div>
          <div class="card-body wi-dc-bar">
            <input v-model="search" class="form-control wi-dc-search" type="search" :placeholder="t('Search threads or people')" :aria-label="t('Search')" />
            <select v-model="order" class="form-select wi-dc-order" :aria-label="t('Order')">
              <option value="page">{{ t('Page order') }}</option>
              <option value="latest">{{ t('Latest activity first') }}</option>
            </select>
          </div>
          <p v-if="!data.exists" class="card-body wi-hint m-0">{{ t('The page does not exist yet. Start a topic to create it.') }}</p>
          <p v-else-if="!threads.length" class="card-body wi-hint m-0">{{ t('No threads found.') }}</p>
          <ul class="list-group list-group-flush">
            <li v-for="x in threads" :key="x.key" class="list-group-item wi-dc-thread" :class="{ 'is-sub': x.level === 1 }">
              <button type="button" class="wi-dc-thead" :aria-expanded="open.has(x.key)" @click="toggle(x.key)">
                <i :class="open.has(x.key) ? 'ti ti-chevron-down' : 'ti ti-chevron-right'" aria-hidden="true"></i>
                <span class="wi-grow wi-dc-title">{{ x.heading }}</span>
                <small class="wi-hint wi-dc-meta">{{ t('{n} comments', { n: x.comments.length }) }}<template v-if="x.lastTime"> · {{ when(x.lastTime) }}</template></small>
              </button>
              <div v-if="x.votes && x.votes.voters" class="wi-dc-votes">
                <span v-for="(g, gi) in x.votes.groups" :key="g.label" class="badge" :class="VOTE_TINT[gi % VOTE_TINT.length]" :title="g.users.join(', ')">{{ g.label }}: {{ g.count }} ({{ pct(g.count, x.votes.voters) }}%)</span>
                <span v-if="x.votes.unsigned" class="badge bg-orange-lt"><i class="ti ti-alert-triangle me-1"></i>{{ t('{n} unsigned', { n: x.votes.unsigned }) }}</span>
              </div>
              <div v-if="open.has(x.key)" class="wi-dc-body">
                <div v-for="(c, ci) in x.comments" :key="ci" class="wi-dc-comment" :style="{ marginInlineStart: Math.min(c.depth, 8) * 1 + 'rem' }">
                  <div class="wi-dc-chead">
                    <strong v-if="c.author">{{ c.author }}</strong>
                    <span v-else class="badge bg-orange-lt">{{ t('Unsigned') }}</span>
                    <small class="wi-hint wi-grow">{{ when(c.time) }}</small>
                    <button type="button" class="btn btn-sm" :class="{ 'btn-primary': replying(x, ci) }" @click="replyTo(x, ci)"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Reply') }}</button>
                  </div>
                  <pre class="wi-dc-text">{{ c.text }}</pre>
                  <div v-if="replying(x, ci)" class="wi-dc-compose">
                    <textarea v-model="draft.text" class="form-control wi-wikitext" rows="4" :aria-label="t('Reply')"></textarea>
                    <label class="form-check"><input v-model="sign" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Sign with ~~~~') }}</span></label>
                    <div class="wi-actions">
                      <button type="button" class="btn btn-primary" :disabled="!canPreview" @click="showPreview"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button>
                      <button type="button" class="btn" @click="cancel">{{ t('Cancel') }}</button>
                    </div>
                  </div>
                </div>
                <div class="wi-dc-end">
                  <button v-if="!replying(x, -1)" type="button" class="btn btn-sm" @click="replyTo(x, -1)"><i class="ti ti-message-reply me-1"></i>{{ t('Reply to the thread') }}</button>
                  <div v-else class="wi-dc-compose">
                    <textarea v-model="draft.text" class="form-control wi-wikitext" rows="4" :aria-label="t('Reply')"></textarea>
                    <label class="form-check"><input v-model="sign" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Sign with ~~~~') }}</span></label>
                    <div class="wi-actions">
                      <button type="button" class="btn btn-primary" :disabled="!canPreview" @click="showPreview"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button>
                      <button type="button" class="btn" @click="cancel">{{ t('Cancel') }}</button>
                    </div>
                  </div>
                </div>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <ZModal :open="confirmOpen" :title="t('Post this?')" :primary="t('Post')" @primary="save" @update:open="(v: boolean) => (confirmOpen = v)">
      <p class="m-0">{{ t('It is saved on {title} on {wiki}.', { title: preview?.title || '', wiki: target }) }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-dc-head { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.wi-dc-head a { overflow-wrap: anywhere; }
.wi-dc-bar { display: flex; gap: .5rem; flex-wrap: wrap; padding-top: .5rem; padding-bottom: .5rem; }
.wi-dc-search { flex: 1 1 14rem; min-width: 0; }
.wi-dc-order { flex: 0 1 14rem; }
.wi-dc-thread { padding: .25rem .75rem; }
.wi-dc-thread.is-sub .wi-dc-title { font-weight: 700; }
.wi-dc-thead { display: flex; gap: .5rem; align-items: center; width: 100%; min-height: 44px; padding: .25rem 0; border: 0; background: none; color: inherit; text-align: start; cursor: pointer; }
.wi-dc-title { font-weight: 600; overflow-wrap: anywhere; min-width: 0; }
.wi-dc-meta { white-space: nowrap; }
.wi-dc-votes { display: flex; gap: .35rem; flex-wrap: wrap; padding: 0 0 .5rem 1.5rem; }
.wi-dc-body { display: grid; gap: .5rem; padding: 0 0 .75rem 1.5rem; }
.wi-dc-comment { border-inline-start: 3px solid var(--z-brand-soft); padding: .25rem 0 .25rem .75rem; min-width: 0; }
.wi-dc-chead { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.wi-dc-text { white-space: pre-wrap; overflow-wrap: anywhere; margin: .25rem 0 0; font-family: inherit; font-size: .875rem; line-height: 1.5; background: none; padding: 0; }
.wi-dc-compose { display: grid; gap: .5rem; margin-top: .5rem; }
.wi-dc-end { padding-top: .25rem; }
.wi-dc-active { outline: 2px solid var(--z-brand-soft); }
@media (max-width: 575.98px) { .wi-dc-meta { display: none; } .wi-dc-body, .wi-dc-votes { padding-inline-start: .25rem; } }
</style>
