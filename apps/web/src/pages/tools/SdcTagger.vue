<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { boot, post } from '@/lib/api';
import { errText, lang as uiLang, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import RunBar from '@/components/batchmove/RunBar.vue';
import { useRunner } from '@/components/batchmove/runner';
import ItemPicker from '@/components/devdata/ItemPicker.vue';
import { takeHandoff } from '@/components/devdata/handoff';

interface FileState { title: string; mid: string | null; exists: boolean; thumb: string | null; depicts: string[]; captions: Record<string, string>; revid: number | null }
interface Sugg { id: string; label: string; from: string }
interface Plan { mid: string; title: string; addDepicts: string[]; captions: Record<string, string>; keptCaptions: string[] }
interface Row extends FileState { pick: boolean; add: string[]; caption: string; sugg: Sugg[] | null; plan: Plan | null; state: 'idle' | 'saving' | 'saved' | 'failed' | 'same'; error: string }
interface Settings { capLang: string; replace: boolean; delay: number; note: string }

const KEY = 'wi-settings:sdc';
const s = reactive<Settings>({ capLang: uiLang.value, replace: false, delay: 5, note: '', ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });
const listText = ref('');
const rows = ref<Row[]>([]);
const labels = reactive<Record<string, string>>({});
const all = ref<{ id: string; label: string }[]>([]);
const error = ref('');
const loading = reactive({ on: false, done: 0, total: 0 });
const reviewed = ref(false);
const { run, progress, pause, resume, stop, each } = useRunner();
const route = useRoute();

if (route.query.list === 'handoff') {
  const h = takeHandoff();
  if (h) listText.value = h.titles.join('\n');
}

const listTitles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const picked = computed(() => rows.value.filter((r) => r.pick && r.mid));
const planned = computed(() => rows.value.filter((r) => r.pick && r.plan && r.state !== 'saved'));
const name = (id: string) => labels[id] || id;
const fileUrl = (title: string) => `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
const LANG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;

watch([all, () => s.capLang, () => s.replace], () => { reviewed.value = false; }, { deep: true });

function addTitles(list: string[], replace: boolean) {
  listText.value = [...new Set([...(replace ? [] : listTitles.value), ...list])].join('\n');
}

async function load() {
  error.value = '';
  reviewed.value = false;
  const list = listTitles.value.slice(0, 2000);
  Object.assign(loading, { on: true, done: 0, total: list.length });
  const out: Row[] = [];
  try {
    for (let i = 0; i < list.length; i += 200) {
      const r = await post<{ files: FileState[]; labels: Record<string, string> }>('/api/sdc/files', { titles: list.slice(i, i + 200), lang: uiLang.value });
      Object.assign(labels, r.labels);
      for (const f of r.files) out.push({ ...f, pick: f.exists, add: [], caption: '', sugg: null, plan: null, state: 'idle', error: '' });
      loading.done = Math.min(list.length, i + 200);
    }
    rows.value = out;
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

async function suggest() {
  const want = rows.value.filter((r) => r.mid && r.sugg === null).slice(0, 50);
  if (!want.length) return;
  loading.on = true;
  try {
    const r = await post<{ suggestions: Record<string, Sugg[]> }>('/api/sdc/suggest', { titles: want.map((x) => x.title), lang: uiLang.value });
    for (const row of want) {
      row.sugg = (r.suggestions[row.title] || []).filter((x) => !row.depicts.includes(x.id));
      for (const x of row.sugg) labels[x.id] ||= x.label;
    }
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

function toggle(row: Row, id: string) {
  const i = row.add.indexOf(id);
  if (i >= 0) row.add.splice(i, 1);
  else row.add.push(id);
  row.plan = null;
  reviewed.value = false;
}

function addAll(h: { id: string; label: string }) {
  labels[h.id] = h.label;
  if (!all.value.some((x) => x.id === h.id)) all.value.push({ id: h.id, label: h.label });
}

async function review() {
  error.value = '';
  const list = picked.value;
  if (!list.length || !LANG.test(s.capLang)) return;
  loading.on = true;
  try {
    for (let i = 0; i < list.length; i += 200) {
      const part = list.slice(i, i + 200);
      const r = await post<{ plans: { title: string; plan: Plan | null }[]; labels: Record<string, string> }>('/api/sdc/preview', {
        lang: uiLang.value, replaceCaptions: s.replace,
        items: part.map((x) => ({ title: x.title, depicts: [...all.value.map((a) => a.id), ...x.add], captions: x.caption.trim() ? { [s.capLang]: x.caption } : {} })),
      });
      Object.assign(labels, r.labels);
      part.forEach((row, k) => { row.plan = r.plans[k]?.plan || null; row.state = row.plan ? row.state : 'same'; });
    }
    reviewed.value = true;
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

async function saveRow(row: Row): Promise<boolean> {
  if (!row.plan) return false;
  row.state = 'saving';
  row.error = '';
  try {
    const r = await post<{ nochange: boolean }>('/api/sdc/save', { title: row.title, depicts: row.plan.addDepicts, captions: row.plan.captions, replaceCaptions: s.replace, note: s.note });
    row.state = r.nochange ? 'same' : 'saved';
    if (!r.nochange) row.depicts.push(...row.plan.addDepicts);
    return !r.nochange;
  } catch (e) {
    row.state = 'failed';
    row.error = errText(e);
    return false;
  }
}

async function saveAll() {
  const queue = [...planned.value];
  if (!queue.length || !window.confirm(t('Save {n} files on Commons?', { n: queue.length }))) return;
  await each(queue, () => s.delay, (r) => r.title, saveRow);
}

function setAll(v: boolean) { for (const r of rows.value) if (r.mid && r.state !== 'saved') r.pick = v; reviewed.value = false; }
</script>

<template>
  <div class="wi-tool wi-sdc" data-wm="red">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-photo me-1"></i>{{ t('Files') }}</h3></div>
          <div class="card-body">
            <ZFold :title="t('Get a list')" icon="list">
              <PageListPicker wiki="commonswiki" default-kind="category" @add="addTitles($event, false)" @replace="addTitles($event, true)" />
            </ZFold>
            <ZField :label="t('Commons files')" :help="t('{n} titles.', { n: listTitles.length })">
              <textarea v-model="listText" class="form-control wi-mono" rows="8" placeholder="File:…"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="loading.on || run.running || !listTitles.length" @click="load"><i class="ti ti-download me-1"></i>{{ t('Load files') }}</button>
            </div>
            <div v-if="loading.on && loading.total" class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar" :style="{ width: Math.round(loading.done / loading.total * 100) + '%' }"></div></div>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-eye me-1"></i>{{ t('Depicts for every selected file') }}</h3></div>
          <div class="card-body">
            <ItemPicker model-value="" keep :lang="uiLang" :label="t('Depicts (P180)')" @pick="addAll" />
            <div class="wi-sdc-chips mt-2">
              <span v-for="(a, i) in all" :key="a.id" class="badge bg-green-lt">{{ a.label }} <small>{{ a.id }}</small><button type="button" class="btn-close ms-1" :aria-label="t('Remove')" @click="all.splice(i, 1)"></button></span>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-settings me-1"></i>{{ t('Saving') }}</h3></div>
          <div class="card-body">
            <div class="wi-two">
              <ZField :label="t('Caption language')"><input v-model.trim="s.capLang" class="form-control wi-mono" maxlength="20" /></ZField>
              <ZField :label="t('Delay between edits (seconds)')"><input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" /></ZField>
            </div>
            <label class="form-check"><input v-model="s.replace" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Replace captions that already exist') }}</span></label>
            <ZField :label="t('Edit summary note')"><input v-model="s.note" class="form-control" maxlength="200" /></ZField>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Files and changes') }}</h3>
            <div v-if="rows.length" class="card-actions"><button type="button" class="btn btn-sm" :disabled="loading.on" @click="suggest"><i class="ti ti-sparkles me-1"></i>{{ t('Suggest from categories') }}</button></div>
          </div>
          <div v-if="!rows.length" class="card-body"><ZEmpty icon="photo-search" :text="t('Load some Commons files.')" wm="red" /></div>
          <template v-else>
            <div class="card-body wi-sdc-bar">
              <span class="badge bg-blue-lt">{{ t('{n} files', { n: rows.length }) }}</span>
              <span class="badge bg-yellow-lt">{{ t('{n} selected', { n: picked.length }) }}</span>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(true)">{{ t('Select all') }}</button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(false)">{{ t('Select none') }}</button>
            </div>
            <ul class="list-group list-group-flush wi-sdc-list">
              <li v-for="r in rows" :key="r.title" class="list-group-item wi-sdc-row">
                <input v-model="r.pick" class="form-check-input" type="checkbox" :disabled="!r.mid || run.running || r.state === 'saved'" :aria-label="r.title" @change="reviewed = false" />
                <img v-if="r.thumb" :src="r.thumb" alt="" class="wi-sdc-thumb" loading="lazy" />
                <span v-else class="wi-sdc-thumb wi-sdc-none"><i class="ti ti-photo-off"></i></span>
                <div class="wi-sdc-main">
                  <a :href="fileUrl(r.title)" target="_blank" rel="noopener" class="wi-sdc-name">{{ r.title }}</a>
                  <span v-if="!r.exists" class="badge bg-red-lt ms-1"><i class="ti ti-x me-1"></i>{{ t('does not exist') }}</span>
                  <span v-else-if="r.state === 'saved'" class="badge bg-green-lt ms-1"><i class="ti ti-check me-1"></i>{{ t('Saved') }}</span>
                  <span v-else-if="r.state === 'saving'" class="badge bg-blue-lt ms-1"><i class="ti ti-loader-2 me-1"></i>{{ t('Saving…') }}</span>
                  <span v-else-if="r.state === 'same'" class="badge bg-secondary-lt ms-1"><i class="ti ti-equal me-1"></i>{{ t('No change') }}</span>
                  <div v-if="r.error" class="text-danger small">{{ r.error }}</div>
                  <div v-if="r.depicts.length" class="wi-sdc-chips"><span class="text-secondary small">{{ t('Depicts') }}:</span><span v-for="d in r.depicts" :key="d" class="badge bg-secondary-lt">{{ name(d) }}</span></div>
                  <div v-if="r.sugg?.length" class="wi-sdc-chips">
                    <span class="text-secondary small"><i class="ti ti-sparkles"></i></span>
                    <button v-for="x in r.sugg" :key="x.id" type="button" class="btn btn-sm wi-sdc-sugg" :class="{ 'is-on': r.add.includes(x.id) }" :aria-pressed="r.add.includes(x.id)" :title="x.from" @click="toggle(r, x.id)"><i :class="`ti ti-${r.add.includes(x.id) ? 'check' : 'plus'} me-1`"></i>{{ x.label }}</button>
                  </div>
                  <p v-if="r.captions[s.capLang]" class="small text-secondary mb-1">{{ t('Caption') }} ({{ s.capLang }}): {{ r.captions[s.capLang] }}</p>
                  <input v-if="r.mid && r.state !== 'saved'" v-model="r.caption" class="form-control form-control-sm" :lang="s.capLang" :placeholder="t('Caption ({lang})', { lang: s.capLang })" :aria-label="t('Caption ({lang})', { lang: s.capLang })" maxlength="250" @input="reviewed = false" />
                  <div v-if="reviewed && r.pick && r.plan" class="wi-sdc-plan">
                    <span v-for="d in r.plan.addDepicts" :key="d" class="badge bg-green-lt"><i class="ti ti-plus me-1"></i>{{ name(d) }}</span>
                    <span v-for="(v, l) in r.plan.captions" :key="l" class="badge bg-green-lt"><i class="ti ti-plus me-1"></i>{{ l }}: {{ v }}</span>
                    <span v-for="l in r.plan.keptCaptions" :key="l" class="badge bg-yellow-lt"><i class="ti ti-lock me-1"></i>{{ t('{lang} caption kept', { lang: l }) }}</span>
                  </div>
                </div>
              </li>
            </ul>
            <div class="card-body">
              <LoginCard v-if="!boot.user" :what="t('Log in to save the changes.')" />
              <div class="wi-actions">
                <button v-if="!reviewed" type="button" class="btn btn-primary" :disabled="loading.on || run.running || !picked.length" @click="review"><i class="ti ti-eye-check me-1"></i>{{ t('Review {n} files', { n: picked.length }) }}</button>
                <button v-else type="button" class="btn btn-primary" :disabled="!boot.user || run.running || !planned.length" @click="saveAll"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} files', { n: planned.length }) }}</button>
              </div>
              <RunBar :run="run" :progress="progress" @pause="pause" @resume="resume" @stop="stop" />
            </div>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-sdc-bar { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; padding-top: .75rem; padding-bottom: .75rem; }
.wi-sdc-list { max-height: 70vh; overflow: auto; }
.wi-sdc-row { display: grid; grid-template-columns: auto 96px 1fr; gap: .75rem; align-items: start; }
.wi-sdc-thumb { width: 96px; height: 72px; object-fit: cover; border-radius: 6px; background: var(--z-bg-surface-secondary, #f1f3f5); }
.wi-sdc-none { display: flex; align-items: center; justify-content: center; font-size: 1.5rem; color: var(--z-fg-muted, #6d6d6d); }
.wi-sdc-main { min-width: 0; display: grid; gap: .375rem; }
.wi-sdc-name { overflow-wrap: anywhere; font-weight: 600; }
.wi-sdc-chips { display: flex; flex-wrap: wrap; gap: .25rem; align-items: center; }
.wi-sdc-sugg { min-height: 32px; }
.wi-sdc-sugg.is-on { background: var(--z-primary-lt, #e8efff); border-color: var(--z-primary, #3366cc); }
.wi-sdc-plan { display: flex; flex-wrap: wrap; gap: .25rem; padding: .5rem; border-radius: 6px; background: var(--z-bg-surface-secondary, #f6f8fa); }
@media (max-width: 575px) { .wi-sdc-row { grid-template-columns: auto 64px 1fr; } .wi-sdc-thumb { width: 64px; height: 48px; } }
</style>
