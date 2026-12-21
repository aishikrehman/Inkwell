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

type Status = 'old' | 'recent' | 'undated' | 'pinned' | 'keep';
type Mode = 'age' | 'hand';
interface Thread { key: string; heading: string; level: number; bytes: number; comments: number; firstTime: number | null; lastTime: number | null; authors: string[]; status: Status }
interface Archive { title: string; key: number; bytes: number }
interface Scan { title: string; revid: number; timestamp: string; bytes: number; threads: Thread[]; archives: Archive[]; defaults: { pattern: string; header: string; linksLabel: string } }
interface PlanEdit { title: string; isNew: boolean; threads: number; bytes: number; diff: string | null; text: string | null }
interface Plan { title: string; revid: number; assignments: { key: string; heading: string; target: string }[]; targets: string[]; skipped: { key: string; reason: string }[]; edits: PlanEdit[]; summary: string }
interface Settings { mode: Mode; days: number; keep: number; minComments: number; localDigits: boolean; maxKB: number }
interface WikiSettings { pattern: string; header: string; linksLabel: string; boxTemplate: string; boxNames: string; counterTemplates: string; pinTemplates: string; unsigned: string }

const KEY = 'wi-archiver:settings';
const wikiKey = (w: string) => `wi-archiver:wiki:${w}`;
const DEFAULTS: Settings = { mode: 'age', days: 90, keep: 4, minComments: 0, localDigits: true, maxKB: 150 };
const WIKI_DEFAULTS: WikiSettings = { pattern: '', header: '', linksLabel: '', boxTemplate: '', boxNames: 'Archives\nArchive box\nTalk header', counterTemplates: 'User:MiszaBot/config', pinTemplates: 'Pin section\nDo not archive until', unsigned: '' };

const stored = readStore<Partial<Settings>>(KEY, {});
const s = reactive<Settings>({ ...DEFAULTS });
for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (stored[k] !== undefined && typeof stored[k] === typeof DEFAULTS[k]) (s as Record<string, unknown>)[k] = stored[k];
watch(s, (v) => writeStore(KEY, v), { deep: true });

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

const STATUS: Record<Status, { label: string; badge: string; icon: string }> = {
  old: { label: 'Old', badge: 'bg-orange-lt', icon: 'clock-hour-4' },
  recent: { label: 'Active', badge: 'bg-green-lt', icon: 'message-circle' },
  undated: { label: 'No date', badge: 'bg-secondary-lt', icon: 'calendar-off' },
  pinned: { label: 'Pinned', badge: 'bg-blue-lt', icon: 'pin' },
  keep: { label: 'Kept', badge: 'bg-secondary-lt', icon: 'lock' },
};
const SKIP: Record<string, string> = { notlevel2: 'Not a level-2 section', pinned: 'Has a do-not-archive template', keep: 'Kept so enough threads stay', undated: 'No date in the thread' };

const prefill = usePrefill();
const page = ref(prefill.title);
const scan = ref<Scan | null>(null);
const picked = ref<Set<string>>(new Set());
const plan = ref<Plan | null>(null);
const summary = ref('');
const busy = ref<'' | 'scan' | 'plan' | 'save'>('');
const error = ref('');
const done = ref<{ title: string; revid: number | null; isNew: boolean }[]>([]);
const confirmOpen = ref(false);

const opts = computed(() => ({
  olderThanDays: s.days, keepAtLeast: s.keep, minComments: s.minComments, localDigits: s.localDigits, maxKB: s.maxKB,
  pattern: w.pattern.trim() || undefined, header: w.header.trim() ? w.header : undefined, linksLabel: w.linksLabel.trim() || undefined,
  boxTemplate: w.boxTemplate.trim() || undefined, boxNames: lines(w.boxNames), counterTemplates: lines(w.counterTemplates),
  pinTemplates: lines(w.pinTemplates), unsigned: lines(w.unsigned),
}));
const dated = computed(() => /\{year\}/.test(w.pattern || scan.value?.defaults.pattern || ''));
const level2 = computed(() => scan.value?.threads.filter((x) => x.level === 2) || []);
const counts = computed(() => {
  const c: Record<Status, number> = { old: 0, recent: 0, undated: 0, pinned: 0, keep: 0 };
  for (const x of level2.value) c[x.status]++;
  return c;
});
const selectable = (x: Thread) => x.level === 2 && x.status !== 'pinned' && !(dated.value && x.lastTime === null);
const canPlan = computed(() => !!scan.value && picked.value.size > 0 && !busy.value);

watch(target, (n) => { loadWiki(n); reset(); });
watch(opts, () => { plan.value = null; }, { deep: true });

function reset() {
  scan.value = null;
  plan.value = null;
  picked.value = new Set();
  done.value = [];
  error.value = '';
}

