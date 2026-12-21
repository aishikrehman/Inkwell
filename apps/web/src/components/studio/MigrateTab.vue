<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZEmpty from '@/components/z/ZEmpty.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import RunBar from '@/components/batchmove/RunBar.vue';
import { useRunner } from '@/components/batchmove/runner';
import { changedBlock, ruleText, type Rule } from './studio';

interface Checked { title: string; revid: number; exists: boolean; changed: boolean; calls: number; log: string[]; conflicts: string[]; before: string; after: string }
interface Row extends Checked { pick: boolean; open: boolean; state: 'idle' | 'saving' | 'saved' | 'failed'; error: string; revidNew: number | null }
interface Settings { delay: number; note: string }

const KEY = 'wi-settings:studio-migrate';
const s = reactive<Settings>({ delay: 5, note: '', ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });
const tpl = ref('');
const names = ref<string[]>([]);
const rules = ref<Rule[]>([]);
const draft = reactive({ type: 'rename' as Rule['type'], a: '', b: '', value: '', sep: ' ', onlyEmpty: true });
const listText = ref('');
const rows = ref<Row[]>([]);
const error = ref('');
const loading = reactive({ on: false, done: 0, total: 0 });
const view = ref<'changed' | 'conflicts' | 'all'>('changed');
const { run, progress, pause, resume, stop, each } = useRunner();

const listTitles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const shown = computed(() => rows.value.filter((r) => (view.value === 'changed' ? r.changed : view.value === 'conflicts' ? r.conflicts.length > 0 : true)));
const picked = computed(() => rows.value.filter((r) => r.pick && r.changed && r.state !== 'saved'));
const counts = computed(() => ({ changed: rows.value.filter((r) => r.changed).length, conflicts: rows.value.filter((r) => r.conflicts.length).length, none: rows.value.filter((r) => !r.calls).length }));
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
const diffLink = (revid: number) => (targetWiki.value ? diffUrl(targetWiki.value, revid) : '#');

const draftRule = computed<Rule | null>(() => {
  const a = draft.a.trim();
  const b = draft.b.trim();
  if (draft.type === 'rename') return a && b && a !== b ? { type: 'rename', from: a, to: b } : null;
  if (draft.type === 'merge') { const from = a.split(',').map((x) => x.trim()).filter(Boolean); return from.length && b ? { type: 'merge', from, to: b, sep: draft.sep } : null; }
  if (draft.type === 'remove') return a ? { type: 'remove', name: a, onlyEmpty: draft.onlyEmpty } : null;
  return a && draft.value.trim() ? { type: 'default', name: a, value: draft.value } : null;
});

watch(rules, () => { rows.value = []; }, { deep: true });
watch(target, () => { rows.value = []; names.value = []; });

function addRule() {
  if (!draftRule.value) return;
  rules.value.push(draftRule.value);
  Object.assign(draft, { a: '', b: '', value: '' });
}

function move(i: number, d: number) {
  const j = i + d;
  if (j < 0 || j >= rules.value.length) return;
  const r = rules.value;
  [r[i], r[j]] = [r[j], r[i]];
}

function addTitles(list: string[], replace: boolean) {
  listText.value = [...new Set([...(replace ? [] : listTitles.value), ...list])].join('\n');
}

async function loadNames() {
  if (!tpl.value.trim() || !target.value) return;
  try {
    names.value = (await get<{ names: string[] }>(`/api/studio/names?wiki=${encodeURIComponent(target.value)}&title=${encodeURIComponent(tpl.value.trim())}`)).names;
  } catch (e) {
    error.value = errText(e);
  }
}

