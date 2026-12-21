<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { pageUrl, target, targetWiki } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import RunBar from '@/components/batchmove/RunBar.vue';
import { useRights, useRunner } from '@/components/batchmove/runner';
import { applyRule, ruleError, type RenameRule } from '@/components/batchmove/rename';

type Status = 'ok' | 'overredirect' | 'missing' | 'exists' | 'same' | 'invalid' | 'duplicate';
interface Check { from: string; to: string; status: Status; ns: number | null; sourceRedirect: boolean; protection: string[]; targetProtection: string[]; talk: boolean }
interface Row extends Check { pick: boolean; state: 'idle' | 'moving' | 'done' | 'failed'; error: string }
interface MoveResult { from: string; to: string; talkFrom: string | null; talkTo: string | null; subpages: { from: string; to: string }[]; redirect: boolean; errors: string[] }
interface LogLine { ok: boolean; from: string; to: string; text: string }
interface Settings { mode: 'paste' | 'rule'; redirect: boolean; talk: boolean; subpages: boolean; watch: boolean; reason: string; delay: number; rule: RenameRule }

const KEY = 'wi-settings:batchmove';
const MAX = 500;
const defaults: Settings = { mode: 'paste', redirect: true, talk: true, subpages: false, watch: false, reason: '', delay: 5, rule: { mode: 'prefix', find: '', replace: '', ignoreCase: false } };
const saved = readStore<Partial<Settings>>(KEY, {});
const s = reactive<Settings>({ ...defaults, ...saved, rule: { ...defaults.rule, ...(saved.rule || {}) } });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const STATUS: Record<Status, [string, string]> = {
  ok: ['bg-green-lt', 'Ready'],
  overredirect: ['bg-yellow-lt', 'Over a redirect to the old title'],
  missing: ['bg-red-lt', 'Old title does not exist'],
  exists: ['bg-red-lt', 'New title is taken'],
  same: ['bg-secondary-lt', 'Same title'],
  invalid: ['bg-red-lt', 'Bad title'],
  duplicate: ['bg-red-lt', 'New title used twice'],
};
const movable = (st: Status) => st === 'ok' || st === 'overredirect';

const pre = usePrefill();
const pasteText = ref(pre.title ? `${pre.title}|` : '');
if (pre.title) s.mode = 'paste';
const listText = ref('');
const rows = ref<Row[]>([]);
const badLines = ref<number[]>([]);
const error = ref('');
const checking = ref(false);
const log = ref<LogLine[]>([]);
const { rights, error: rightsError } = useRights('/api/batchmove/rights', target);
const { run, progress, pause, resume, stop, each } = useRunner();

const listTitles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const ruleProblem = computed(() => (s.rule.find ? t(ruleError(s.rule)) : ''));
const renamed = computed(() => (s.mode === 'rule' ? applyRule(listTitles.value, s.rule) : []));
const pasteCount = computed(() => pasteText.value.split('\n').filter((x) => x.trim()).length);
const canSuppress = computed(() => !!rights.value?.canSuppress);
const canSubpages = computed(() => !!rights.value?.canMoveSubpages);
const picked = computed(() => rows.value.filter((r) => r.pick && movable(r.status) && r.state !== 'done'));
const counts = computed(() => {
  const c = { ready: 0, blocked: 0, protected: 0 };
  for (const r of rows.value) {
    if (movable(r.status)) c.ready++;
    else c.blocked++;
    if (r.protection.length || r.targetProtection.length) c.protected++;
  }
  return c;
});
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');

watch(target, () => { rows.value = []; });

function addTitles(list: string[], replace: boolean) {
  listText.value = [...new Set([...(replace ? [] : listTitles.value), ...list])].join('\n');
}

async function check() {
  error.value = '';
  badLines.value = [];
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  let payload: Record<string, unknown>;
  if (s.mode === 'paste') {
    if (!pasteCount.value) { error.value = t('Give at least one pair of titles.'); return; }
    payload = { wiki: target.value, text: pasteText.value.split('\n').filter((x) => x.trim()).slice(0, MAX).join('\n') };
  } else {
    if (ruleProblem.value) { error.value = ruleProblem.value; return; }
    if (!renamed.value.length) { error.value = t('The rule does not change any title.'); return; }
    payload = { wiki: target.value, pairs: renamed.value.slice(0, MAX) };
  }
  checking.value = true;
  try {
    const r = await post<{ rows: Check[]; bad: number[] }>('/api/batchmove/check', payload);
    rows.value = r.rows.map((x) => ({ ...x, pick: movable(x.status), state: 'idle', error: '' }));
    badLines.value = r.bad;
  } catch (e) {
    error.value = errText(e);
  } finally {
    checking.value = false;
  }
}