function pickByAge() {
  picked.value = new Set((scan.value?.threads || []).filter((x) => x.status === 'old').map((x) => x.key));
}
function toggle(x: Thread, on: boolean) {
  const n = new Set(picked.value);
  if (on) n.add(x.key); else n.delete(x.key);
  picked.value = n;
  plan.value = null;
}
function setAll(on: boolean) {
  picked.value = on ? new Set(level2.value.filter(selectable).map((x) => x.key)) : new Set();
  plan.value = null;
}

async function load() {
  const wiki = targetWiki.value;
  if (!wiki || !page.value.trim()) return;
  reset();
  busy.value = 'scan';
  try {
    scan.value = await post<Scan>('/api/archiver/scan', { wiki: wiki.dbname, page: page.value.trim(), options: opts.value });
    page.value = scan.value.title;
    if (s.mode === 'age') pickByAge();
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

watch(() => [s.days, s.keep, s.minComments, s.mode], () => {
  if (scan.value) void rescan();
});
async function rescan() {
  const wiki = targetWiki.value;
  if (!wiki || !scan.value || busy.value) return;
  try {
    const r = await post<Scan>('/api/archiver/scan', { wiki: wiki.dbname, page: scan.value.title, options: opts.value });
    scan.value = r;
    if (s.mode === 'age') pickByAge();
  } catch (e) {
    error.value = errText(e);
  }
}

const body = () => ({
  wiki: targetWiki.value!.dbname, page: scan.value!.title, baseRevid: scan.value!.revid, threads: [...picked.value],
  byAge: s.mode === 'age', options: opts.value, summary: summary.value.trim() || undefined,
});

async function review() {
  if (!canPlan.value || !targetWiki.value) return;
  error.value = '';
  busy.value = 'plan';
  try {
    plan.value = await post<Plan>('/api/archiver/plan', body());
    summary.value = '';
  } catch (e) {
    plan.value = null;
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

async function save() {
  confirmOpen.value = false;
  if (!plan.value || !targetWiki.value) return;
  error.value = '';
  busy.value = 'save';
  try {
    const r = await post<{ saved: { title: string; revid: number | null; isNew: boolean }[] }>('/api/archiver/save', { ...body(), summary: summary.value.trim() || undefined });
    done.value = r.saved;
    plan.value = null;
    const keep = done.value;
    await load();
    done.value = keep;
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = '';
  }
}

const day = (ms: number | null) => (ms === null ? '–' : formatDate(new Date(ms).toISOString()));
const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`;
</script>

<template>
  <div class="wi-tool wi-archiver">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-messages me-1"></i>{{ t('Talk page') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Page')">
              <input v-model="page" class="form-control" :placeholder="t('Talk:Example')" @keydown.enter.prevent="load" />
            </ZField>
            <ZField :label="t('Choose threads')">
              <div class="list-group">
                <label class="list-group-item form-check wi-ar-radio"><input v-model="s.mode" class="form-check-input" type="radio" name="wi-ar-mode" value="age" /><span class="form-check-label">{{ t('By age') }}</span></label>
                <label class="list-group-item form-check wi-ar-radio"><input v-model="s.mode" class="form-check-input" type="radio" name="wi-ar-mode" value="hand" /><span class="form-check-label">{{ t('By hand') }}</span></label>
              </div>
            </ZField>
            <div class="wi-two">
              <ZField :label="t('Older than (days)')" :help="t('A thread is old when its newest signature is older than this.')"><input v-model.number="s.days" type="number" min="0" max="3650" class="form-control" /></ZField>
              <ZField :label="t('Keep at least')" :help="t('This many threads always stay on the page.')"><input v-model.number="s.keep" type="number" min="0" max="100" class="form-control" /></ZField>
            </div>
            <ZField :label="t('Minimum signed comments')" :help="t('Threads with fewer signed comments stay. 0 means no limit.')"><input v-model.number="s.minComments" type="number" min="0" max="50" class="form-control" /></ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!!busy || !targetWiki || !page.trim()" @click="load"><i class="ti ti-download me-1"></i>{{ scan ? t('Load again') : t('Load') }}</button>
            </div>
            <div v-if="busy === 'scan'" class="progress wi-progress progress-sm" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar progress-bar-indeterminate"></div></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-archive me-1"></i>{{ t('Archive pages') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Archive name')" :help="t('{page}/ then {n} for numbered archives, or {year} with {month} or {monthname} for dated ones. Kept for this wiki.')">
              <input v-model="w.pattern" class="form-control wi-mono" :placeholder="scan?.defaults.pattern || '{page}/Archive {n}'" spellcheck="false" />
            </ZField>
            <div v-if="!dated" class="wi-two">
              <ZField :label="t('Largest archive (KB)')"><input v-model.number="s.maxKB" type="number" min="10" max="2000" class="form-control" /></ZField>
              <ZField :label="t('Digits')">
                <label class="form-check mt-2"><input v-model="s.localDigits" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t("Use the wiki's own digits") }}</span></label>
              </ZField>
            </div>
            <ZField :label="t('Archive box template')" :help="t('Added to the talk page header when no archive box is there. Empty: a line of archive links is kept up to date instead.')">
              <input v-model="w.boxTemplate" class="form-control" placeholder="Archives" />
            </ZField>
          </div>
        </div>

        <ZFold :title="t('More settings')" icon="adjustments">
          <ZField :label="t('Header of a new archive page')" :help="t('Wikitext. {page} is the talk page, {prev} the previous archive (the line is left out when there is none). Empty: the default for this wiki.')">
            <textarea v-model="w.header" class="form-control wi-wikitext" rows="3" spellcheck="false" :placeholder="scan?.defaults.header"></textarea>
          </ZField>
          <ZField :label="t('Label before archive links')"><input v-model="w.linksLabel" class="form-control" :placeholder="scan?.defaults.linksLabel" /></ZField>
          <ZField :label="t('Templates that already list archives')" :help="t('One per line. If one is on the page, no box or links are added.')">
            <textarea v-model="w.boxNames" class="form-control wi-mono" rows="3" spellcheck="false"></textarea>
          </ZField>
          <ZField :label="t('Bot settings templates')" :help="t('One per line. Their counter is raised to the newest archive number.')">
            <textarea v-model="w.counterTemplates" class="form-control wi-mono" rows="2" spellcheck="false"></textarea>
          </ZField>
          <ZField :label="t('Do-not-archive templates')" :help="t('One per line. Threads with one stay.')">
            <textarea v-model="w.pinTemplates" class="form-control wi-mono" rows="2" spellcheck="false"></textarea>
          </ZField>
          <ZField :label="t('Unsigned templates')" :help="t('One per line, used to find who wrote a comment.')">
            <textarea v-model="w.unsigned" class="form-control wi-mono" rows="2" spellcheck="false"></textarea>
          </ZField>
        </ZFold>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
        <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>

        <div v-if="done.length" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-circle-check text-green me-1"></i>{{ t('Archived') }}</h3></div>
          <ul class="list-group list-group-flush">
            <li v-for="d in done" :key="d.title" class="list-group-item wi-ar-row">
              <i class="ti ti-check text-green"></i>
              <a v-if="targetWiki" :href="pageUrl(targetWiki, d.title)" target="_blank" rel="noopener" class="wi-grow wi-ar-name">{{ d.title }}</a>
              <span v-if="d.isNew" class="badge bg-blue-lt">{{ t('New page') }}</span>
              <a v-if="targetWiki && d.revid" :href="diffUrl(targetWiki, d.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
            </li>
          </ul>
        </div>

        <div v-if="scan" class="card">
          <div class="card-header wi-ar-head">
            <h3 class="card-title wi-grow"><i class="ti ti-list me-1"></i>{{ t('Threads') }}</h3>
            <span class="badge bg-orange-lt"><i class="ti ti-clock-hour-4 me-1"></i>{{ t('{n} old', { n: counts.old }) }}</span>
            <span class="badge bg-green-lt"><i class="ti ti-message-circle me-1"></i>{{ t('{n} active', { n: counts.recent }) }}</span>
            <span class="badge bg-secondary-lt"><i class="ti ti-archive me-1"></i>{{ t('{n} archives', { n: scan.archives.length }) }}</span>
          </div>
          <div class="card-body wi-ar-bar">
            <a v-if="targetWiki" :href="pageUrl(targetWiki, scan.title)" target="_blank" rel="noopener" class="wi-ar-name">{{ scan.title }}</a>
            <span class="wi-hint">{{ kb(scan.bytes) }}</span>
            <span class="wi-grow"></span>
            <button type="button" class="btn btn-sm" @click="pickByAge">{{ t('Select old') }}</button>
            <button type="button" class="btn btn-sm" @click="setAll(true)">{{ t('Select all') }}</button>
            <button type="button" class="btn btn-sm" @click="setAll(false)">{{ t('Select none') }}</button>
          </div>
          <p v-if="!level2.length" class="card-body wi-hint m-0">{{ t('No threads on this page.') }}</p>
          <div v-else class="table-responsive wi-ar-table">
            <table class="table card-table table-vcenter">
              <thead><tr><th class="w-1"></th><th>{{ t('Thread') }}</th><th class="wi-ar-date">{{ t('Last comment') }}</th><th class="wi-ar-num">{{ t('Comments') }}</th><th>{{ t('Status') }}</th></tr></thead>
              <tbody>
                <tr v-for="x in level2" :key="x.key" :class="{ 'is-picked': picked.has(x.key) }">
                  <td><input class="form-check-input" type="checkbox" :checked="picked.has(x.key)" :disabled="!selectable(x)" :aria-label="t('Select')" @change="toggle(x, ($event.target as HTMLInputElement).checked)" /></td>
                  <td class="wi-ar-name">{{ x.heading }}<small class="d-block wi-hint">{{ kb(x.bytes) }}<template v-if="x.authors.length"> · {{ x.authors.slice(0, 3).join(', ') }}<template v-if="x.authors.length > 3">…</template></template></small></td>
                  <td class="wi-ar-date">{{ day(x.lastTime) }}</td>
                  <td class="wi-ar-num">{{ x.comments }}</td>
                  <td><span class="badge" :class="STATUS[x.status].badge"><i :class="`ti ti-${STATUS[x.status].icon} me-1`"></i>{{ t(STATUS[x.status].label) }}</span></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="card-body">
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!canPlan" @click="review"><i class="ti ti-eye me-1"></i>{{ t('Review {n} threads', { n: picked.size }) }}</button>
            </div>
            <div v-if="busy === 'plan'" class="progress wi-progress progress-sm" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar progress-bar-indeterminate"></div></div>
          </div>
        </div>

        <div v-if="plan" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-git-compare me-1"></i>{{ t('Changes') }}</h3></div>
          <div class="card-body">
            <p class="wi-hint">{{ t('{n} threads go to {pages}.', { n: plan.assignments.length, pages: plan.targets.join(', ') }) }}</p>
            <ul v-if="plan.skipped.length" class="wi-ar-skipped">
              <li v-for="k in plan.skipped" :key="k.key"><i class="ti ti-player-skip-forward text-orange me-1"></i>{{ k.key }} — {{ t(SKIP[k.reason] || k.reason) }}</li>
            </ul>
            <div v-for="e in plan.edits" :key="e.title" class="wi-ar-edit">
              <div class="wi-ar-row">
                <i :class="['ti', e.isNew ? 'ti-file-plus text-blue' : 'ti-file-pencil text-green']"></i>
                <strong class="wi-grow wi-ar-name">{{ e.title }}</strong>
                <span class="badge" :class="e.isNew ? 'bg-blue-lt' : 'bg-green-lt'">{{ e.isNew ? t('New page') : t('Changed') }}</span>
              </div>
              <DiffTable v-if="e.diff" :html="e.diff" />
              <pre v-else-if="e.text" class="wi-ar-pre">{{ e.text }}</pre>
              <p v-else class="wi-hint">{{ t('No diff available.') }}</p>
            </div>
            <ZField :label="t('Edit summary')">
              <input v-model="summary" class="form-control" maxlength="300" :placeholder="plan.summary" />
            </ZField>
            <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!boot.user || !!busy" @click="confirmOpen = true"><i class="ti ti-archive me-1"></i>{{ t('Archive {n} threads', { n: plan.assignments.length }) }}</button>
            </div>
            <div v-if="busy === 'save'" class="progress wi-progress progress-sm" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar progress-bar-indeterminate"></div></div>
          </div>
        </div>
      </div>
    </div>

    <ZModal :open="confirmOpen" :title="t('Archive these threads?')" :primary="t('Archive')" @primary="save" @update:open="(v: boolean) => (confirmOpen = v)">
      <p class="m-0">{{ t('{n} edits on {wiki}: the archive pages first, then the talk page.', { n: plan?.edits.length || 0, wiki: target }) }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-ar-radio { display: flex; gap: .5rem; align-items: center; padding: .5rem .75rem .5rem 2.25rem; margin: 0; cursor: pointer; }
.wi-ar-head { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.wi-ar-bar { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; padding-top: .5rem; padding-bottom: .5rem; }
.wi-ar-row { display: flex; gap: .5rem; align-items: center; min-width: 0; }
.wi-ar-name { overflow-wrap: anywhere; min-width: 0; }
.wi-ar-num, .wi-ar-date { text-align: end; white-space: nowrap; }
.wi-ar-table { max-height: 520px; overflow-y: auto; }
.wi-ar-edit { margin-bottom: 1rem; display: grid; gap: .5rem; }
.wi-ar-pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; font-size: .85rem; max-height: 320px; overflow-y: auto; padding: .75rem; border-radius: 8px; background: var(--z-brand-soft); }
.wi-ar-skipped { list-style: none; padding: 0; margin: 0 0 1rem; display: grid; gap: .25rem; font-size: .875rem; }
tr.is-picked { background: var(--z-brand-soft); }
@media (max-width: 575.98px) { .wi-ar-num { display: none; } }
</style>
