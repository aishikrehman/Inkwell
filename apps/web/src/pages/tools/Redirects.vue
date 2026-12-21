<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { boot, get, post } from '@/lib/api';
import { errText, t } from '@/lib/i18n';
import { readStore, writeStore } from '@/lib/store';
import { usePrefill } from '@/lib/prefill';
import { diffUrl, pageUrl, target, targetWiki } from '@/lib/wikis';
import LoginCard from '@/components/LoginCard.vue';
import PageListPicker from '@/components/PageListPicker.vue';
import ZField from '@/components/z/ZField.vue';
import ZFold from '@/components/z/ZFold.vue';
import RunBar from '@/components/batchmove/RunBar.vue';
import { useRunner } from '@/components/batchmove/runner';

type Mode = 'double' | 'broken' | 'links';
type Status = 'fix' | 'single' | 'loop' | 'broken' | 'interwiki' | 'notredirect' | 'missing';
interface Resolved { title: string; revid: number; status: Status; current: string; chain: string[]; final: string; target: string }
interface Row extends Resolved { pick: boolean; action: 'skip' | 'retarget' | 'tag'; to: string; toState: '' | 'checking' | 'ok' | 'missing' | 'redirect' | 'bad'; state: 'idle' | 'saving' | 'saved' | 'failed'; error: string }
interface LinkReport { title: string; redirects: { redirect: string; fragment: string; links: string[] }[]; total: number; truncated: boolean }
interface LogLine { ok: boolean; title: string; text: string; revid: number | null }
interface Settings { mode: Mode; limit: number; delay: number; note: string; where: 'top' | 'bottom' }