async function moveRow(row: Row): Promise<boolean> {
  row.state = 'moving';
  row.error = '';
  try {
    const r = await post<MoveResult>('/api/batchmove/move', {
      wiki: target.value, from: row.from, to: row.to, reason: s.reason,
      noredirect: canSuppress.value && !s.redirect, movetalk: s.talk, movesubpages: canSubpages.value && s.subpages, watch: s.watch,
    });
    row.state = 'done';
    const extra = [r.talkTo && t('talk page moved'), r.subpages.length && t('{n} subpages moved', { n: r.subpages.length }), r.redirect ? t('redirect left') : t('no redirect')].filter(Boolean).join(', ');
    log.value.unshift({ ok: true, from: r.from, to: r.to, text: extra });
    for (const e of r.errors) log.value.unshift({ ok: false, from: r.from, to: r.to, text: e });
    return true;
  } catch (e) {
    row.state = 'failed';
    row.error = errText(e);
    log.value.unshift({ ok: false, from: row.from, to: row.to, text: row.error });
    return false;
  }
}

async function start() {
  const queue = [...picked.value];
  if (!queue.length) return;
  if (!window.confirm(t('Move {n} pages on {wiki}?', { n: queue.length, wiki: target.value }))) return;
  await each(queue, () => s.delay, (r) => r.from, moveRow);
}

function setAll(v: boolean) { for (const r of rows.value) if (movable(r.status) && r.state !== 'done') r.pick = v; }
</script>

