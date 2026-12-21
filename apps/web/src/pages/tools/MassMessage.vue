<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { sleep } from '@/lib/settings';
import { lines, readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import ZModal from '@/components/z/ZModal.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';

type Source = 'list' | 'pasted';
type Method = 'pages' | 'extension';
type Status = 'ok' | 'nouser' | 'missing' | 'blocked' | 'optedout' | 'notalk' | 'invalid' | 'otherwiki' | 'duplicate';
type State = 'pending' | 'sent' | 'skipped' | 'error';

interface Target { input: string; title: string; user: string | null; status: Status; isNew: boolean; redirectFrom?: string; site?: string }
interface Row extends Target { checked: boolean; state: State; message: string; revid: number | null }
interface ListInfo { title: string; model: string; description: string; revid: number }
interface Capability { extension: boolean; right: boolean | null; signedIn: boolean; optOut: string[] }
interface Settings { source: Source; skipBlocked: boolean; sign: boolean; delay: number; method: Method }
interface WikiSettings { list: string; pasted: string; optOutCategories: string; optOutPage: string; subject: string; body: string; summary: string }

const KEY = 'wi-massmessage:settings';
const wikiKey = (w: string) => `wi-massmessage:wiki:${w}`;
const DEFAULTS: Settings = { source: 'list', skipBlocked: true, sign: true, delay: 5, method: 'pages' };
const WIKI_DEFAULTS: WikiSettings = { list: '', pasted: '', optOutCategories: '', optOutPage: '', subject: '', body: '', summary: '' };

const stored = readStore<Partial<Settings>>(KEY, {});
const s = reactive<Settings>({ ...DEFAULTS });
for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (stored[k] !== undefined && typeof stored[k] === typeof DEFAULTS[k]) (s as Record<string, unknown>)[k] = stored[k];
watch(s, (v) => writeStore(KEY, v), { deep: true });

const w = reactive<WikiSettings>({ ...WIKI_DEFAULTS });
function loadWiki(name: string) {
  const got = name ? readStore<Partial<WikiSettings>>(wikiKey(name), {}) : {};
  for (const k of Object.keys(WIKI_DEFAULTS) as (keyof WikiSettings)[]) w[k] = typeof got[k] === 'string' ? got[k]! : '';
}
loadWiki(target.value);
let loadingWiki = false;

const STATUS_LABEL: Record<Status, string> = {
  ok: 'Ready', nouser: 'No such user', missing: 'Page missing', blocked: 'Blocked', optedout: 'Opted out',
  notalk: 'Not a talk page', invalid: 'Invalid', otherwiki: 'Other wiki', duplicate: 'Listed twice',
};
const STATUS_ICON: Record<Status, string> = {
  ok: 'ti-check', nouser: 'ti-user-off', missing: 'ti-file-off', blocked: 'ti-ban', optedout: 'ti-bell-off',
  notalk: 'ti-message-off', invalid: 'ti-alert-triangle', otherwiki: 'ti-world', duplicate: 'ti-copy',
};
const STATE_BADGE: Record<State, string> = { pending: '', sent: 'bg-green-lt', skipped: 'bg-orange-lt', error: 'bg-red-lt' };
const STATE_ICON: Record<State, string> = { pending: '', sent: 'ti-check', skipped: 'ti-player-skip-forward', error: 'ti-alert-circle' };
const STATE_LABEL: Record<State, string> = { pending: '', sent: 'Sent', skipped: 'Skipped', error: 'Error' };

usePrefill();
const cap = ref<Capability | null>(null);
const rows = ref<Row[]>([]);
const listInfo = ref<ListInfo | null>(null);
const checkedKey = ref('');
const loading = ref(false);
const error = ref('');
const notice = ref('');
const showSkipped = ref(false);
const preview = reactive({ open: false, row: null as Row | null, html: null as string | null, text: '', err: '' });
const run = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '' });
const confirmOpen = ref(false);
const delivered = ref('');
const log = ref<{ id: number; title: string; ok: boolean; text: string; revid: number | null }[]>([]);
let logId = 1;
let wake: (() => void) | null = null;
let confirmDone: ((ok: boolean) => void) | null = null;

