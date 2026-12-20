<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { csv, downloadText } from '@/lib/settings';
import { target, targetWiki, wikiByName } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import ZField from '@/components/z/ZField.vue';
import BatchBar from '@/components/cat/BatchBar.vue';
import { sleep, useBatch } from '@/components/cat/shared';

interface FileRef { title: string; name: string; exists: boolean; shared: boolean; thumb: string | null; url: string | null; mime: string }
interface UsagePage { title: string; ns: number }
interface WikiUsage { wiki: string; host: string; editable: boolean; pages: UsagePage[] }
interface Group extends WikiUsage { open: boolean; picked: Record<string, boolean> }
interface PagePlan { title: string; revid: number | null; text: string; count: number; error?: string }
interface PlanRow extends PagePlan { key: string; wiki: string; host: string; include: boolean; status: '' | 'saved' | 'unchanged' | 'error'; message: string; savedRevid: number | null; diff: string | null; diffOpen: boolean }
interface Settings { delay: number; note: string; onlyContent: boolean }
interface LogLine { id: number; ok: boolean; wiki: string; host: string; title: string; text: string; revid: number | null }

const KEY = 'wi-settings:fileusage';
const s = reactive<Settings>({ delay: 5, note: '', onlyContent: false, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const oldInput = ref('');
const newInput = ref('');
const files = ref<{ old: FileRef; new: FileRef } | null>(null);
const groups = ref<Group[]>([]);
const truncated = ref(false);
const plans = ref<PlanRow[]>([]);
const step = reactive({ checking: false, finding: false, planning: false, done: 0, total: 0 });
const error = ref('');
const understood = ref(false);
const log = ref<LogLine[]>([]);
const batch = useBatch();
let logId = 1;

watch(target, () => { files.value = null; groups.value = []; plans.value = []; });
watch([oldInput, newInput], () => { files.value = null; });

const oldName = computed(() => files.value?.old.name || oldInput.value.trim());
const newName = computed(() => files.value?.new.name || newInput.value.trim());
const busy = computed(() => step.checking || step.finding || step.planning || batch.state.running);
const pickedTotal = computed(() => groups.value.reduce((n, g) => n + (g.editable ? Object.values(g.picked).filter(Boolean).length : 0), 0));
const pickedWikis = computed(() => groups.value.filter((g) => g.editable && Object.values(g.picked).some(Boolean)).length);
const toSave = computed(() => plans.value.filter((p) => p.include && p.count > 0 && !p.error && p.status !== 'saved' && p.status !== 'unchanged'));
const saveWikis = computed(() => new Set(toSave.value.map((p) => p.wiki)).size);
const needsAck = computed(() => saveWikis.value > 1 || toSave.value.length > 25);
const planStats = computed(() => ({
  change: plans.value.filter((p) => p.count > 0 && !p.error).length,
  none: plans.value.filter((p) => !p.count && !p.error).length,
  errors: plans.value.filter((p) => !!p.error).length,
}));
const warnings = computed(() => {
  const out: string[] = [];
  const f = files.value;
  if (!f) return out;
  if (!f.old.exists) out.push(t('The old file was not found on this wiki.'));
  if (!f.new.exists) out.push(t('The new file was not found on this wiki. Pages would show a red link.'));
  if (f.old.exists && f.new.exists && !f.new.shared && target.value !== 'commonswiki' && f.old.shared) out.push(t('The new file is local to this wiki, so other wikis cannot show it.'));
  return out;
});

function urlOf(wiki: string, host: string, title: string): string {
  const base = wikiByName(wiki)?.url || `https://${host}`;
  return `${base}/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%3A/gi, ':').replace(/%2F/gi, '/')}`;
}
function diffOf(wiki: string, host: string, revid: number): string {
  return `${wikiByName(wiki)?.url || `https://${host}`}/w/index.php?diff=${revid}`;
}

async function check() {
  if (!target.value || !oldInput.value.trim() || !newInput.value.trim() || busy.value) return;
  step.checking = true;
  error.value = '';
  try {
    files.value = await post<{ old: FileRef; new: FileRef }>('/api/fileusage/files', { wiki: target.value, old: oldInput.value.trim(), new: newInput.value.trim() });
  } catch (e) {
    error.value = errText(e);
  } finally {
    step.checking = false;
  }
}

async function find() {
  if (!target.value || busy.value) return;
  if (!files.value) await check();
  if (!files.value?.old.exists) return;
  step.finding = true;
  error.value = '';
  plans.value = [];
  try {
    const r = await post<{ wikis: WikiUsage[]; total: number; truncated: boolean }>('/api/fileusage/usage', { wiki: target.value, file: oldName.value });
    truncated.value = r.truncated;
    groups.value = r.wikis.map((w) => ({ ...w, open: r.wikis.length <= 3, picked: Object.fromEntries(w.pages.map((p) => [p.title, w.editable && (!s.onlyContent || p.ns === 0)])) }));
  } catch (e) {
    error.value = errText(e);
  } finally {
    step.finding = false;
  }
}

function pickGroup(g: Group, v: boolean) {
  for (const p of g.pages) g.picked[p.title] = v && (!s.onlyContent || p.ns === 0);
}
function pickAll(v: boolean) {
  for (const g of groups.value) if (g.editable) pickGroup(g, v);
}
const groupCount = (g: Group) => Object.values(g.picked).filter(Boolean).length;

async function review() {
  if (busy.value || !pickedTotal.value) return;
  const jobs = groups.value.filter((g) => g.editable).map((g) => ({ g, titles: g.pages.filter((p) => g.picked[p.title]).map((p) => p.title) })).filter((j) => j.titles.length);
  plans.value = [];
  understood.value = false;
  error.value = '';
  Object.assign(step, { planning: true, done: 0, total: pickedTotal.value });
  try {
    for (const { g, titles } of jobs) {
      for (let i = 0; i < titles.length; i += 50) {
        const part = titles.slice(i, i + 50);
        try {
          const r = await post<{ plans: PagePlan[] }>('/api/fileusage/plan', { wiki: g.wiki, titles: part, old: oldName.value, new: newName.value });
          plans.value.push(...r.plans.map((p): PlanRow => ({ ...p, key: `${g.wiki}|${p.title}`, wiki: g.wiki, host: g.host, include: p.count > 0 && !p.error, status: '', message: '', savedRevid: null, diff: null, diffOpen: false })));
        } catch (e) {
          const msg = errText(e);
          plans.value.push(...part.map((title): PlanRow => ({ title, revid: null, text: '', count: 0, error: msg, key: `${g.wiki}|${title}`, wiki: g.wiki, host: g.host, include: false, status: '', message: '', savedRevid: null, diff: null, diffOpen: false })));
        }
        step.done += part.length;
      }
    }
  } finally {
    step.planning = false;
  }
}

async function toggleDiff(p: PlanRow) {
  p.diffOpen = !p.diffOpen;
  if (!p.diffOpen || p.diff !== null) return;
  try {
    p.diff = (await post<{ html: string }>('/api/diff', { wiki: p.wiki, title: p.title, text: p.text })).html;
  } catch (e) {
    p.diff = '';
    p.message = errText(e);
  }
}

function setInclude(v: boolean) {
  for (const p of plans.value) if (p.count > 0 && !p.error && p.status !== 'saved') p.include = v;
}

async function save() {
  if (busy.value || !boot.user || !toSave.value.length || (needsAck.value && !understood.value)) return;
  const todo = [...toSave.value];
  batch.begin(todo.length);
  for (const [i, p] of todo.entries()) {
    if (!(await batch.gate())) break;
    batch.step(`${p.wiki}: ${p.title}`);
    try {
      const r = await post<{ title: string; revid: number | null; nochange: boolean; count: number; changedSince: boolean }>('/api/fileusage/save', {
        wiki: p.wiki, title: p.title, old: oldName.value, new: newName.value, baseRevid: p.revid, note: s.note || undefined,
      });
      p.status = r.nochange ? 'unchanged' : 'saved';
      p.savedRevid = r.revid;
      p.message = r.changedSince ? t('The page had changed since the review; the replacement was made on the newest version.') : '';
      batch.count(r.nochange ? 'unchanged' : 'saved');
      log.value.unshift({ id: logId++, ok: true, wiki: p.wiki, host: p.host, title: r.title, text: r.nochange ? t('No change needed') : t('{n} replaced', { n: r.count }), revid: r.revid });
    } catch (e) {
      p.status = 'error';
      p.message = errText(e);
      batch.count('error');
      log.value.unshift({ id: logId++, ok: false, wiki: p.wiki, host: p.host, title: p.title, text: p.message, revid: null });
    }
    batch.advance();
    if (i < todo.length - 1 && !batch.state.stopping) await sleep(Math.max(0, s.delay) * 1000);
  }
  batch.end();
}

function exportUsage() {
  const rows = [['wiki', 'title', 'namespace'], ...groups.value.flatMap((g) => g.pages.map((p) => [g.wiki, p.title, p.ns]))];
  downloadText('file-usage.csv', csv(rows), 'text/csv');
}

function swap() {
  [oldInput.value, newInput.value] = [newInput.value, oldInput.value];
}
</script>

<template>
  <div class="wi-tool wi-fileusage">
    <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose the wiki where the files are (Commons or a local wiki) as the target wiki.') }}</span></p>
    <div class="wi-split">
      <div class="wi-main">
        <div class="card" data-wm="blue">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-photo-search me-2"></i>{{ t('Files') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Old file name')" :help="t('The file to replace, with or without the File: prefix')">
              <input v-model="oldInput" class="form-control" spellcheck="false" @keydown.enter="check" />
            </ZField>
            <div class="wi-fu-swap"><button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="busy" @click="swap"><i class="ti ti-arrows-up-down me-1"></i>{{ t('Swap') }}</button></div>
            <ZField :label="t('New file name')">
              <input v-model="newInput" class="form-control" spellcheck="false" @keydown.enter="check" />
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="!targetWiki || !oldInput.trim() || !newInput.trim() || busy" @click="check"><i class="ti ti-checks me-1"></i>{{ t('Check files') }}</button>
              <button type="button" class="btn btn-primary" :disabled="!targetWiki || !oldInput.trim() || !newInput.trim() || busy" @click="find"><i class="ti ti-world-search me-1"></i>{{ t('Find usage on all wikis') }}</button>
            </div>
            <div v-if="step.checking || step.finding" class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar progress-bar-indeterminate"></div></div>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
            <div v-if="files" class="wi-fu-files">
              <div v-for="(f, k) in { old: files.old, new: files.new }" :key="k" class="wi-fu-file" :data-wm="k === 'old' ? 'red' : 'green'">
                <img v-if="f.thumb" :src="f.thumb" :alt="f.name" loading="lazy" />
                <div v-else class="wi-fu-nothumb"><i class="ti ti-photo-off"></i></div>
                <div class="wi-grow">
                  <div class="wi-hint">{{ k === 'old' ? t('Old') : t('New') }}</div>
                  <a v-if="f.url" :href="f.url" target="_blank" rel="noopener"><strong>{{ f.name }}</strong></a>
                  <strong v-else>{{ f.name }}</strong>
                  <div class="wi-hint">
                    <span v-if="!f.exists" class="badge bg-red-lt">{{ t('Not found') }}</span>
                    <template v-else>{{ f.mime }} · {{ f.shared ? t('from Commons') : t('on this wiki') }}</template>
                  </div>
                </div>
              </div>
            </div>
            <p v-for="w in warnings" :key="w" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ w }}</span></p>
          </div>
        </div>

        <div class="card" data-wm="green">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-2"></i>{{ t('Options') }}</h3></div>
          <div class="card-body">
            <label class="form-check"><input v-model="s.onlyContent" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Pick only articles (main namespace) at first') }}</span></label>
            <div class="wi-two">
              <ZField :label="t('Seconds between edits')"><input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" /></ZField>
              <ZField :label="t('Note added to the summary')"><input v-model="s.note" class="form-control" maxlength="200" /></ZField>
            </div>
            <p class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('Editing pages on many wikis needs care: each community has its own rules about bot-like edits. Check a few diffs on every wiki first, keep a delay, and only replace a file with a true equivalent.') }}</span></p>
          </div>
        </div>
      </div>

      <div class="wi-side">
        <div v-if="groups.length" class="card" data-wm="red">
          <div class="card-header d-flex flex-wrap align-items-center gap-2">
            <h3 class="card-title m-0 wi-grow"><i class="ti ti-world me-2"></i>{{ t('Usage') }}</h3>
            <span class="badge">{{ t('{n} wikis', { n: groups.length }) }}</span>
            <span class="badge bg-blue-lt">{{ t('{n} picked', { n: pickedTotal }) }}</span>
            <button type="button" class="btn btn-sm" @click="exportUsage"><i class="ti ti-download me-1"></i>CSV</button>
          </div>
          <div class="card-body">
            <p v-if="truncated" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('The file is used on very many pages; only the first 5,000 are listed.') }}</span></p>
            <div class="wi-actions wi-flush-top">
              <button type="button" class="btn btn-sm" :disabled="busy" @click="pickAll(true)">{{ t('Pick all') }}</button>
              <button type="button" class="btn btn-sm" :disabled="busy" @click="pickAll(false)">{{ t('Pick none') }}</button>
            </div>
            <div class="wi-fu-groups">
              <div v-for="g in groups" :key="g.wiki" class="wi-fu-group">
                <div class="wi-fu-ghead">
                  <input class="form-check-input" type="checkbox" :checked="groupCount(g) === g.pages.length" :indeterminate.prop="groupCount(g) > 0 && groupCount(g) < g.pages.length" :disabled="!g.editable || busy" :aria-label="g.wiki" @change="pickGroup(g, ($event.target as HTMLInputElement).checked)" />
                  <button type="button" class="btn btn-link p-0 wi-grow text-start" :aria-expanded="g.open" @click="g.open = !g.open">
                    <i class="ti" :class="g.open ? 'ti-chevron-down' : 'ti-chevron-right'"></i>
                    <strong>{{ g.host }}</strong> <span class="wi-hint">{{ g.wiki }}</span>
                  </button>
                  <span class="badge">{{ groupCount(g) }}/{{ g.pages.length }}</span>
                </div>
                <p v-if="!g.editable" class="wi-hint">{{ t('Pages here are not wikitext; change them by hand.') }}</p>
                <ul v-if="g.open" class="wi-fu-pages">
                  <li v-for="p in g.pages" :key="p.title">
                    <label class="form-check m-0">
                      <input v-model="g.picked[p.title]" class="form-check-input" type="checkbox" :disabled="!g.editable || busy" />
                      <span class="form-check-label"><a :href="urlOf(g.wiki, g.host, p.title)" target="_blank" rel="noopener">{{ p.title }}</a></span>
                    </label>
                  </li>
                </ul>
              </div>
            </div>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="busy || !pickedTotal" @click="review"><i class="ti ti-eye me-1"></i>{{ t('Review changes on {n} pages ({w} wikis)', { n: pickedTotal, w: pickedWikis }) }}</button>
            </div>
            <div v-if="step.planning" class="progress progress-sm wi-progress" :aria-label="t('Loading…')"><div class="progress-bar" :style="{ width: (step.total ? (step.done / step.total) * 100 : 0) + '%' }"></div></div>
          </div>
        </div>

        <div v-if="plans.length" class="card">
          <div class="card-header d-flex flex-wrap align-items-center gap-2">
            <h3 class="card-title m-0 wi-grow"><i class="ti ti-list-check me-2"></i>{{ t('Review') }}</h3>
            <span class="badge bg-green-lt">{{ t('{n} to change', { n: planStats.change }) }}</span>
            <span v-if="planStats.none" class="badge">{{ t('{n} not found in the text', { n: planStats.none }) }}</span>
            <span v-if="planStats.errors" class="badge bg-red-lt">{{ t('{n} with problems', { n: planStats.errors }) }}</span>
          </div>
          <div class="card-body">
            <p v-if="planStats.none" class="wi-hint">{{ t('Some pages use the file through a template or another way the tool cannot change; edit those by hand.') }}</p>
            <div class="wi-actions wi-flush-top">
              <button type="button" class="btn btn-sm" :disabled="batch.state.running" @click="setInclude(true)">{{ t('Include all') }}</button>
              <button type="button" class="btn btn-sm" :disabled="batch.state.running" @click="setInclude(false)">{{ t('Include none') }}</button>
            </div>
            <div class="wi-fu-table">
              <table class="table card-table wi-fu-plan">
                <thead><tr><th class="wi-fu-c">{{ t('Save') }}</th><th>{{ t('Page') }}</th><th>{{ t('Changes') }}</th><th></th></tr></thead>
                <tbody>
                  <template v-for="p in plans" :key="p.key">
                    <tr :class="{ 'is-muted': !p.count }">
                      <td class="wi-fu-c"><input v-if="p.count && !p.error" v-model="p.include" class="form-check-input" type="checkbox" :disabled="batch.state.running || p.status === 'saved'" :aria-label="t('Save')" /></td>
                      <td>
                        <span class="wi-hint">{{ p.host }}</span><br />
                        <a :href="urlOf(p.wiki, p.host, p.title)" target="_blank" rel="noopener">{{ p.title }}</a>
                        <div v-if="p.status === 'saved'" class="wi-hint"><i class="ti ti-circle-check text-green"></i> <a v-if="p.savedRevid" :href="diffOf(p.wiki, p.host, p.savedRevid)" target="_blank" rel="noopener">{{ t('Saved') }}</a><template v-else>{{ t('Saved') }}</template></div>
                        <div v-else-if="p.status === 'unchanged'" class="wi-hint">{{ t('No change needed') }}</div>
                        <div v-if="p.message" class="wi-hint" :class="{ 'text-red': p.status === 'error' }">{{ p.message }}</div>
                      </td>
                      <td>
                        <span v-if="p.error === 'missing'" class="wi-hint">{{ t('The page does not exist') }}</span>
                        <span v-else-if="p.error" class="wi-hint text-red">{{ p.error }}</span>
                        <span v-else-if="!p.count" class="wi-hint">{{ t('Not found in the text') }}</span>
                        <span v-else>{{ t('{n} replaced', { n: p.count }) }}</span>
                      </td>
                      <td><button v-if="p.count" type="button" class="btn btn-sm btn-ghost-secondary" :aria-expanded="p.diffOpen" @click="toggleDiff(p)"><i class="ti ti-arrows-diff me-1"></i>{{ t('Diff') }}</button></td>
                    </tr>
                    <tr v-if="p.diffOpen">
                      <td colspan="4" class="pt-0">
                        <p v-if="p.diff === null" class="wi-hint">{{ t('Loading…') }}</p>
                        <DiffTable v-else-if="p.diff" :html="p.diff" inline />
                        <p v-else class="wi-hint">{{ t('No difference') }}</p>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
            <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
            <template v-else>
              <label v-if="needsAck" class="form-check wi-fu-ack">
                <input v-model="understood" class="form-check-input" type="checkbox" />
                <span class="form-check-label">{{ t('I checked the diffs and will edit {n} pages on {w} wikis with my own account.', { n: toSave.length, w: saveWikis }) }}</span>
              </label>
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="busy || !toSave.length || (needsAck && !understood)" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} pages', { n: toSave.length }) }}</button>
                <span class="wi-hint">{{ t('{s} s between edits', { s: s.delay }) }}</span>
              </div>
            </template>
            <BatchBar :batch="batch" />
          </div>
        </div>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-2"></i>{{ t('Log') }}</h3></div>
          <ul class="list-group list-group-flush wi-fu-log">
            <li v-for="l in log" :key="l.id" class="list-group-item">
              <i :class="l.ok ? 'ti ti-circle-check text-green' : 'ti ti-alert-circle text-red'"></i>
              <span class="wi-grow">
                <span class="wi-hint">{{ l.host }} · </span>
                <a :href="urlOf(l.wiki, l.host, l.title)" target="_blank" rel="noopener">{{ l.title }}</a>
                <span class="wi-hint"> · {{ l.text }}</span>
              </span>
              <a v-if="l.revid" :href="diffOf(l.wiki, l.host, l.revid)" target="_blank" rel="noopener" class="wi-hint">{{ t('diff') }}</a>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-fileusage .card[data-wm] { border-top: 3px solid var(--wm); }
