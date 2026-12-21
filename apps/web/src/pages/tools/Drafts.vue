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
import { useRights, useRunner } from '@/components/batchmove/runner';

type Status = 'ok' | 'missing' | 'notarticle' | 'redirect' | 'draftexists' | 'invalid';
interface Space { id: number; name: string; talk: number }
interface Check { title: string; draft: string; status: Status; creator: string | null; created: string | null; protection: string[] }
interface Row extends Check { pick: boolean; state: 'idle' | 'moving' | 'done' | 'failed'; error: string }
interface MoveAnswer { from: string; to: string; talkTo: string | null; redirect: boolean; templateRevid: number | null; notified: { title: string; revid: number | null; user: string } | null; errors: string[] }
interface LogLine { ok: boolean; title: string; text: string; link?: string; revid?: number | null }
interface Settings { redirect: boolean; watch: boolean; reason: string; delay: number; useTemplate: boolean; notify: boolean }
interface WikiTexts { template: string; heading: string; message: string }

const KEY = 'wi-settings:drafts';
const defaults: Settings = { redirect: false, watch: false, reason: '', delay: 5, useTemplate: false, notify: true };
const s = reactive<Settings>({ ...defaults, ...readStore<Partial<Settings>>(KEY, {}) });
watch(s, (v) => writeStore(KEY, v), { deep: true });

const STATUS: Record<Status, [string, string]> = {
  ok: ['bg-green-lt', 'Ready'],
  missing: ['bg-red-lt', 'Does not exist'],
  notarticle: ['bg-red-lt', 'Not an article'],
  redirect: ['bg-red-lt', 'Is a redirect'],
  draftexists: ['bg-red-lt', 'The draft already exists'],
  invalid: ['bg-red-lt', 'Bad title'],
};

const blankTexts: WikiTexts = { template: '', heading: '', message: '' };
const textsKey = () => `wi-drafts-texts:${target.value}`;
const texts = reactive<WikiTexts>({ ...blankTexts, ...readStore<Partial<WikiTexts>>(textsKey(), {}) });
watch(texts, (v) => { if (target.value) writeStore(textsKey(), v); }, { deep: true });

const space = ref<Space | null>(null);
const spaceState = ref<'loading' | 'ready' | 'none' | 'error'>('loading');
const oneTitle = ref('');
const listText = ref(usePrefill().title);
const rows = ref<Row[]>([]);
const error = ref('');
const checking = ref(false);
const log = ref<LogLine[]>([]);
const { rights, error: rightsError } = useRights('/api/drafts/rights', target);
const { run, progress, pause, resume, stop, each } = useRunner();

const listTitles = computed(() => [...new Set(listText.value.split('\n').map((x) => x.replace(/_/g, ' ').trim()).filter(Boolean))]);
const canSuppress = computed(() => !!rights.value?.canSuppress);
const picked = computed(() => rows.value.filter((r) => r.pick && r.status === 'ok' && r.state !== 'done'));
const sample = computed(() => picked.value[0] || rows.value.find((r) => r.status === 'ok') || null);
const fill = (x: string, r: { title: string; draft: string }) => x.replace(/\$1/g, r.title).replace(/\$2/g, r.draft);
const templateWiki = computed(() => { const x = texts.template.trim(); return !x ? '' : /^\{\{[\s\S]*\}\}$/.test(x) ? x : `{{${x}}}`; });
const notifyReady = computed(() => !s.notify || !!texts.message.trim());
const wikiUrl = (title: string) => (targetWiki.value ? pageUrl(targetWiki.value, title) : '#');
const diffLink = (revid: number) => (targetWiki.value ? diffUrl(targetWiki.value, revid) : '#');
const userTalk = (user: string) => wikiUrl(`User talk:${user}`);

async function loadSpace() {
  space.value = null;
  rows.value = [];
  Object.assign(texts, blankTexts, readStore<Partial<WikiTexts>>(textsKey(), {}));
  if (!target.value) { spaceState.value = 'none'; return; }
  spaceState.value = 'loading';
  try {
    space.value = (await get<{ space: Space | null }>(`/api/drafts/space?wiki=${encodeURIComponent(target.value)}`)).space;
    spaceState.value = space.value ? 'ready' : 'none';
  } catch (e) {
    spaceState.value = 'error';
    error.value = errText(e);
  }
}
watch(target, loadSpace, { immediate: true });

function addTitles(list: string[], replace: boolean) {
  listText.value = [...new Set([...(replace ? [] : listTitles.value), ...list])].join('\n');
}
function addOne() {
  const x = oneTitle.value.trim();
  if (x) addTitles([x], false);
  oneTitle.value = '';
}