const optOutCategories = computed(() => lines(w.optOutCategories));
const pastedLines = computed(() => lines(w.pasted));
const inputKey = computed(() => JSON.stringify([target.value, s.source, s.source === 'list' ? w.list.trim() : pastedLines.value, s.skipBlocked, optOutCategories.value, w.optOutPage.trim()]));
const stale = computed(() => rows.value.length > 0 && checkedKey.value !== inputKey.value);
const hasUser = computed(() => /\$user\b/i.test(w.body));
const ready = computed(() => rows.value.filter((r) => r.status === 'ok'));
const queue = computed(() => rows.value.filter((r) => r.checked && r.state === 'pending' && r.status === 'ok'));
const shown = computed(() => (showSkipped.value ? rows.value : rows.value.filter((r) => r.status === 'ok')));
const skippedCount = computed(() => rows.value.filter((r) => r.status !== 'ok').length);
const otherWiki = computed(() => rows.value.filter((r) => r.status === 'otherwiki').length);
const progress = computed(() => (run.total ? Math.round((run.done / run.total) * 100) : 0));
const messageReady = computed(() => !!w.subject.trim() && !!w.body.trim());
const canDeliver = computed(() => !!cap.value?.extension && cap.value.right === true && s.source === 'list' && !!listInfo.value && !hasUser.value);
const deliverWhy = computed(() => {
  if (!cap.value) return t('Checking…');
  if (!cap.value.extension) return t('This wiki has no MassMessage extension.');
  if (!cap.value.signedIn) return t('Log in to check your rights.');
  if (!cap.value.right) return t('Your account lacks the massmessage right.');
  if (s.source !== 'list' || !listInfo.value) return t('Needs a checked delivery list page.');
  if (hasUser.value) return t('The extension does not fill in $user.');
  return '';
});
const method = computed<Method>(() => (s.method === 'extension' && canDeliver.value ? 'extension' : 'pages'));
const sendCount = computed(() => (method.value === 'extension' ? ready.value.length + otherWiki.value : queue.value.length));
const canStart = computed(() => !run.running && !!targetWiki.value && !!boot.user && messageReady.value && !stale.value && sendCount.value > 0);
const delay = computed({
  get: () => String(s.delay),
  set: (v: string) => { s.delay = Math.max(0, Math.min(120, Math.floor(Number(v) || 0))); },
});

async function loadCap() {
  cap.value = null;
  const wiki = targetWiki.value;
  if (!wiki) return;
  try {
    cap.value = await post<Capability>('/api/massmessage/capability', { wiki: wiki.dbname });
    if (!w.optOutCategories.trim() && cap.value.optOut.length) w.optOutCategories = cap.value.optOut.join('\n');
  } catch {
    cap.value = { extension: false, right: null, signedIn: !!boot.user, optOut: [] };
  }
}
watch(target, (n) => {
  loadingWiki = true; loadWiki(n); rows.value = []; listInfo.value = null; preview.open = false; delivered.value = ''; loadingWiki = false;
  void loadCap();
}, { immediate: true });
watch(() => boot.user, () => { void loadCap(); });
watch(w, (v) => { if (!loadingWiki && target.value) writeStore(wikiKey(target.value), v); }, { deep: true });

function addTitles(list: string[], replace = false) {
  w.pasted = (replace ? list : [...pastedLines.value, ...list]).join('\n');
}

