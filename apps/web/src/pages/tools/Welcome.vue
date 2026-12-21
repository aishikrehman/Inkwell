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

type Source = 'log' | 'recent';
type Mode = 'create' | 'append';
type Skip = 'missing' | 'edits' | 'blocked' | 'talk' | 'badword' | 'old' | null;
type State = 'pending' | 'saved' | 'skipped' | 'error';

interface Candidate {
  name: string; registration: string | null; editcount: number; blocked: boolean; missing: boolean; talkExists: boolean; talkTitle: string;
  timestamp: string; action: string; skip: Skip; word?: string;
}
interface Row extends Candidate { checked: boolean; state: State; message: string; revid: number | null }
interface Settings { source: Source; limit: number; days: number; minEdits: number; includeAuto: boolean; skipBlocked: boolean; signature: boolean; mode: Mode; delay: number }
interface WikiSettings { template: string; heading: string; summary: string; badWords: string }

const KEY = 'wi-welcome:settings';
const wikiKey = (w: string) => `wi-welcome:wiki:${w}`;
const DEFAULTS: Settings = { source: 'log', limit: 100, days: 7, minEdits: 1, includeAuto: false, skipBlocked: true, signature: true, mode: 'create', delay: 5 };
const WIKI_DEFAULTS: WikiSettings = { template: '', heading: '', summary: '', badWords: '' };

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
watch(target, (n) => { loadingWiki = true; loadWiki(n); rows.value = []; preview.open = false; loadingWiki = false; });
watch(w, (v) => { if (!loadingWiki && target.value) writeStore(wikiKey(target.value), v); }, { deep: true });

const SKIP_LABEL: Record<Exclude<Skip, null>, string> = {
  missing: 'No such user', edits: 'Too few edits', blocked: 'Blocked', talk: 'Has a talk page', badword: 'Name on the bad-word list', old: 'Registered earlier',
};
const STATE_BADGE: Record<State, string> = { pending: '', saved: 'bg-green-lt', skipped: 'bg-orange-lt', error: 'bg-red-lt' };
const STATE_LABEL: Record<State, string> = { pending: '', saved: 'Welcomed', skipped: 'Skipped', error: 'Error' };

usePrefill();
const rows = ref<Row[]>([]);
const loading = ref(false);
const error = ref('');
const notice = ref('');
const showSkipped = ref(false);
const preview = reactive({ open: false, row: null as Row | null, html: null as string | null, text: '', err: '' });
const run = reactive({ running: false, paused: false, stopping: false, done: 0, total: 0, current: '' });
const confirmOpen = ref(false);
const log = ref<{ id: number; name: string; ok: boolean; text: string; revid: number | null; title: string }[]>([]);
let logId = 1;
let wake: (() => void) | null = null;
let confirmDone: ((ok: boolean) => void) | null = null;

const badWords = computed(() => lines(w.badWords));
const eligible = (r: Row) => !r.missing && !(r.skip === 'talk' && s.mode === 'create') && r.skip !== 'badword' && !(r.blocked && s.skipBlocked);
const shown = computed(() => (showSkipped.value ? rows.value : rows.value.filter((r) => !r.skip || r.state !== 'pending')));
const queue = computed(() => rows.value.filter((r) => r.checked && r.state === 'pending' && eligible(r)));
const hiddenCount = computed(() => rows.value.filter((r) => r.skip && r.state === 'pending').length);
const progress = computed(() => (run.total ? Math.round((run.done / run.total) * 100) : 0));
const canStart = computed(() => !run.running && !!targetWiki.value && !!boot.user && queue.value.length > 0 && !!w.template.trim());
const hasUser = computed(() => /\$username/i.test(w.template));
const num = (key: 'limit' | 'days' | 'minEdits' | 'delay', min: number, max: number) => computed({
  get: () => String(s[key]),
  set: (v: string) => { s[key] = Math.max(min, Math.min(max, Math.floor(Number(v) || 0))); },
});
const limit = num('limit', 1, 500);
const days = num('days', 0, 90);
const minEdits = num('minEdits', 0, 100000);
const delay = num('delay', 0, 120);

watch(() => s.mode, () => {
  for (const r of rows.value) if (r.state === 'pending') r.checked = eligible(r) && (!r.skip || r.skip === 'talk');
});