async function check() {
  error.value = '';
  const list = listTitles.value.slice(0, 500);
  if (!list.length) { error.value = t('Give at least one title.'); return; }
  checking.value = true;
  try {
    const r = await post<{ rows: Check[] }>('/api/drafts/check', { wiki: target.value, titles: list });
    rows.value = r.rows.map((x) => ({ ...x, pick: x.status === 'ok', state: 'idle', error: '' }));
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
    const r = await post<MoveAnswer>('/api/drafts/move', {
      wiki: target.value, title: row.title, reason: s.reason, watch: s.watch,
      noredirect: canSuppress.value && !s.redirect,
      template: s.useTemplate ? texts.template : '',
      notify: s.notify && row.creator ? { heading: texts.heading, text: texts.message } : null,
    });
    row.state = 'done';
    log.value.unshift({ ok: true, title: r.to, text: t('Moved from {from}', { from: r.from }) + (r.redirect ? `, ${t('redirect left')}` : '') });
    if (r.templateRevid) log.value.unshift({ ok: true, title: r.to, text: t('Template added'), revid: r.templateRevid });
    if (r.notified) log.value.unshift({ ok: true, title: r.notified.title, text: t('Message left for {user}', { user: r.notified.user }), revid: r.notified.revid });
    for (const e of r.errors) log.value.unshift({ ok: false, title: r.to, text: e });
    return true;
  } catch (e) {
    row.state = 'failed';
    row.error = errText(e);
    log.value.unshift({ ok: false, title: row.title, text: row.error });
    return false;
  }
}

async function start() {
  const queue = [...picked.value];
  if (!queue.length || !notifyReady.value) return;
  if (!window.confirm(t('Move {n} articles to draft space on {wiki}?', { n: queue.length, wiki: target.value }))) return;
  await each(queue, () => s.delay, (r) => r.title, moveRow);
}
</script>