async function check() {
  const wiki = targetWiki.value;
  if (!wiki) return;
  error.value = '';
  notice.value = '';
  delivered.value = '';
  preview.open = false;
  loading.value = true;
  try {
    const key = inputKey.value;
    const r = await post<{ list: ListInfo | null; targets: Target[]; counts: Record<Status, number> }>('/api/massmessage/targets', {
      wiki: wiki.dbname, source: s.source, list: w.list.trim(), titles: pastedLines.value,
      skipBlocked: s.skipBlocked, optOutCategories: optOutCategories.value, optOutPage: w.optOutPage.trim(),
    });
    rows.value = r.targets.map((x) => ({ ...x, checked: x.status === 'ok', state: 'pending', message: '', revid: null }));
    listInfo.value = r.list;
    checkedKey.value = key;
    notice.value = t('{n} recipients found; {ok} can get the message.', { n: r.targets.length, ok: r.counts.ok });
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function setAll(v: boolean) {
  for (const r of shown.value) if (r.state === 'pending' && r.status === 'ok') r.checked = v;
}

async function showPreview(row: Row | null = queue.value[0] || ready.value[0] || null) {
  const wiki = targetWiki.value;
  if (!wiki || !messageReady.value) return;
  preview.open = true;
  preview.row = row;
  preview.html = null;
  preview.err = '';
  try {
    const title = row?.title || `User talk:${boot.user?.username || 'Example'}`;
    const r = await post<{ text: string; html: string }>('/api/massmessage/preview', {
      wiki: wiki.dbname, title, user: row ? row.user : boot.user?.username || 'Example', subject: w.subject, body: w.body, sign: s.sign,
    });
    preview.html = r.html;
    preview.text = r.text;
  } catch (e) {
    preview.err = errText(e);
    preview.html = '';
  }
}

function note(row: Row, state: State, text: string, revid: number | null = null) {
  Object.assign(row, { state, message: text, revid });
  log.value.unshift({ id: logId++, title: row.title, ok: state !== 'error', text, revid });
  if (log.value.length > 1000) log.value.length = 1000;
}

async function gate(): Promise<boolean> {
  while (run.paused && !run.stopping) await new Promise<void>((r) => { wake = r; });
  return !run.stopping;
}
async function wait(seconds: number) {
  const end = Date.now() + Math.max(0, seconds) * 1000;
  while (Date.now() < end && !run.stopping) await sleep(Math.min(250, end - Date.now()));
}
function pause() { run.paused = true; }
function resume() { run.paused = false; const x = wake; wake = null; if (x) x(); }
function stop() { run.stopping = true; run.paused = false; const x = wake; wake = null; if (x) x(); }
function ask(): Promise<boolean> {
  confirmOpen.value = true;
  return new Promise((r) => { confirmDone = r; });
}
function answer(ok: boolean) {
  confirmOpen.value = false;
  const d = confirmDone; confirmDone = null; if (d) d(ok);
}

const SKIP_TEXT: Record<string, string> = {
  optedout: 'Opted out since the check', blocked: 'Blocked since the check', nouser: 'No such user', missing: 'Page missing', notalk: 'Not a talk page', invalid: 'Invalid', duplicate: 'Listed twice',
};

async function start() {
  const wiki = targetWiki.value;
  if (!canStart.value || !wiki) return;
  if (!(await ask())) return;
  const common = { wiki: wiki.dbname, subject: w.subject, body: w.body, sign: s.sign, summary: w.summary.trim(), skipBlocked: s.skipBlocked, optOutCategories: optOutCategories.value, optOutPage: w.optOutPage.trim() };
  if (method.value === 'extension' && listInfo.value) {
    run.running = true;
    try {
      const r = await post<{ list: string; count: number | null }>('/api/massmessage/deliver', { ...common, list: listInfo.value.title, expectCount: rows.value.length });
      delivered.value = t('Queued by the MassMessage extension for {n} pages. The wiki delivers them over the next minutes.', { n: r.count ?? rows.value.length });
      for (const row of ready.value) Object.assign(row, { state: 'sent', message: t('Queued') });
    } catch (e) {
      error.value = errText(e);
    } finally {
      run.running = false;
    }
    return;
  }
  const todo = [...queue.value];
  Object.assign(run, { running: true, paused: false, stopping: false, done: 0, total: todo.length, current: '' });
  try {
    for (let i = 0; i < todo.length; i++) {
      const row = todo[i];
      if (!(await gate())) break;
      run.current = row.title;
      let saved = false;
      try {
        const r = await post<{ title: string; revid: number | null; skipped: boolean; status: string; nochange?: boolean }>('/api/massmessage/send', { ...common, title: row.title });
        row.title = r.title || row.title;
        if (r.skipped) note(row, 'skipped', t(SKIP_TEXT[r.status] || 'Skipped'));
        else { note(row, 'sent', r.nochange ? t('No change needed') : t('Message posted'), r.revid); saved = !r.nochange; }
      } catch (e) {
        note(row, 'error', errText(e));
      }
      run.done++;
      if (saved && i < todo.length - 1) await wait(s.delay);
    }
  } finally {
    Object.assign(run, { running: false, paused: false, stopping: false, current: '' });
  }
}
</script>

<template>
  <div class="wi-tool wi-massmessage">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs" role="tablist">
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.source === 'list' }" role="tab" :aria-selected="s.source === 'list'" :disabled="run.running" @click="s.source = 'list'"><i class="ti ti-address-book me-1"></i>{{ t('Delivery list') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.source === 'pasted' }" role="tab" :aria-selected="s.source === 'pasted'" :disabled="run.running" @click="s.source = 'pasted'"><i class="ti ti-users me-1"></i>{{ t('Users or pages') }}</button></li>
            </ul>
          </div>
          <div class="card-body">
            <ZField v-if="s.source === 'list'" :label="t('Delivery list page')" :help="t('A MassMessage list page, or a page with {{#target:…}} lines. Kept for this wiki.')">
              <input v-model="w.list" class="form-control" maxlength="255" spellcheck="false" />
            </ZField>
            <template v-else>
              <PageListPicker v-if="target" :wiki="target" @add="addTitles($event)" @replace="addTitles($event, true)" />
              <ZField :label="t('Recipients')" :help="t('One per line. A bare name is a user; a title with a namespace is a page. {n} lines.', { n: pastedLines.length })">
                <textarea v-model="w.pasted" class="form-control wi-mono" rows="6" spellcheck="false"></textarea>
              </ZField>
            </template>
            <label class="form-check"><input v-model="s.skipBlocked" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Leave out blocked users') }}</span></label>
            <ZFold :title="t('Opt-out')" icon="bell-off">
              <ZField :label="t('Opt-out categories')" :help="t('One per line. Pages in these categories are left out. Filled from the wiki when empty. Kept for this wiki.')">
                <textarea v-model="w.optOutCategories" class="form-control wi-mono" rows="2" spellcheck="false"></textarea>
              </ZField>
              <ZField :label="t('Opt-out list page (optional)')" :help="t('Users linked or listed on this page are left out.')">
                <input v-model="w.optOutPage" class="form-control" maxlength="255" spellcheck="false" />
              </ZField>
            </ZFold>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="loading || run.running || !targetWiki || (s.source === 'list' ? !w.list.trim() : !pastedLines.length)" @click="check"><i class="ti ti-list-check me-1"></i>{{ rows.length ? t('Check again') : t('Check recipients') }}</button>
            </div>
            <div v-if="loading" class="progress wi-progress progress-sm" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar progress-bar-indeterminate"></div></div>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-mail me-1"></i>{{ t('Message') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Subject')" :help="t('Becomes the section heading.')">
              <input v-model="w.subject" class="form-control" maxlength="240" />
            </ZField>
            <ZField :label="t('Message')" :help="t('Wikitext. $user is replaced by the user name (page by page only). Kept for this wiki.')">
              <textarea v-model="w.body" class="form-control wi-wikitext" rows="7" spellcheck="false"></textarea>
            </ZField>
            <label class="form-check"><input v-model="s.sign" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Add my signature (~~~~) if the message has none') }}</span></label>
            <ZField :label="t('Edit summary (optional)')">
              <input v-model="w.summary" class="form-control" maxlength="400" />
            </ZField>
            <ZField :label="t('Seconds between edits')"><input v-model="delay" type="number" min="0" max="120" class="form-control" /></ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="!messageReady || !targetWiki" @click="showPreview()"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button>
            </div>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-send me-1"></i>{{ t('Send') }}</h3></div>
          <div class="card-body">
            <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
            <LoginCard v-else-if="!boot.user" :what="t('Log in to send messages.')" />
            <ZField :label="t('How to send')">
              <div class="list-group">
                <label class="list-group-item form-check wi-mm-mode"><input v-model="s.method" class="form-check-input" type="radio" name="wi-mm-method" value="pages" :disabled="run.running" /><span class="form-check-label">{{ t('Page by page, with a pause between edits') }}</span></label>
                <label class="list-group-item form-check wi-mm-mode" :class="{ 'is-off': !canDeliver }">
                  <input v-model="s.method" class="form-check-input" type="radio" name="wi-mm-method" value="extension" :disabled="run.running || !canDeliver" />
                  <span class="form-check-label">{{ t('MassMessage extension (the wiki delivers)') }}
                    <small v-if="deliverWhy" class="d-block wi-hint"><i class="ti ti-lock me-1"></i>{{ deliverWhy }}</small>
                  </span>
                </label>
              </div>
            </ZField>
            <p v-if="stale" class="wi-msg is-warning"><i class="ti ti-refresh-alert"></i><span>{{ t('The recipients changed. Check them again before sending.') }}</span></p>
            <p v-if="!messageReady" class="wi-hint">{{ t('Write the subject and the message first.') }}</p>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!canStart" @click="start"><i class="ti ti-send me-1"></i>{{ t('Send to {n}', { n: sendCount }) }}</button>
              <template v-if="run.running && method === 'pages'">
                <button v-if="!run.paused" type="button" class="btn" @click="pause"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                <button v-else type="button" class="btn btn-primary" @click="resume"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                <button type="button" class="btn btn-outline-danger" :disabled="run.stopping" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
              </template>
            </div>
            <template v-if="run.running && method === 'pages'">
              <div class="progress wi-progress" role="progressbar" :aria-label="t('Progress')" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" :style="{ width: progress + '%' }"></div></div>
              <p class="wi-hint">{{ t('{done} of {total} done', { done: run.done, total: run.total }) }} · {{ run.paused ? t('Paused') : t('Now: {title}', { title: run.current }) }}</p>
            </template>
            <p v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></p>
            <p v-if="delivered" class="wi-msg is-success"><i class="ti ti-circle-check"></i><span>{{ delivered }}</span></p>
          </div>
        </div>

        <div v-if="preview.open" class="card">
          <div class="card-header">
            <h3 class="card-title wi-grow"><i class="ti ti-eye me-1"></i>{{ t('Preview for {name}', { name: preview.row?.title || boot.user?.username || 'Example' }) }}</h3>
            <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Close')" @click="preview.open = false"><i class="ti ti-x"></i></button>
          </div>
          <div class="card-body">
            <p v-if="preview.err" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ preview.err }}</span></p>
            <template v-else>
              <p v-if="preview.html === null" class="wi-hint">{{ t('Loading…') }}</p>
              <div v-else class="wi-preview" v-html="preview.html"></div>
              <ZFold :title="t('Wikitext')" icon="code">
                <pre class="wi-mm-pre">{{ preview.text }}</pre>
              </ZFold>
            </template>
          </div>
        </div>

        <div v-if="rows.length" class="card">
          <div class="card-header wi-mm-head">
            <h3 class="card-title wi-grow"><i class="ti ti-users me-1"></i>{{ t('Recipients') }}</h3>
            <label class="form-check m-0"><input v-model="showSkipped" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Show left-out ({n})', { n: skippedCount }) }}</span></label>
          </div>
          <div v-if="listInfo" class="card-body wi-mm-bar">
            <a v-if="targetWiki" :href="pageUrl(targetWiki, listInfo.title)" target="_blank" rel="noopener"><i class="ti ti-address-book me-1"></i>{{ listInfo.title }}</a>
            <span v-if="listInfo.description" class="wi-hint">{{ listInfo.description }}</span>
          </div>
          <div class="card-body wi-mm-bar">
            <button type="button" class="btn btn-sm" :disabled="run.running || method === 'extension'" @click="setAll(true)">{{ t('Select all') }}</button>
            <button type="button" class="btn btn-sm" :disabled="run.running || method === 'extension'" @click="setAll(false)">{{ t('Select none') }}</button>
            <span class="wi-hint">{{ t('{n} selected', { n: method === 'extension' ? sendCount : queue.length }) }}</span>
          </div>
          <div class="table-responsive wi-mm-table">
            <table class="table card-table table-vcenter">
              <thead><tr><th class="w-1"></th><th>{{ t('Page') }}</th><th>{{ t('Status') }}</th><th class="w-1"></th></tr></thead>
              <tbody>
                <tr v-for="r in shown" :key="r.input + r.title" :class="{ 'is-current': run.current === r.title }">
                  <td><input v-model="r.checked" class="form-check-input" type="checkbox" :disabled="run.running || method === 'extension' || r.state !== 'pending' || r.status !== 'ok'" :aria-label="t('Select')" /></td>
                  <td class="wi-mm-name">
                    <a v-if="targetWiki && r.status !== 'otherwiki'" :href="pageUrl(targetWiki, r.title)" target="_blank" rel="noopener" :class="{ 'text-red': r.isNew }">{{ r.title }}</a>
                    <span v-else>{{ r.title }} <small class="wi-hint">{{ r.site }}</small></span>
                    <small v-if="r.redirectFrom" class="d-block wi-hint"><i class="ti ti-corner-down-right"></i> {{ t('via {title}', { title: r.redirectFrom }) }}</small>
                    <small v-if="r.isNew" class="d-block wi-hint">{{ t('New talk page') }}</small>
                    <small v-if="r.message" class="d-block wi-hint">{{ r.message }}</small>
                  </td>
                  <td>
                    <span v-if="r.state === 'pending'" class="badge" :class="r.status === 'ok' ? 'bg-green-lt' : 'bg-orange-lt'"><i class="ti me-1" :class="STATUS_ICON[r.status]"></i>{{ t(STATUS_LABEL[r.status]) }}</span>
                    <span v-else class="badge" :class="STATE_BADGE[r.state]"><i class="ti me-1" :class="STATE_ICON[r.state]"></i>{{ t(STATE_LABEL[r.state]) }}</span>
                    <a v-if="targetWiki && r.revid" :href="diffUrl(targetWiki, r.revid)" target="_blank" rel="noopener" class="ms-1">{{ t('diff') }}</a>
                  </td>
                  <td><button v-if="r.status === 'ok'" type="button" class="btn btn-sm btn-icon" :disabled="!messageReady" :aria-label="t('Preview')" :title="t('Preview')" @click="showPreview(r)"><i class="ti ti-eye"></i></button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title wi-grow"><i class="ti ti-list-details me-1"></i>{{ t('Log') }}</h3><button type="button" class="btn btn-sm" @click="log = []">{{ t('Clear') }}</button></div>
          <ul class="list-group list-group-flush wi-mm-log">
            <li v-for="e in log" :key="e.id" class="list-group-item">
              <i :class="['ti', e.ok ? 'ti-check text-green' : 'ti-alert-circle text-red']"></i>
              <a v-if="targetWiki" :href="pageUrl(targetWiki, e.title)" target="_blank" rel="noopener" class="wi-mm-name">{{ e.title }}</a>
              <span class="wi-hint wi-grow">{{ e.text }}</span>
              <a v-if="targetWiki && e.revid" :href="diffUrl(targetWiki, e.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <ZModal :open="confirmOpen" :title="t('Send the message?')" :primary="t('Send')" icon="send" @primary="answer(true)" @default="answer(false)" @update:open="(v: boolean) => { if (!v) answer(false); }">
      <p class="m-0">{{ method === 'extension'
        ? t('The MassMessage extension on {wiki} delivers "{subject}" to every page of {list}.', { wiki: target, subject: w.subject, list: listInfo?.title || '' })
        : t('"{subject}" goes to {n} pages on {wiki}, one edit every {s} seconds.', { subject: w.subject, n: queue.length, wiki: target, s: s.delay }) }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-mm-mode { display: flex; gap: .5rem; align-items: flex-start; padding: .5rem .75rem .5rem 2.25rem; margin: 0; cursor: pointer; }
.wi-mm-mode.is-off { cursor: default; }
.wi-mm-head { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.wi-mm-bar { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; padding-top: .5rem; padding-bottom: .5rem; }
.wi-mm-name { overflow-wrap: anywhere; min-width: 0; }
.wi-mm-table { max-height: 560px; overflow-y: auto; }
.wi-mm-pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; font-size: .85rem; }
.wi-mm-log { max-height: 420px; overflow-y: auto; }
.wi-mm-log .list-group-item { display: flex; align-items: center; gap: .5rem; min-width: 0; padding: .4rem .75rem; }
tr.is-current { background: var(--z-brand-soft); }
</style>
