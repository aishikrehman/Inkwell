<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { lines, readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import DiffTable from '@/components/DiffTable.vue';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import TagSetEditor from '@/components/tagger/TagSetEditor.vue';
import { emptySet, loadSet, storeSet, useRun, type CheckResult, type Saved, type TagSet } from '@/components/tagger/tags';

interface Settings { add: string[]; remove: string[]; date: string; group: boolean; review: boolean; delay: number; note: string; removeDone: boolean }
interface Item { title: string; on: boolean }
interface LogLine { id: number; type: 'success' | 'info' | 'error'; title: string; message: string; revid: number | null }
type Decision = 'save' | 'skip' | 'stop';

const KEY = 'wi-settings:tagger';
const defaults: Settings = { add: [], remove: [], date: '', group: true, review: true, delay: 5, note: '', removeDone: true };
const stored = readStore<Partial<Settings>>(KEY, {});
const s = reactive<Settings>({ ...defaults, ...stored });
if (!Array.isArray(s.add)) s.add = [];
if (!Array.isArray(s.remove)) s.remove = [];
watch(s, (v) => writeStore(KEY, v), { deep: true });

const set = ref<TagSet>(emptySet());
let loadingSet = false;
watch(targetWiki, (w) => {
  loadingSet = true;
  set.value = w ? loadSet(w.dbname) : emptySet();
  loadingSet = false;
}, { immediate: true });
watch(set, (v) => { if (!loadingSet && targetWiki.value) storeSet(targetWiki.value.dbname, v); }, { deep: true });

const keys = computed(() => new Set(set.value.tags.map((x) => x.key)));
const addKeys = computed(() => s.add.filter((k) => keys.value.has(k)));
const removeKeys = computed(() => s.remove.filter((k) => keys.value.has(k)));
const nameOf = (key: string | null) => set.value.tags.find((x) => x.key === key)?.label || '';

function toggle(list: 'add' | 'remove', key: string, on: boolean) {
  const other = list === 'add' ? 'remove' : 'add';
  s[list] = on ? [...new Set([...s[list], key])] : s[list].filter((k) => k !== key);
  if (on) s[other] = s[other].filter((k) => k !== key);
}

const items = ref<Item[]>([]);
const paste = ref('');
const one = ref('');
const chosen = computed(() => items.value.filter((i) => i.on));
function addTitles(list: string[], replace = false) {
  if (replace) items.value = [];
  const have = new Set(items.value.map((i) => i.title));
  for (const title of list) if (!have.has(title)) { items.value.push({ title, on: true }); have.add(title); }
}
function addPasted() {
  addTitles(lines(paste.value));
  paste.value = '';
}

const log = ref<LogLine[]>([]);
let logId = 1;
const note = (type: LogLine['type'], title: string, message: string, revid: number | null = null) => log.value.unshift({ id: logId++, type, title, message, revid });

const checking = ref(false);
const checkError = ref('');
const checked = ref<CheckResult | null>(null);
watch(targetWiki, () => { checked.value = null; checkError.value = ''; });
const pending = ref<CheckResult | null>(null);
let decide: ((d: Decision) => void) | null = null;
const run = useRun();
const saving = ref(false);

const ready = computed(() => !!targetWiki.value && set.value.tags.length > 0);
const hasOps = computed(() => addKeys.value.length + removeKeys.value.length > 0);
const canRun = computed(() => ready.value && hasOps.value && !!boot.user && chosen.value.length > 0 && !run.state.running);

function payload(title: string, withDiff = true) {
  return { wiki: target.value, title, set: set.value, add: addKeys.value, remove: removeKeys.value, date: s.date, group: s.group, diff: withDiff };
}

async function checkOne() {
  const title = one.value.trim();
  if (!title || !ready.value) return;
  checking.value = true;
  checkError.value = '';
  checked.value = null;
  try {
    checked.value = await post<CheckResult>('/api/tagger/check', payload(title));
  } catch (e) {
    checkError.value = errText(e);
  } finally {
    checking.value = false;
  }
}

async function save(r: CheckResult): Promise<Saved> {
  return post<Saved>('/api/tagger/save', { wiki: target.value, title: r.title, text: r.text, baseRevid: r.revid, added: r.added, removed: r.removed, note: s.note });
}

async function saveChecked() {
  const r = checked.value;
  if (!r || !boot.user) return;
  saving.value = true;
  try {
    const out = await save(r);
    note(out.nochange ? 'info' : 'success', out.title, out.nochange ? t('No change needed') : summaryOf(r), out.revid);
    checked.value = null;
  } catch (e) {
    checkError.value = errText(e);
  } finally {
    saving.value = false;
  }
}

function summaryOf(r: Pick<CheckResult, 'added' | 'removed'>): string {
  return [r.added.length ? `+${r.added.join(', ')}` : '', r.removed.length ? `−${r.removed.join(', ')}` : ''].filter(Boolean).join(' · ');
}

function choose(d: Decision) {
  const f = decide;
  decide = null;
  if (f) f(d);
}

async function start() {
  if (!canRun.value) return;
  const todo = [...chosen.value];
  run.begin(todo.length);
  for (const [i, item] of todo.entries()) {
    if (!(await run.gate())) break;
    run.step(item.title);
    let finished = false;
    try {
      const r = await post<CheckResult>('/api/tagger/check', payload(item.title, s.review));
      if (r.text === r.oldText) {
        note('info', r.title, r.skipped.length ? t('Nothing to change: the tags are already there or missing.') : t('No change needed'));
        run.count('unchanged');
        finished = true;
      } else {
        let d: Decision = 'save';
        if (s.review) {
          pending.value = r;
          d = await new Promise<Decision>((res) => { decide = res; });
          pending.value = null;
        }
        if (d === 'stop') { run.stop(); break; }
        if (d === 'skip') {
          note('info', r.title, t('Skipped'));
          run.count('skipped');
        } else {
          const out = await save(r);
          note(out.nochange ? 'info' : 'success', out.title, out.nochange ? t('No change needed') : summaryOf(r), out.revid);
          run.count(out.nochange ? 'unchanged' : 'saved');
          finished = true;
          if (i < todo.length - 1) await run.wait(s.delay * 1000);
        }
      }
    } catch (e) {
      note('error', item.title, errText(e));
      run.count('error');
    }
    run.advance();
    if (finished && s.removeDone) items.value = items.value.filter((x) => x !== item);
  }
  pending.value = null;
  decide = null;
  run.end();
}

function stop() {
  run.stop();
  choose('stop');
}

const delayText = computed({
  get: () => String(s.delay),
  set: (v: string) => { s.delay = Math.max(0, Math.min(120, Number(v) || 0)); },
});
</script>

<template>
  <div class="wi-tool wi-tagger">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <ZFold :title="t('Tag set for this wiki')" :description="set.tags.length ? t('{n} templates', { n: set.tags.length }) : t('Not set up yet')" icon="tags" :model-value="!set.tags.length">
          <TagSetEditor v-model="set" :wiki="target" :disabled="run.state.running" />
        </ZFold>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-tag me-1"></i>{{ t('Tags to add or remove') }}</h3></div>
          <div class="card-body">
            <p v-if="!set.tags.length" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Set up the tag set first.') }}</span></p>
            <div v-else class="table-responsive wi-tagger-ops">
              <table class="table card-table table-vcenter">
                <thead><tr><th>{{ t('Tag') }}</th><th class="w-1">{{ t('Add') }}</th><th class="w-1">{{ t('Remove') }}</th></tr></thead>
                <tbody>
                  <tr v-for="tag in set.tags" :key="tag.key">
                    <td><span>{{ tag.label }}</span> <code class="wi-hint">{{ tag.name }}</code></td>
                    <td><input class="form-check-input" type="checkbox" :aria-label="t('Add')" :checked="s.add.includes(tag.key)" :disabled="run.state.running" @change="toggle('add', tag.key, ($event.target as HTMLInputElement).checked)" /></td>
                    <td><input class="form-check-input" type="checkbox" :aria-label="t('Remove')" :checked="s.remove.includes(tag.key)" :disabled="run.state.running" @change="toggle('remove', tag.key, ($event.target as HTMLInputElement).checked)" /></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="wi-grid-2">
              <ZField :label="t('Date')" :help="t('Optional. Written into dated tags as it is, for example the month and year.')">
                <input v-model="s.date" class="form-control" :disabled="run.state.running" />
              </ZField>
              <ZField :label="t('Edit summary note')" :help="t('Optional, added after the summary.')">
                <input v-model="s.note" class="form-control" maxlength="200" :disabled="run.state.running" />
              </ZField>
            </div>
            <label class="form-check"><input v-model="s.group" class="form-check-input" type="checkbox" :disabled="run.state.running || !set.multiple" /><span class="form-check-label">{{ t('Group two or more tags in the multiple issues template') }}</span></label>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-file-text me-1"></i>{{ t('Pages') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Check one page')">
              <div class="wi-tagger-row">
                <input v-model="one" class="form-control" :placeholder="t('Page title')" @keydown.enter.prevent="checkOne" />
                <button type="button" class="btn" :disabled="!one.trim() || !ready || checking" @click="checkOne"><i class="ti ti-search me-1"></i>{{ checking ? t('Checking…') : t('Check') }}</button>
              </div>
            </ZField>
            <PageListPicker :wiki="target" @add="addTitles($event)" @replace="addTitles($event, true)" />
            <ZField :label="t('Or paste titles')">
              <textarea v-model="paste" class="form-control" rows="3" spellcheck="false"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn" :disabled="!paste.trim()" @click="addPasted"><i class="ti ti-plus me-1"></i>{{ t('Add to the list') }}</button>
              <button type="button" class="btn btn-ghost-danger" :disabled="!items.length || run.state.running" @click="items = []"><i class="ti ti-trash me-1"></i>{{ t('Clear') }}</button>
            </div>
            <div v-if="items.length" class="wi-tagger-list">
              <label v-for="i in items" :key="i.title" class="form-check"><input v-model="i.on" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ i.title }}</span></label>
            </div>
            <div class="wi-grid-2">
              <ZField :label="t('Delay between edits (seconds)')">
                <input v-model="delayText" type="number" min="0" max="120" class="form-control" />
              </ZField>
            </div>
            <label class="form-check"><input v-model="s.review" class="form-check-input" type="checkbox" :disabled="run.state.running" /><span class="form-check-label">{{ t('Review every change before saving') }}</span></label>
            <label class="form-check"><input v-model="s.removeDone" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Remove finished pages from the list') }}</span></label>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!canRun" @click="start"><i class="ti ti-player-play me-1"></i>{{ t('Run on {n} pages', { n: chosen.length }) }}</button>
            </div>
            <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>
            <LoginCard v-else-if="!boot.user" :what="t('Log in to save changes.')" />
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div v-if="run.state.running || run.state.total" class="card">
          <div class="card-body">
            <div class="progress wi-progress" role="progressbar" :aria-label="t('Progress')" :aria-valuenow="run.progress.value" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" :style="{ width: run.progress.value + '%' }"></div></div>
            <div class="wi-actions">
              <span class="wi-hint">{{ t('{done} of {total} done', { done: run.state.done, total: run.state.total }) }}</span>
              <span class="wi-hint">{{ t('Saved: {saved} · No change: {unchanged} · Skipped: {skipped} · Errors: {error}', { saved: run.state.saved, unchanged: run.state.unchanged, skipped: run.state.skipped, error: run.state.error }) }}</span>
              <template v-if="run.state.running">
                <button v-if="!run.state.paused" type="button" class="btn btn-sm" :disabled="run.state.stopping" @click="run.pause()"><i class="ti ti-player-pause me-1"></i>{{ t('Pause') }}</button>
                <button v-else type="button" class="btn btn-sm btn-primary" @click="run.resume()"><i class="ti ti-player-play me-1"></i>{{ t('Resume') }}</button>
                <button type="button" class="btn btn-sm btn-outline-danger" :disabled="run.state.stopping" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ run.state.stopping ? t('Stopping…') : t('Stop') }}</button>
              </template>
            </div>
            <p v-if="run.state.current" class="wi-hint">{{ run.state.paused ? t('Paused') : t('Now: {title}', { title: run.state.current }) }}</p>
          </div>
        </div>

        <div v-if="pending" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-eye me-1"></i>{{ t('Review') }}: <a v-if="targetWiki" :href="pageUrl(targetWiki, pending.title)" target="_blank" rel="noopener">{{ pending.title }}</a></h3></div>
          <div class="card-body">
            <p class="wi-hint">{{ summaryOf(pending) }}</p>
            <DiffTable :html="pending.diff" />
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" @click="choose('save')"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
              <button type="button" class="btn" @click="choose('skip')"><i class="ti ti-player-skip-forward me-1"></i>{{ t('Skip') }}</button>
              <button type="button" class="btn btn-outline-danger" @click="stop"><i class="ti ti-player-stop me-1"></i>{{ t('Stop') }}</button>
            </div>
          </div>
        </div>

        <div v-if="checked || checkError" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-tags me-1"></i>{{ checked ? checked.title : t('Check one page') }}</h3></div>
          <div class="card-body">
            <p v-if="checkError" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ checkError }}</span></p>
            <template v-if="checked">
              <h4 class="wi-tagger-h">{{ t('Tags on the page now') }}</h4>
              <p v-if="!checked.present.length" class="wi-hint">{{ t('No tags from the set were found.') }}</p>
              <div v-else class="wi-tagger-badges">
                <span v-for="(p, i) in checked.present" :key="i" class="badge" :class="p.key ? 'bg-blue-lt' : 'bg-secondary-lt'" :title="p.inMultiple ? t('Inside the multiple issues template') : ''">{{ p.name }}<template v-if="p.key && nameOf(p.key) !== p.name"> · {{ nameOf(p.key) }}</template><i v-if="p.inMultiple" class="ti ti-stack-2 ms-1"></i></span>
              </div>
              <template v-if="checked.text !== checked.oldText">
                <h4 class="wi-tagger-h">{{ t('Changes') }}: {{ summaryOf(checked) }}</h4>
                <DiffTable :html="checked.diff" />
                <div class="wi-actions">
                  <button type="button" class="btn btn-primary" :disabled="!boot.user || saving || run.state.running" @click="saveChecked"><i class="ti ti-device-floppy me-1"></i>{{ saving ? t('Saving…') : t('Save') }}</button>
                </div>
              </template>
              <p v-else-if="hasOps" class="wi-hint">{{ t('Nothing to change: the tags are already there or missing.') }}</p>
            </template>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-list-details me-1"></i>{{ t('Log') }}</h3></div>
          <div v-if="!log.length" class="card-body"><p class="wi-hint">{{ t('Edits will be listed here.') }}</p></div>
          <ul v-else class="list-group list-group-flush">
            <li v-for="l in log" :key="l.id" class="list-group-item wi-tagger-log">
              <i :class="l.type === 'success' ? 'ti ti-circle-check text-green' : l.type === 'error' ? 'ti ti-alert-circle text-red' : 'ti ti-info-circle text-secondary'"></i>
              <span class="wi-grow">
                <a v-if="targetWiki" :href="pageUrl(targetWiki, l.title)" target="_blank" rel="noopener">{{ l.title }}</a>
                <span class="wi-hint"> {{ l.message }}</span>
              </span>
              <a v-if="l.revid && targetWiki" :href="diffUrl(targetWiki, l.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-tagger-row { display: flex; gap: 0.5rem; }
.wi-tagger-row .form-control { flex: 1 1 auto; min-width: 0; }
.wi-tagger-list { max-height: 300px; overflow-y: auto; border: 1px solid var(--z-border); border-radius: 8px; padding: 0.5rem 0.75rem; margin-bottom: 0.75rem; }
.wi-tagger-ops { max-height: 420px; overflow-y: auto; margin-bottom: 0.75rem; }
.wi-tagger-h { margin: 1rem 0 0.5rem; font-size: 0.95rem; font-weight: 650; }
.wi-tagger-badges { display: flex; flex-wrap: wrap; gap: 0.35rem; }
.wi-tagger-log { display: flex; align-items: center; gap: 0.5rem; overflow-wrap: anywhere; }
</style>