async function findUsers() {
  const wiki = targetWiki.value;
  if (!wiki) return;
  error.value = '';
  notice.value = '';
  preview.open = false;
  loading.value = true;
  try {
    const r = await post<{ users: Candidate[] }>('/api/welcome/users', {
      wiki: wiki.dbname, source: s.source, limit: s.limit, days: s.days, minEdits: s.minEdits, includeAuto: s.includeAuto,
      skipBlocked: s.skipBlocked, skipTalk: true, badWords: badWords.value,
    });
    rows.value = r.users.map((u) => ({ ...u, checked: !u.skip, state: 'pending', message: '', revid: null }));
    const ok = rows.value.filter((x) => !x.skip).length;
    notice.value = t('{n} users found; {ok} can be welcomed.', { n: rows.value.length, ok });
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

function setAll(v: boolean) {
  for (const r of shown.value) if (r.state === 'pending' && eligible(r)) r.checked = v;
}

async function showPreview(row: Row | null = queue.value[0] || rows.value[0] || null) {
  const wiki = targetWiki.value;
  if (!wiki || !w.template.trim()) return;
  const user = row?.name || boot.user?.username || 'Example';
  preview.open = true;
  preview.row = row;
  preview.html = null;
  preview.err = '';
  try {
    const r = await post<{ title: string; text: string; html: string }>('/api/welcome/preview', { wiki: wiki.dbname, user, template: w.template, heading: w.heading, signature: s.signature });
    preview.html = r.html;
    preview.text = r.text;
  } catch (e) {
    preview.err = errText(e);
    preview.html = '';
  }
}

function note(row: Row, state: State, text: string, revid: number | null = null) {
  Object.assign(row, { state, message: text, revid });
  log.value.unshift({ id: logId++, name: row.name, ok: state !== 'error', text, revid, title: row.talkTitle });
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

async function start() {
  const wiki = targetWiki.value;
  if (!canStart.value || !wiki) return;
  if (!(await ask())) return;
  const todo = [...queue.value];
  Object.assign(run, { running: true, paused: false, stopping: false, done: 0, total: todo.length, current: '' });
  try {
    for (let i = 0; i < todo.length; i++) {
      const row = todo[i];
      if (!(await gate())) break;
      run.current = row.name;
      let saved = false;
      try {
        const r = await post<{ title: string; revid: number | null; skipped: boolean; nochange: boolean }>('/api/welcome/save', {
          wiki: wiki.dbname, user: row.name, template: w.template, heading: w.heading, signature: s.signature, summary: w.summary.trim(), mode: s.mode,
        });
        row.talkTitle = r.title || row.talkTitle;
        if (r.skipped) note(row, 'skipped', t('The talk page already exists'));
        else { note(row, 'saved', r.nochange ? t('No change needed') : t('Welcome posted'), r.revid); row.talkExists = true; saved = !r.nochange; }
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

function contribsUrl(name: string): string {
  return targetWiki.value ? `${targetWiki.value.url}/wiki/Special:Contributions/${encodeURIComponent(name.replace(/ /g, '_'))}` : '#';
}
function shortDate(v: string | null): string {
  return v ? v.slice(0, 10) : '–';
}
</script>

<template>
  <div class="wi-tool wi-welcome">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-user-search me-1"></i>{{ t('Find new users') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Where to look')">
              <select v-model="s.source" class="form-select">
                <option value="log">{{ t('New accounts (user creation log)') }}</option>
                <option value="recent">{{ t('Registered users in recent changes') }}</option>
              </select>
            </ZField>
            <div class="wi-two">
              <ZField :label="t('How many users')"><input v-model="limit" type="number" min="1" max="500" class="form-control" /></ZField>
              <ZField :label="t('From the last days')" :help="t('0 means no limit.')"><input v-model="days" type="number" min="0" max="90" class="form-control" /></ZField>
            </div>
            <ZField :label="t('At least this many edits')"><input v-model="minEdits" type="number" min="0" class="form-control" /></ZField>
            <label class="form-check"><input v-model="s.skipBlocked" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Leave out blocked users') }}</span></label>
            <label v-if="s.source === 'log'" class="form-check"><input v-model="s.includeAuto" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Include accounts created automatically from another wiki') }}</span></label>
            <ZField :label="t('Bad words in user names')" :help="t('One per line. Names containing one are left out. /regex/ works too. Kept for this wiki.')">
              <textarea v-model="w.badWords" class="form-control wi-mono" rows="3" spellcheck="false"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="loading || run.running || !targetWiki" @click="findUsers"><i class="ti ti-search me-1"></i>{{ rows.length ? t('Find again') : t('Find users') }}</button>
            </div>
            <div v-if="loading" class="progress wi-progress progress-sm" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar progress-bar-indeterminate"></div></div>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-message-heart me-1"></i>{{ t('Welcome message') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Message')" :help="t('Wikitext. {{subst:…}} works; $username is replaced by the user name. Kept for this wiki.')">
              <textarea v-model="w.template" class="form-control wi-wikitext" rows="6" spellcheck="false" placeholder="{{subst:Welcome|$username}}"></textarea>
            </ZField>
            <p v-if="w.template && !hasUser" class="wi-hint">{{ t('Tip: $username puts the name of each user in the message.') }}</p>
            <ZField :label="t('Section heading (optional)')">
              <input v-model="w.heading" class="form-control" maxlength="200" />
            </ZField>
            <label class="form-check"><input v-model="s.signature" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Add my signature (~~~~) if the message has none') }}</span></label>
            <ZField :label="t('Edit summary')">
              <input v-model="w.summary" class="form-control" maxlength="400" :placeholder="t('Welcome!')" />
            </ZField>
            <ZField :label="t('Talk pages that already exist')">
              <div class="list-group">
                <label class="list-group-item form-check wi-wc-mode"><input v-model="s.mode" class="form-check-input" type="radio" name="wi-wc-mode" value="create" :disabled="run.running" /><span class="form-check-label">{{ t('Leave them alone (only new talk pages)') }}</span></label>
                <label class="list-group-item form-check wi-wc-mode"><input v-model="s.mode" class="form-check-input" type="radio" name="wi-wc-mode" value="append" :disabled="run.running" /><span class="form-check-label">{{ t('Add the message at the end') }}</span></label>
              </div>
            </ZField>
            <ZField :label="t('Seconds between edits')"><input v-model="delay" type="number" min="0" max="120" class="form-control" /></ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="!w.template.trim() || !targetWiki" @click="showPreview()"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button>
            </div>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-player-play me-1"></i>{{ t('Run') }}</h3></div>
          <div class="card-body">
            <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
            <LoginCard v-else-if="!boot.user" :what="t('Log in to save changes.')" />
            <p v-if="!w.template.trim()" class="wi-hint">{{ t('Write the welcome message first.') }}</p>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!canStart" @click="start"><i class="ti ti-send me-1"></i>{{ t('Welcome {n} users', { n: queue.length }) }}</button>
              <template v-if="run.running">
                <button v-if="!run.paused" type="button" class="btn" @click="pause"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                <button v-else type="button" class="btn btn-primary" @click="resume"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                <button type="button" class="btn btn-outline-danger" :disabled="run.stopping" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
              </template>
            </div>
            <template v-if="run.running">
              <div class="progress wi-progress" role="progressbar" :aria-label="t('Progress')" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" :style="{ width: progress + '%' }"></div></div>
              <p class="wi-hint">{{ t('{done} of {total} done', { done: run.done, total: run.total }) }} · {{ run.paused ? t('Paused') : t('Now: {title}', { title: run.current }) }}</p>
            </template>
            <p v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></p>
          </div>
        </div>

        <div v-if="preview.open" class="card">
          <div class="card-header">
            <h3 class="card-title wi-grow"><i class="ti ti-eye me-1"></i>{{ t('Preview for {name}', { name: preview.row?.name || boot.user?.username || 'Example' }) }}</h3>
            <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Close')" @click="preview.open = false"><i class="ti ti-x"></i></button>
          </div>
          <div class="card-body">
            <p v-if="preview.err" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ preview.err }}</span></p>
            <template v-else>
              <p v-if="preview.html === null" class="wi-hint">{{ t('Loading…') }}</p>
              <div v-else class="wi-preview" v-html="preview.html"></div>
              <ZFold :title="t('Wikitext')" icon="code">
                <pre class="wi-wc-pre">{{ preview.text }}</pre>
              </ZFold>
            </template>
          </div>
        </div>

        <div v-if="rows.length" class="card">
          <div class="card-header wi-wc-head">
            <h3 class="card-title wi-grow"><i class="ti ti-users me-1"></i>{{ t('Users') }}</h3>
            <label class="form-check m-0"><input v-model="showSkipped" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Show left-out users ({n})', { n: hiddenCount }) }}</span></label>
          </div>
          <div class="card-body wi-wc-bar">
            <button type="button" class="btn btn-sm" :disabled="run.running" @click="setAll(true)">{{ t('Select all') }}</button>
            <button type="button" class="btn btn-sm" :disabled="run.running" @click="setAll(false)">{{ t('Select none') }}</button>
            <span class="wi-hint">{{ t('{n} selected', { n: queue.length }) }}</span>
          </div>
          <div class="table-responsive">
            <table class="table card-table table-vcenter">
              <thead><tr><th class="w-1"></th><th>{{ t('User') }}</th><th class="wi-wc-num">{{ t('Edits') }}</th><th class="wi-wc-date">{{ t('Registered') }}</th><th>{{ t('Status') }}</th><th class="w-1"></th></tr></thead>
              <tbody>
                <tr v-for="r in shown" :key="r.name" :class="{ 'is-current': run.current === r.name }">
                  <td><input v-model="r.checked" class="form-check-input" type="checkbox" :disabled="run.running || r.state !== 'pending' || !eligible(r)" :aria-label="t('Select')" /></td>
                  <td class="wi-wc-name">
                    <a :href="contribsUrl(r.name)" target="_blank" rel="noopener">{{ r.name }}</a>
                    <a v-if="targetWiki" :href="pageUrl(targetWiki, r.talkTitle)" target="_blank" rel="noopener" class="ms-1 wi-hint" :class="{ 'text-red': !r.talkExists }" :title="t('Talk page')"><i class="ti ti-message"></i></a>
                    <small v-if="r.message" class="d-block wi-hint">{{ r.message }}</small>
                  </td>
                  <td class="wi-wc-num">{{ r.editcount }}</td>
                  <td class="wi-wc-date">{{ shortDate(r.registration || r.timestamp) }}</td>
                  <td>
                    <span v-if="r.skip" class="badge bg-orange-lt" :title="r.word || ''">{{ t(SKIP_LABEL[r.skip]) }}</span>
                    <span v-else-if="r.state === 'pending'" class="badge bg-green-lt">{{ t('Ready') }}</span>
                    <span v-if="r.state !== 'pending'" class="badge ms-1" :class="STATE_BADGE[r.state]">{{ t(STATE_LABEL[r.state]) }}</span>
                    <a v-if="targetWiki && r.revid" :href="diffUrl(targetWiki, r.revid)" target="_blank" rel="noopener" class="ms-1">{{ t('diff') }}</a>
                  </td>
                  <td><button type="button" class="btn btn-sm btn-icon" :disabled="!w.template.trim()" :aria-label="t('Preview')" :title="t('Preview')" @click="showPreview(r)"><i class="ti ti-eye"></i></button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title wi-grow"><i class="ti ti-list-details me-1"></i>{{ t('Log') }}</h3><button type="button" class="btn btn-sm" @click="log = []">{{ t('Clear') }}</button></div>
          <ul class="list-group list-group-flush wi-wc-log">
            <li v-for="e in log" :key="e.id" class="list-group-item">
              <i :class="['ti', e.ok ? 'ti-check text-green' : 'ti-alert-circle text-red']"></i>
              <a v-if="targetWiki" :href="pageUrl(targetWiki, e.title)" target="_blank" rel="noopener" class="wi-wc-name">{{ e.name }}</a>
              <span class="wi-hint wi-grow">{{ e.text }}</span>
              <a v-if="targetWiki && e.revid" :href="diffUrl(targetWiki, e.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <ZModal :open="confirmOpen" :title="t('Post welcome messages?')" :primary="t('Continue')" @primary="answer(true)" @default="answer(false)" @update:open="(v: boolean) => { if (!v) answer(false); }">
      <p class="m-0">{{ s.mode === 'append' ? t('{n} users on {wiki} get the message; existing talk pages get it at the end.', { n: queue.length, wiki: target }) : t('{n} users on {wiki} get the message on a new talk page.', { n: queue.length, wiki: target }) }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-wc-mode { display: flex; gap: .5rem; align-items: center; padding: .5rem .75rem .5rem 2.25rem; margin: 0; cursor: pointer; }
.wi-wc-head { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.wi-wc-bar { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; padding-top: .5rem; padding-bottom: .5rem; }
.wi-wc-name { overflow-wrap: anywhere; min-width: 0; }
.wi-wc-num, .wi-wc-date { text-align: end; white-space: nowrap; }
.wi-wc-pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; font-size: .85rem; }
.wi-wc-log { max-height: 420px; overflow-y: auto; }
.wi-wc-log .list-group-item { display: flex; align-items: center; gap: .5rem; min-width: 0; padding: .4rem .75rem; }
tr.is-current { background: var(--z-brand-soft); }
@media (max-width: 575.98px) { .wi-wc-date { display: none; } }
</style>