.wi-fu-swap { display: flex; justify-content: center; margin: -.25rem 0; }
.wi-fu-files { display: grid; grid-template-columns: minmax(0, 1fr); gap: .5rem; margin-top: .75rem; }
.wi-fu-file { display: flex; gap: .75rem; align-items: center; border: 1px solid var(--z-border); border-inline-start: 3px solid var(--wm); border-radius: 6px; padding: .5rem; overflow-wrap: anywhere; }
.wi-fu-file img, .wi-fu-nothumb { width: 64px; height: 64px; object-fit: contain; flex: none; display: flex; align-items: center; justify-content: center; color: var(--z-fg-muted); font-size: 1.5rem; }
.wi-fu-groups { display: flex; flex-direction: column; gap: .5rem; max-height: 560px; overflow-y: auto; }
.wi-fu-group { border: 1px solid var(--z-border); border-radius: 6px; padding: .5rem .75rem; }
.wi-fu-ghead { display: flex; align-items: center; gap: .5rem; overflow-wrap: anywhere; }
.wi-fu-ghead .btn-link { color: inherit; text-decoration: none; }
.wi-fu-pages { list-style: none; margin: .5rem 0 0; padding-inline-start: 1.5rem; font-size: .875rem; columns: 2 16rem; }
.wi-fu-pages li { break-inside: avoid; overflow-wrap: anywhere; }
.wi-fu-table { overflow-x: auto; max-height: 640px; overflow-y: auto; }
.wi-fu-plan { font-size: .875rem; }
.wi-fu-plan td { vertical-align: top; overflow-wrap: anywhere; }
.wi-fu-plan tr.is-muted td { color: var(--z-fg-muted); }
.wi-fu-c { width: 2.5rem; }
.wi-fu-ack { margin-top: .75rem; }
.wi-fu-log .list-group-item { display: flex; align-items: flex-start; gap: .5rem; font-size: .875rem; overflow-wrap: anywhere; }
@media (min-width: 576px) { .wi-fu-files { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