<template>
  <div class="wi-tool wi-drafts">
    <div v-if="!target" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a wiki first.') }}</span></div>
    <div v-else-if="spaceState === 'none'" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ t('{wiki} has no Draft namespace, so this tool is not available there.', { wiki: target }) }}</span></div>

    <div v-if="spaceState === 'ready'" class="row g-3">
      <div class="col-12 col-xl-5 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-file-text me-1"></i>{{ t('Articles') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Article')">
              <div class="wi-row">
                <input v-model="oneTitle" class="form-control" @keydown.enter="addOne" />
                <button type="button" class="btn" :disabled="!oneTitle.trim()" @click="addOne"><i class="ti ti-plus me-1"></i>{{ t('Add') }}</button>
              </div>
            </ZField>
            <ZFold :title="t('Or a page list')" icon="list">
              <PageListPicker :wiki="target" @add="addTitles($event, false)" @replace="addTitles($event, true)" />
            </ZFold>
            <ZField :label="t('Pages')" :help="t('{n} titles. They move to {ns}:.', { n: listTitles.length, ns: space?.name || '' })">
              <textarea v-model="listText" class="form-control wi-mono" rows="6"></textarea>
            </ZField>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-settings me-1"></i>{{ t('Move options') }}</h3></div>
          <div class="card-body">
            <label class="form-check">
              <input class="form-check-input" type="checkbox" :checked="!canSuppress || s.redirect" :disabled="!canSuppress" @change="s.redirect = ($event.target as HTMLInputElement).checked" />
              <span class="form-check-label">{{ t('Leave a redirect behind') }}</span>
            </label>
            <p v-if="!canSuppress" class="form-hint">{{ boot.user ? t('You do not have the right to move without a redirect on this wiki, so a redirect is left.') : t('Log in to see your rights on this wiki.') }}</p>
            <div v-if="rightsError" class="wi-msg is-warning"><i class="ti ti-alert-triangle"></i><span>{{ rightsError }}</span></div>
            <label class="form-check"><input v-model="s.watch" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Watch the pages') }}</span></label>
            <ZField :label="t('Reason')" :help="t('Shown in the move log. Empty uses an automatic reason.')">
              <input v-model="s.reason" class="form-control" maxlength="400" />
            </ZField>
            <label class="form-check"><input v-model="s.useTemplate" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Add a template to the draft') }}</span></label>
            <ZField v-if="s.useTemplate" :label="t('Template')" :help="t('Put at the top of the draft. Kept for this wiki.')">
              <input v-model="texts.template" class="form-control wi-mono" placeholder="{{…}}" />
            </ZField>
            <label class="form-check"><input v-model="s.notify" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Leave a message for the creator') }}</span></label>
            <template v-if="s.notify">
              <ZField :label="t('Heading')">
                <input v-model="texts.heading" class="form-control" maxlength="255" />
              </ZField>
              <ZField :label="t('Message')" :help="t('$1 is the article title, $2 the draft title. {{subst:…}} works. Add ~~~~ to sign. Kept for this wiki.')" :error="!texts.message.trim() ? t('Give the message for the creator.') : ''">
                <textarea v-model="texts.message" class="form-control wi-mono" rows="5"></textarea>
              </ZField>
            </template>
            <ZField :label="t('Delay between pages (seconds)')">
              <input v-model.number="s.delay" class="form-control" type="number" min="0" max="120" />
            </ZField>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="checking || run.running || !listTitles.length" @click="check"><i class="ti ti-list-check me-1"></i>{{ t('Check') }}</button>
            </div>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-7 wi-col">
        <div v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></div>
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-checklist me-1"></i>{{ t('Review') }}</h3></div>
          <div v-if="!rows.length" class="card-body text-secondary">{{ checking ? t('Checking…') : t('Add articles and check them.') }}</div>
          <template v-else>
            <div class="table-responsive wi-bm-scroll">
              <table class="table card-table table-vcenter">
                <thead><tr><th class="w-1"></th><th>{{ t('Article') }}</th><th>{{ t('Draft') }}</th><th>{{ t('Creator') }}</th></tr></thead>
                <tbody>
                  <tr v-for="r in rows" :key="r.title">
                    <td><input v-model="r.pick" class="form-check-input" type="checkbox" :disabled="r.status !== 'ok' || r.state === 'done' || run.running" :aria-label="r.title" /></td>
                    <td class="wi-bm-t">
                      <a :href="wikiUrl(r.title)" target="_blank" rel="noopener">{{ r.title }}</a>
                      <div>
                        <span class="badge" :class="STATUS[r.status][0]">{{ t(STATUS[r.status][1]) }}</span>
                        <span v-for="p in r.protection" :key="p" class="badge bg-yellow-lt ms-1"><i class="ti ti-lock"></i> {{ p }}</span>
                        <span v-if="r.state === 'moving'" class="badge bg-blue-lt ms-1">{{ t('Moving…') }}</span>
                        <span v-else-if="r.state === 'done'" class="badge bg-green-lt ms-1">{{ t('Moved') }}</span>
                      </div>
                      <div v-if="r.error" class="text-danger small">{{ r.error }}</div>
                    </td>
                    <td class="wi-bm-t"><a :href="wikiUrl(r.draft)" target="_blank" rel="noopener">{{ r.draft }}</a></td>
                    <td class="wi-bm-t">
                      <a v-if="r.creator" :href="userTalk(r.creator)" target="_blank" rel="noopener">{{ r.creator }}</a>
                      <span v-else-if="r.status === 'ok'" class="text-secondary">{{ t('Unknown, no message') }}</span>
                      <div v-if="r.created" class="small text-secondary">{{ new Date(r.created).toLocaleDateString() }}</div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="sample && (s.notify || (s.useTemplate && templateWiki))" class="card-body wi-dr-preview">
              <h4 class="wi-dr-h">{{ t('Example for {title}', { title: sample.title }) }}</h4>
              <p v-if="s.useTemplate && templateWiki" class="mb-2">{{ t('Top of the draft:') }} <ins>{{ templateWiki }}</ins></p>
              <template v-if="s.notify && sample.creator">
                <p class="mb-1">{{ t('New section on {page}:', { page: `User talk:${sample.creator}` }) }}</p>
                <pre class="wi-wikitext"><template v-if="texts.heading">== {{ fill(texts.heading, sample) }} ==&#10;</template>{{ fill(texts.message, sample) }}</pre>
              </template>
            </div>
            <div class="card-body">
              <LoginCard v-if="!boot.user" :what="t('Log in to move pages.')" />
              <div class="wi-actions">
                <button type="button" class="btn btn-primary" :disabled="!boot.user || run.running || !picked.length || !notifyReady" @click="start"><i class="ti ti-file-arrow-right me-1"></i>{{ t('Move {n} to draft', { n: picked.length }) }}</button>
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
.wi-bm-scroll { max-height: 60vh; overflow: auto; }
.wi-bm-t { overflow-wrap: anywhere; min-width: 7rem; vertical-align: top; }
.wi-dr-preview { border-top: 1px solid var(--z-border, #eaecf0); }
.wi-dr-h { font-size: .875rem; font-weight: 600; margin-bottom: .5rem; }
.wi-drafts ins { background: #d8ecff; text-decoration: none; }
.wi-drafts pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
</style>