<template>
  <div class="wi-tool wi-batchmove">
    <div class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs" role="tablist">
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.mode === 'paste' }" role="tab" :aria-selected="s.mode === 'paste'" @click="s.mode = 'paste'"><i class="ti ti-clipboard-list me-1"></i>{{ t('Pasted pairs') }}</button></li>
              <li class="nav-item"><button type="button" class="nav-link" :class="{ active: s.mode === 'rule' }" role="tab" :aria-selected="s.mode === 'rule'" @click="s.mode = 'rule'"><i class="ti ti-replace me-1"></i>{{ t('Rename rule') }}</button></li>
            </ul>
          </div>
          <div class="card-body">
            <template v-if="s.mode === 'paste'">
              <ZField :label="t('Pairs of titles')" :help="t('One per line: Old title|New title, or the two titles separated by a tab (pasted from a spreadsheet). {n} lines.', { n: pasteCount })">
                <textarea v-model="pasteText" class="form-control wi-mono" rows="10" placeholder="Old title|New title"></textarea>
              </ZField>
            </template>
            <template v-else>
              <PageListPicker v-if="target" :wiki="target" @add="addTitles($event, false)" @replace="addTitles($event, true)" />
              <ZField :label="t('Pages')" :help="t('{n} titles.', { n: listTitles.length })">
                <textarea v-model="listText" class="form-control wi-mono" rows="5"></textarea>
              </ZField>
              <div class="wi-two">
                <ZField :label="t('Rule')">
                  <select v-model="s.rule.mode" class="form-select">
                    <option value="prefix">{{ t('Replace the beginning') }}</option>
                    <option value="regex">{{ t('Regular expression') }}</option>
                  </select>
                </ZField>
                <ZField :label="t('Options')">
                  <label class="form-check"><input v-model="s.rule.ignoreCase" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Ignore case') }}</span></label>
                </ZField>
              </div>
              <div class="wi-two">
                <ZField :label="s.rule.mode === 'prefix' ? t('Old beginning') : t('Pattern')" :error="ruleProblem">
                  <input v-model="s.rule.find" class="form-control wi-mono" />
                </ZField>
                <ZField :label="s.rule.mode === 'prefix' ? t('New beginning') : t('Replacement')" :help="s.rule.mode === 'regex' ? t('$1, $2 … insert groups.') : ''">
                  <input v-model="s.rule.replace" class="form-control wi-mono" />
                </ZField>
              </div>
              <div v-if="renamed.length" class="table-responsive wi-bm-preview">
                <table class="table table-sm card-table">
                  <thead><tr><th>{{ t('Old title') }}</th><th>{{ t('New title') }}</th></tr></thead>
                  <tbody><tr v-for="r in renamed.slice(0, 50)" :key="r.from"><td>{{ r.from }}</td><td><ins>{{ r.to }}</ins></td></tr></tbody>
                </table>
              </div>
              <p class="form-hint">{{ t('{n} titles change.', { n: renamed.length }) }}<template v-if="renamed.length > 50"> {{ t('The first 50 are shown.') }}</template></p>
            </template>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-settings me-1"></i>{{ t('Move options') }}</h3></div>
          <div class="card-body">
            <label class="form-check">
              <input class="form-check-input" type="checkbox" :checked="!canSuppress || s.redirect" :disabled="!canSuppress" @change="s.redirect = ($event.target as HTMLInputElement).checked" />
              <span class="form-check-label">{{ t('Leave a redirect behind') }}</span>
            </label>
            <p v-if="!canSuppress" class="form-hint">{{ boot.user ? t('You do not have the right to move without a redirect on this wiki.') : t('Log in to see your rights on this wiki.') }}</p>
            <label class="form-check"><input v-model="s.talk" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Move the talk page') }}</span></label>
            <label class="form-check">
              <input v-model="s.subpages" class="form-check-input" type="checkbox" :disabled="!canSubpages" />
              <span class="form-check-label">{{ t('Move subpages') }}</span>
            </label>
            <label class="form-check"><input v-model="s.watch" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Watch the pages') }}</span></label>
            <div v-if="rightsError" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ rightsError }}</span></div>
            <ZField :label="t('Reason')" :help="t('Shown in the move log. Empty uses an automatic reason.')">
              <input v-model="s.reason" class="form-control" maxlength="400" />
            </ZField>
            <ZField :label="t('Delay between moves (seconds)')">
              <input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" />
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="checking || run.running || !target" @click="check"><i class="ti ti-list-check me-1"></i>{{ t('Check pairs') }}</button>
            </div>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div v-if="!target" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div v-if="badLines.length" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('These lines were skipped because they are not a pair: {lines}', { lines: badLines.slice(0, 30).join(', ') }) }}</span></div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review') }}</h3></div>
          <div v-if="!rows.length" class="card-body text-secondary">{{ checking ? t('Checking…') : t('Check the pairs to see what will be moved.') }}</div>
          <template v-else>
            <div class="card-body wi-bm-bar">
              <span class="badge bg-green-lt">{{ t('{n} ready', { n: counts.ready }) }}</span>
              <span class="badge bg-red-lt">{{ t('{n} blocked', { n: counts.blocked }) }}</span>
              <span v-if="counts.protected" class="badge bg-yellow-lt">{{ t('{n} protected', { n: counts.protected }) }}</span>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(true)">{{ t('Select all') }}</button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(false)">{{ t('Select none') }}</button>
            </div>
            <div class="table-responsive wi-bm-scroll">
              <table class="table card-table table-vcenter">
                <thead><tr><th class="w-1"></th><th>{{ t('Old title') }}</th><th>{{ t('New title') }}</th><th>{{ t('Status') }}</th></tr></thead>
                <tbody>
                  <tr v-for="r in rows" :key="r.from + '|' + r.to" :class="{ 'wi-bm-off': !movable(r.status) }">
                    <td><input v-model="r.pick" class="form-check-input" type="checkbox" :disabled="!movable(r.status) || r.state === 'done' || run.running" :aria-label="r.from" /></td>
                    <td class="wi-bm-t"><a :href="wikiUrl(r.from)" target="_blank" rel="noopener">{{ r.from }}</a><span v-if="r.sourceRedirect" class="badge bg-secondary-lt ms-1">{{ t('redirect') }}</span></td>
                    <td class="wi-bm-t"><a :href="wikiUrl(r.to)" target="_blank" rel="noopener">{{ r.to }}</a></td>
                    <td>
                      <span class="badge" :class="STATUS[r.status][0]">{{ t(STATUS[r.status][1]) }}</span>
                      <span v-for="p in [...r.protection, ...r.targetProtection]" :key="p" class="badge bg-yellow-lt ms-1" :title="t('Protection')"><i class="ti ti-lock"></i> {{ p }}</span>
                      <span v-if="r.state === 'moving'" class="badge bg-blue-lt ms-1">{{ t('Moving…') }}</span>
                      <span v-else-if="r.state === 'done'" class="badge bg-green-lt ms-1">{{ t('Moved') }}</span>
                      <div v-if="r.error" class="text-danger small">{{ r.error }}</div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="card-body">
              <LoginCard v-if="!boot.user" :what="t('Log in to move pages.')" />
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || run.running || !picked.length" @click="start"><i class="ti ti-arrows-right me-1"></i>{{ t('Move {n} pages', { n: picked.length }) }}</button>
              </div>
              <RunBar :run="run" :progress="progress" @pause="pause" @resume="resume" @stop="stop" />
            </div>
          </template>
        </div>

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-1"></i>{{ t('Log') }}</h3></div>
          <div class="card-body">
            <ul class="wi-log">
              <li v-for="(x, i) in log.slice(0, 300)" :key="i" :class="x.ok ? 'is-saved' : 'is-error'">
                <a :href="wikiUrl(x.from)" target="_blank" rel="noopener">{{ x.from }}</a> → <a :href="wikiUrl(x.to)" target="_blank" rel="noopener">{{ x.to }}</a> — {{ x.text }}
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wi-bm-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; padding-top: .75rem; padding-bottom: .75rem; }
.wi-bm-scroll { max-height: 65vh; overflow: auto; }
.wi-bm-preview { max-height: 16rem; overflow: auto; margin-bottom: .5rem; }
.wi-bm-t { overflow-wrap: anywhere; min-width: 8rem; }
.wi-bm-off td { color: var(--z-muted, #72777d); }
.wi-batchmove ins { background: #d8ecff; text-decoration: none; }
</style>