async function check() {
  error.value = '';
  const list = listTitles.value.slice(0, 5000);
  if (!list.length || !rules.value.length || !tpl.value.trim()) return;
  Object.assign(loading, { on: true, done: 0, total: list.length });
  const out: Row[] = [];
  try {
    for (let i = 0; i < list.length; i += 50) {
      const r = await post<{ names: string[]; rows: Checked[] }>('/api/studio/migrate', { wiki: target.value, template: tpl.value.trim(), rules: rules.value, titles: list.slice(i, i + 50) });
      names.value = r.names;
      for (const x of r.rows) out.push({ ...x, pick: x.changed && !x.conflicts.length, open: false, state: 'idle', error: '', revidNew: null });
      loading.done = Math.min(list.length, i + 50);
    }
    rows.value = out;
    view.value = out.some((r) => r.changed) ? 'changed' : 'all';
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

async function saveRow(row: Row): Promise<boolean> {
  row.state = 'saving';
  row.error = '';
  try {
    const r = await post<{ revid: number | null; nochange: boolean }>('/api/studio/migrate/save', { wiki: target.value, title: row.title, template: tpl.value.trim(), rules: rules.value, baseRevid: row.revid, note: s.note });
    row.state = 'saved';
    row.revidNew = r.revid;
    return !r.nochange;
  } catch (e) {
    row.state = 'failed';
    row.error = errText(e);
    return false;
  }
}

async function saveAll() {
  const queue = [...picked.value];
  if (!queue.length || !window.confirm(t('Save {n} pages on {wiki}?', { n: queue.length, wiki: target.value }))) return;
  await each(queue, () => s.delay, (r) => r.title, saveRow);
}
</script>

<template>
  <div class="row g-3">
    <div class="col-12 col-xl-4 wi-col">
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-template me-1"></i>{{ t('Template') }}</h3></div>
        <div class="card-body">
          <ZField :label="t('Template')" :help="t('Calls through its redirects are changed too.')">
            <input v-model="tpl" class="form-control" :placeholder="'Template:…'" @change="loadNames" />
          </ZField>
          <div v-if="names.length" class="wi-mg-chips"><span v-for="n in names" :key="n" class="badge bg-secondary-lt">{{ n }}</span></div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-arrows-exchange me-1"></i>{{ t('Rules') }}</h3></div>
        <div class="card-body">
          <ol v-if="rules.length" class="wi-mg-rules">
            <li v-for="(r, i) in rules" :key="i">
              <code>{{ ruleText(r) }}</code>
              <span class="wi-mg-ruleact">
                <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="i === 0" :aria-label="t('Move up')" @click="move(i, -1)"><i class="ti ti-arrow-up"></i></button>
                <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="i === rules.length - 1" :aria-label="t('Move down')" @click="move(i, 1)"><i class="ti ti-arrow-down"></i></button>
                <button type="button" class="btn btn-sm btn-ghost-secondary" :aria-label="t('Remove')" @click="rules.splice(i, 1)"><i class="ti ti-trash"></i></button>
              </span>
            </li>
          </ol>
          <ZField :label="t('New rule')">
            <select v-model="draft.type" class="form-select">
              <option value="rename">{{ t('Rename a parameter') }}</option>
              <option value="merge">{{ t('Merge parameters') }}</option>
              <option value="remove">{{ t('Remove a parameter') }}</option>
              <option value="default">{{ t('Add a parameter when missing') }}</option>
            </select>
          </ZField>
          <div class="wi-two">
            <ZField :label="draft.type === 'merge' ? t('Parameters (comma separated)') : t('Parameter')"><input v-model="draft.a" class="form-control wi-mono" /></ZField>
            <ZField v-if="draft.type === 'rename' || draft.type === 'merge'" :label="t('New name')"><input v-model="draft.b" class="form-control wi-mono" /></ZField>
            <ZField v-if="draft.type === 'default'" :label="t('Value')"><input v-model="draft.value" class="form-control" /></ZField>
          </div>
          <ZField v-if="draft.type === 'merge'" :label="t('Joined with')"><input v-model="draft.sep" class="form-control wi-mono" maxlength="20" /></ZField>
          <label v-if="draft.type === 'remove'" class="form-check"><input v-model="draft.onlyEmpty" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Only when empty') }}</span></label>
          <button type="button" class="btn" :disabled="!draftRule" @click="addRule"><i class="ti ti-plus me-1"></i>{{ t('Add rule') }}</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-list me-1"></i>{{ t('Pages') }}</h3></div>
        <div class="card-body">
          <ZFold :title="t('Get a list')" :description="t('Pages using the template')" icon="list">
            <PageListPicker v-if="target" :wiki="target" default-kind="embeddedin" @add="addTitles($event, false)" @replace="addTitles($event, true)" />
          </ZFold>
          <ZField :label="t('Pages')" :help="t('{n} titles.', { n: listTitles.length })"><textarea v-model="listText" class="form-control wi-mono" rows="6"></textarea></ZField>
          <div class="wi-two">
            <ZField :label="t('Delay between edits (seconds)')"><input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" /></ZField>
            <ZField :label="t('Edit summary note')"><input v-model="s.note" class="form-control" maxlength="200" /></ZField>
          </div>
          <div class="wi-actions">
            <button type="button" class="btn btn-primary" :disabled="loading.on || run.running || !listTitles.length || !rules.length || !tpl.trim() || !target" @click="check"><i class="ti ti-list-check me-1"></i>{{ t('Check') }}</button>
          </div>
          <div v-if="loading.on && loading.total" class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar" :style="{ width: Math.round(loading.done / loading.total * 100) + '%' }"></div></div>
        </div>
      </div>
    </div>

    <div class="col-12 col-xl-8 wi-col">
      <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
      <div class="card">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review') }}</h3></div>
        <div v-if="!rows.length" class="card-body"><ZEmpty icon="arrows-exchange" :text="t('Give a template, rules and pages, then check.')" wm="blue" /></div>
        <template v-else>
          <div class="card-body wi-mg-bar">
            <button type="button" class="btn btn-sm" :class="{ 'btn-primary': view === 'changed' }" @click="view = 'changed'"><i class="ti ti-pencil me-1"></i>{{ t('{n} to change', { n: counts.changed }) }}</button>
            <button type="button" class="btn btn-sm" :class="{ 'btn-primary': view === 'conflicts' }" @click="view = 'conflicts'"><i class="ti ti-alert-triangle me-1"></i>{{ t('{n} with conflicts', { n: counts.conflicts }) }}</button>
            <button type="button" class="btn btn-sm" :class="{ 'btn-primary': view === 'all' }" @click="view = 'all'">{{ t('All {n}', { n: rows.length }) }}</button>
            <span v-if="counts.none" class="badge bg-secondary-lt">{{ t('{n} without the template', { n: counts.none }) }}</span>
          </div>
          <ul class="list-group list-group-flush wi-mg-list">
            <li v-for="r in shown" :key="r.title" class="list-group-item">
              <div class="wi-mg-row">
                <input v-model="r.pick" class="form-check-input" type="checkbox" :disabled="!r.changed || run.running || r.state === 'saved'" :aria-label="r.title" />
                <a :href="wikiUrl(r.title)" target="_blank" rel="noopener" class="wi-mg-t">{{ r.title }}</a>
                <span v-if="r.state === 'saved'" class="badge bg-green-lt"><i class="ti ti-check me-1"></i>{{ t('Saved') }}</span>
                <span v-else-if="r.state === 'saving'" class="badge bg-blue-lt"><i class="ti ti-loader-2 me-1"></i>{{ t('Saving…') }}</span>
                <span v-else-if="!r.exists" class="badge bg-red-lt"><i class="ti ti-x me-1"></i>{{ t('does not exist') }}</span>
                <span v-else-if="r.changed" class="badge bg-yellow-lt"><i class="ti ti-pencil me-1"></i>{{ t('{n} calls', { n: r.calls }) }}</span>
                <span v-else class="badge bg-secondary-lt"><i class="ti ti-equal me-1"></i>{{ t('No change') }}</span>
                <span v-if="r.conflicts.length" class="badge bg-red-lt" :title="r.conflicts.join(', ')"><i class="ti ti-alert-triangle me-1"></i>{{ t('Conflict') }}</span>
                <a v-if="r.revidNew" :href="diffLink(r.revidNew)" target="_blank" rel="noopener" class="small">{{ t('diff') }}</a>
                <button v-if="r.changed" type="button" class="btn btn-sm btn-ghost-secondary ms-auto" :aria-expanded="r.open" @click="r.open = !r.open"><i :class="`ti ti-chevron-${r.open ? 'up' : 'down'}`"></i><span class="visually-hidden">{{ t('Show changes') }}</span></button>
              </div>
              <div v-if="r.error" class="text-danger small">{{ r.error }}</div>
              <div v-if="r.log.length" class="small text-secondary">{{ [...new Set(r.log)].join(' · ') }}</div>
              <div v-if="r.conflicts.length" class="small text-danger">{{ t('Not changed because both names have values:') }} {{ r.conflicts.join(', ') }}</div>
              <div v-if="r.open" class="wi-mg-diff">
                <template v-for="b in [changedBlock(r.before, r.after)]" :key="r.title">
                  <pre class="wi-mg-del">{{ b.removed.join('\n') }}</pre>
                  <pre class="wi-mg-ins">{{ b.added.join('\n') }}</pre>
                </template>
              </div>
            </li>
          </ul>
          <div class="card-body">
            <LoginCard v-if="!boot.user" :what="t('Log in to save the changes.')" />
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="!boot.user || run.running || !picked.length" @click="saveAll"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} pages', { n: picked.length }) }}</button>
            </div>
            <RunBar :run="run" :progress="progress" @pause="pause" @resume="resume" @stop="stop" />
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-mg-chips { display: flex; flex-wrap: wrap; gap: .25rem; }
.wi-mg-rules { padding-left: 1.25rem; }
.wi-mg-rules li { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
.wi-mg-ruleact { margin-left: auto; display: inline-flex; }
.wi-mg-bar { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.wi-mg-list { max-height: 70vh; overflow: auto; }
.wi-mg-row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.wi-mg-t { overflow-wrap: anywhere; font-weight: 600; }
.wi-mg-diff { display: grid; gap: .25rem; margin-top: .5rem; }
.wi-mg-diff pre { margin: 0; padding: .5rem; border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 20rem; overflow: auto; font-size: 13px; }
.wi-mg-del { background: #feeec8; color: #3d2a00; }
.wi-mg-ins { background: #d8ecff; color: #082a4d; }
:root.z-theme-dark .wi-mg-del { background: #4a3a12; color: #fde7b0; }
:root.z-theme-dark .wi-mg-ins { background: #16324f; color: #cfe6ff; }
</style>