const KEY = 'wi-settings:redirects';
const defaults: Settings = { mode: 'double', limit: 500, delay: 5, note: '', where: 'top' };
const s = reactive<Settings>({ ...defaults, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const TABS: { value: Mode; label: string; icon: string }[] = [
  { value: 'double', label: 'Double redirects', icon: 'arrows-split' },
  { value: 'broken', label: 'Broken redirects', icon: 'unlink' },
  { value: 'links', label: 'Links through redirects', icon: 'route' },
];
const STATUS: Record<Status, [string, string]> = {
  fix: ['bg-yellow-lt', 'Double redirect'],
  single: ['bg-green-lt', 'Already direct'],
  loop: ['bg-red-lt', 'Redirect loop'],
  broken: ['bg-red-lt', 'Broken'],
  interwiki: ['bg-secondary-lt', 'Points to another wiki'],
  notredirect: ['bg-secondary-lt', 'Not a redirect'],
  missing: ['bg-secondary-lt', 'Does not exist'],
};

const tag = ref('');
const tagKey = () => `wi-redirects-tag:${target.value}`;
watch(target, () => { tag.value = readStore<string>(tagKey(), ''); rows.value = []; report.value = null; }, { immediate: false });
tag.value = readStore<string>(tagKey(), '');
watch(tag, (v) => { if (target.value) writeStore(tagKey(), v); });

const listText = ref('');
const rows = ref<Row[]>([]);
const error = ref('');
const notice = ref('');
const loading = reactive({ on: false, done: 0, total: 0 });
const log = ref<LogLine[]>([]);
const pre = usePrefill();
const linkTitle = ref(pre.title);
if (pre.title) s.mode = 'links';
const report = ref<LinkReport | null>(null);
const { run, progress, pause, resume, stop, each } = useRunner();

const listTitles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const shown = computed(() => rows.value.filter((r) => (s.mode === 'double' ? r.status !== 'broken' : r.status === 'broken')));
const ready = (r: Row) => r.state !== 'saved' && (s.mode === 'double'
  ? r.status === 'fix' && !!r.to.trim()
  : (r.action === 'retarget' && !!r.to.trim()) || (r.action === 'tag' && !!tag.value.trim()));
const picked = computed(() => shown.value.filter((r) => r.pick && ready(r)));
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
const diffLink = (revid: number) => (targetWiki.value ? diffUrl(targetWiki.value, revid) : '#');
const tagWiki = computed(() => { const x = tag.value.trim(); return !x ? '' : /^\{\{[\s\S]*\}\}$/.test(x) ? x : `{{${x}}}`; });

watch(() => s.mode, () => { error.value = ''; notice.value = ''; });

function addTitles(list: string[], replace: boolean) {
  listText.value = [...new Set([...(replace ? [] : listTitles.value), ...list])].join('\n');
}

async function loadReport() {
  error.value = '';
  notice.value = '';
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  loading.on = true;
  try {
    const kind = s.mode === 'broken' ? 'broken' : 'double';
    const r = await get<{ titles: string[]; cached: boolean; cachedAt: string | null }>(`/api/redirects/report?wiki=${encodeURIComponent(target.value)}&kind=${kind}&limit=${s.limit}`);
    listText.value = r.titles.join('\n');
    notice.value = r.titles.length
      ? t('{n} pages from the special page.', { n: r.titles.length }) + (r.cached && r.cachedAt ? ' ' + t('The list was last updated on {date}.', { date: new Date(r.cachedAt).toLocaleString() }) : '')
      : t('The special page is empty.');
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

async function check() {
  error.value = '';
  notice.value = '';
  const list = listTitles.value.slice(0, 5000);
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  if (!list.length) { error.value = t('Give at least one title.'); return; }
  Object.assign(loading, { on: true, done: 0, total: list.length });
  const out: Row[] = [];
  try {
    for (let i = 0; i < list.length; i += 100) {
      const r = await post<{ rows: Resolved[] }>('/api/redirects/resolve', { wiki: target.value, titles: list.slice(i, i + 100) });
      for (const x of r.rows) out.push({ ...x, pick: x.status === 'fix', action: 'skip', to: x.target, toState: '', state: 'idle', error: '' });
      loading.done = Math.min(list.length, i + 100);
    }
    rows.value = out;
    const fix = out.filter((r) => r.status === 'fix').length;
    const broken = out.filter((r) => r.status === 'broken').length;
    notice.value = t('{fix} double redirects and {broken} broken redirects found.', { fix, broken });
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

async function checkTarget(row: Row) {
  const to = row.to.trim();
  if (!to) return;
  row.toState = 'checking';
  try {
    const r = await get<{ title: string; exists: boolean; redirect: boolean }>(`/api/redirects/exists?wiki=${encodeURIComponent(target.value)}&title=${encodeURIComponent(to)}`);
    row.toState = !r.exists ? 'missing' : r.redirect ? 'redirect' : 'ok';
  } catch {
    row.toState = 'bad';
  }
}

function setAction(row: Row, a: Row['action']) {
  row.action = a;
  row.pick = a !== 'skip';
}

async function saveRow(row: Row): Promise<boolean> {
  row.state = 'saving';
  row.error = '';
  const tagging = s.mode === 'broken' && row.action === 'tag';
  try {
    const r = await post<{ title: string; revid: number | null; nochange: boolean }>('/api/redirects/save', {
      wiki: target.value, title: row.title, baseRevid: row.revid, note: s.note,
      ...(tagging ? { action: 'tag', tag: tag.value, where: s.where } : { action: 'retarget', to: row.to.trim(), kind: s.mode === 'broken' ? 'broken' : 'double' }),
    });
    row.state = 'saved';
    log.value.unshift({ ok: true, title: r.title, text: r.nochange ? t('No change') : tagging ? t('Tagged') : t('Now points to {to}', { to: row.to.trim() }), revid: r.nochange ? null : r.revid });
    return !r.nochange;
  } catch (e) {
    row.state = 'failed';
    row.error = errText(e);
    log.value.unshift({ ok: false, title: row.title, text: row.error, revid: null });
    return false;
  }
}

async function saveAll() {
  const queue = [...picked.value];
  if (!queue.length) return;
  if (!window.confirm(t('Save {n} pages on {wiki}?', { n: queue.length, wiki: target.value }))) return;
  await each(queue, () => s.delay, (r) => r.title, saveRow);
}

async function loadLinks() {
  error.value = '';
  report.value = null;
  if (!target.value) { error.value = t('Choose a wiki first.'); return; }
  if (!linkTitle.value.trim()) { error.value = t('Give a title.'); return; }
  loading.on = true;
  try {
    report.value = await get<LinkReport>(`/api/redirects/links?wiki=${encodeURIComponent(target.value)}&title=${encodeURIComponent(linkTitle.value.trim())}`);
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.on = false;
  }
}

function setAll(v: boolean) { for (const r of shown.value) if (r.state !== 'saved' && (s.mode === 'double' ? r.status === 'fix' : r.action !== 'skip')) r.pick = v; }
function copyReport() {
  if (!report.value) return;
  const lines = report.value.redirects.flatMap((g) => g.links.map((l) => `${l}\t${g.redirect}${g.fragment ? '#' + g.fragment : ''}`));
  navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
}
</script>

<template>
  <div class="wi-tool wi-redirects">
    <div class="card wi-tabs-card">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs" role="tablist">
          <li v-for="tab in TABS" :key="tab.value" class="nav-item">
            <button type="button" class="nav-link" :class="{ active: s.mode === tab.value }" role="tab" :aria-selected="s.mode === tab.value" :disabled="run.running" @click="s.mode = tab.value"><i :class="`ti ti-${tab.icon} me-1`"></i>{{ t(tab.label) }}</button>
          </li>
        </ul>
      </div>
    </div>

    <div v-if="!target" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>

    <div v-if="s.mode === 'links'" class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-route me-1"></i>{{ t('Links through redirects') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Page')" :help="t('Lists pages that link to this page through one of its redirects. Nothing is changed.')">
              <input v-model="linkTitle" class="form-control" @keydown.enter="loadLinks" />
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="loading.on || !target" @click="loadLinks"><i class="ti ti-search me-1"></i>{{ t('Report') }}</button>
            </div>
          </div>
        </div>
      </div>
      <div class="col-12 col-xl-8 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div class="card">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-list me-1"></i>{{ t('Result') }}</h3>
            <div v-if="report?.total" class="card-actions"><button type="button" class="btn btn-sm" @click="copyReport"><i class="ti ti-copy me-1"></i>{{ t('Copy') }}</button></div>
          </div>
          <div v-if="loading.on" class="card-body text-secondary">{{ t('Loading…') }}</div>
          <div v-else-if="!report" class="card-body text-secondary">{{ t('Give a page and make the report.') }}</div>
          <div v-else-if="!report.total" class="card-body text-secondary">{{ t('No page links to {title} through a redirect.', { title: report.title }) }}</div>
          <div v-else class="card-body">
            <p>{{ t('{n} links to {title} go through {r} redirects.', { n: report.total, title: report.title, r: report.redirects.length }) }}<template v-if="report.truncated"> {{ t('The list was cut short.') }}</template></p>
            <ZFold v-for="g in report.redirects" :key="g.redirect" :icon="'corner-down-right'">
              <template #title><a :href="wikiUrl(g.redirect)" target="_blank" rel="noopener" @click.stop>{{ g.redirect }}</a><span v-if="g.fragment" class="text-secondary"> → #{{ g.fragment }}</span></template>
              <template #description>{{ t('{n} pages', { n: g.links.length }) }}</template>
              <ul class="wi-bm-links">
                <li v-for="l in g.links" :key="l"><a :href="wikiUrl(l)" target="_blank" rel="noopener">{{ l }}</a></li>
              </ul>
            </ZFold>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-list-search me-1"></i>{{ t('Redirects to check') }}</h3></div>
          <div class="card-body">
            <div class="wi-two">
              <ZField :label="t('At most')">
                <select v-model.number="s.limit" class="form-select">
                  <option v-for="n in [100, 500, 1000, 2000, 5000]" :key="n" :value="n">{{ n }}</option>
                </select>
              </ZField>
              <ZField :label="t('Special page')">
                <button type="button" class="btn w-100" :disabled="loading.on || !target" @click="loadReport"><i class="ti ti-download me-1"></i>{{ s.mode === 'broken' ? 'BrokenRedirects' : 'DoubleRedirects' }}</button>
              </ZField>
            </div>
            <ZFold :title="t('Or another page list')" icon="list">
              <PageListPicker v-if="target" :wiki="target" @add="addTitles($event, false)" @replace="addTitles($event, true)" />
            </ZFold>
            <ZField :label="t('Redirect pages')" :help="t('{n} titles.', { n: listTitles.length })">
              <textarea v-model="listText" class="form-control wi-mono" rows="8"></textarea>
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="loading.on || run.running || !listTitles.length" @click="check"><i class="ti ti-list-check me-1"></i>{{ t('Check') }}</button>
            </div>
            <div v-if="loading.on && loading.total" class="progress wi-progress" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar" :style="{ width: Math.round(loading.done / loading.total * 100) + '%' }"></div></div>
          </div>
        </div>

        <div v-if="s.mode === 'broken'" class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-tag me-1"></i>{{ t('Deletion tag') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Template')" :help="t('The deletion template this wiki uses for broken redirects, with any parameters. Kept for this wiki.')">
              <input v-model="tag" class="form-control wi-mono" placeholder="{{…}}" />
            </ZField>
            <ZField :label="t('Place')">
              <select v-model="s.where" class="form-select">
                <option value="top">{{ t('Above the redirect') }}</option>
                <option value="bottom">{{ t('Below the redirect') }}</option>
              </select>
            </ZField>
            <p v-if="tagWiki" class="form-hint">{{ t('Adds') }} <code>{{ tagWiki }}</code></p>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-settings me-1"></i>{{ t('Saving') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Edit summary note')" :help="t('Added after the automatic summary.')">
              <input v-model="s.note" class="form-control" maxlength="200" />
            </ZField>
            <ZField :label="t('Delay between edits (seconds)')">
              <input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" />
            </ZField>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div v-if="notice" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ notice }}</span></div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review') }}</h3></div>
          <div v-if="!shown.length" class="card-body text-secondary">{{ rows.length ? (s.mode === 'broken' ? t('No broken redirects in this list.') : t('No double redirects in this list.')) : t('Load a list and check it.') }}</div>
          <template v-else>
            <div class="card-body wi-bm-bar">
              <span class="badge bg-blue-lt">{{ t('{n} rows', { n: shown.length }) }}</span>
              <span class="badge bg-yellow-lt">{{ t('{n} selected', { n: picked.length }) }}</span>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(true)">{{ t('Select all') }}</button>
              <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="run.running" @click="setAll(false)">{{ t('Select none') }}</button>
            </div>
            <div class="table-responsive wi-bm-scroll">
              <table class="table card-table table-vcenter">
                <thead>
                  <tr>
                    <th class="w-1"></th>
                    <th>{{ t('Redirect') }}</th>
                    <th>{{ t('Now points to') }}</th>
                    <th>{{ s.mode === 'broken' ? t('Action') : t('New target') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in shown" :key="r.title">
                    <td><input v-model="r.pick" class="form-check-input" type="checkbox" :disabled="run.running || r.state === 'saved' || (s.mode === 'double' ? r.status !== 'fix' : r.action === 'skip')" :aria-label="r.title" /></td>
                    <td class="wi-bm-t">
                      <a :href="wikiUrl(r.title)" target="_blank" rel="noopener">{{ r.title }}</a>
                      <div><span class="badge" :class="STATUS[r.status][0]">{{ t(STATUS[r.status][1]) }}</span>
                        <span v-if="r.state === 'saving'" class="badge bg-blue-lt ms-1">{{ t('Saving…') }}</span>
                        <span v-else-if="r.state === 'saved'" class="badge bg-green-lt ms-1">{{ t('Saved') }}</span></div>
                      <div v-if="r.error" class="text-danger small">{{ r.error }}</div>
                    </td>
                    <td class="wi-bm-t">
                      <del>{{ r.current }}</del>
                      <div v-if="r.chain.length > 1" class="wi-bm-chain"><template v-for="(c, i) in r.chain" :key="i"><i class="ti ti-arrow-right"></i> <a :href="wikiUrl(c)" target="_blank" rel="noopener">{{ c }}</a> </template></div>
                    </td>
                    <td class="wi-bm-t">
                      <input v-if="s.mode === 'double'" v-model="r.to" class="form-control form-control-sm" :disabled="r.status !== 'fix' || r.state === 'saved'" :aria-label="t('New target')" />
                      <template v-else>
                        <select class="form-select form-select-sm" :value="r.action" :disabled="r.state === 'saved'" @change="setAction(r, ($event.target as HTMLSelectElement).value as Row['action'])">
                          <option value="skip">{{ t('Leave') }}</option>
                          <option value="retarget">{{ t('Point to another page') }}</option>
                          <option value="tag" :disabled="!tag.trim()">{{ t('Tag for deletion') }}</option>
                        </select>
                        <div v-if="r.action === 'retarget'" class="wi-bm-to">
                          <input v-model="r.to" class="form-control form-control-sm" :placeholder="t('New target')" @change="checkTarget(r)" />
                          <span v-if="r.toState === 'ok'" class="badge bg-green-lt">{{ t('exists') }}</span>
                          <span v-else-if="r.toState === 'redirect'" class="badge bg-yellow-lt">{{ t('is a redirect') }}</span>
                          <span v-else-if="r.toState === 'missing'" class="badge bg-red-lt">{{ t('does not exist') }}</span>
                          <span v-else-if="r.toState === 'bad'" class="badge bg-red-lt">{{ t('Bad title') }}</span>
                        </div>
                        <div v-else-if="r.action === 'tag'" class="small"><ins>{{ tagWiki }}</ins></div>
                      </template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="card-body">
              <LoginCard v-if="!boot.user" :what="t('Log in to save the changes.')" />
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || run.running || !picked.length" @click="saveAll"><i class="ti ti-device-floppy me-1"></i>{{ t('Save {n} pages', { n: picked.length }) }}</button>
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
                <a :href="wikiUrl(x.title)" target="_blank" rel="noopener">{{ x.title }}</a> — {{ x.text }}
                <a v-if="x.revid" :href="diffLink(x.revid)" target="_blank" rel="noopener" class="ms-1">{{ t('diff') }}</a>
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
.wi-bm-t { overflow-wrap: anywhere; min-width: 8rem; vertical-align: top; }
.wi-bm-chain { font-size: .8125rem; color: var(--z-muted, #72777d); }
.wi-bm-to { display: flex; flex-wrap: wrap; gap: .25rem; align-items: center; margin-top: .25rem; }
.wi-bm-links { columns: 2 14rem; margin: 0; padding-left: 1.25rem; }
.wi-redirects del { background: #feeec8; text-decoration: none; }
.wi-redirects ins { background: #d8ecff; text-decoration: none; }
.wi-tabs-card { margin-bottom: 1rem; }
</style>
