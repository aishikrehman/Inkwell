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
import ZEmpty from '@/components/z/ZEmpty.vue';
import LoginCard from '@/components/LoginCard.vue';
import NewcomerItem, { type MentorEdit, type Newcomer } from '@/components/mentor/NewcomerItem.vue';

type Source = 'mentees' | 'log' | 'recent';
type Action = 'welcome' | 'topic' | 'reply';
type Kind = 'topic' | 'reply' | 'mention';
interface Question { kind: Kind; page: string; section: string; user: string; timestamp: string; revid: number; parentid: number; comment: string; newcomer: boolean }
interface Features { growth: boolean; thanks: boolean; echo: boolean; discussionTools: boolean }
interface Inbox { mentor: string; source: Source; menteeCount: number | null; features: Features; newcomers: Newcomer[]; questions: Question[]; notes: string[] }
interface Settings { source: Source; days: number; limit: number; edits: number; mentions: boolean; signature: boolean; onlyNewcomers: boolean }
interface WikiSettings { mentor: string; pages: string; welcome: string; welcomeHeading: string; topic: string; reply: string }

const KEY = 'wi-mentor:settings';
const wikiKey = (w: string) => `wi-mentor:wiki:${w}`;
const DEFAULTS: Settings = { source: 'mentees', days: 7, limit: 50, edits: 10, mentions: true, signature: true, onlyNewcomers: false };
const WIKI_DEFAULTS: WikiSettings = { mentor: '', pages: '', welcome: '', welcomeHeading: '', topic: '', reply: '' };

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
watch(target, (n) => { loadingWiki = true; loadWiki(n); inbox.value = null; composer.open = false; loadingWiki = false; });
watch(w, (v) => { if (!loadingWiki && target.value) writeStore(wikiKey(target.value), v); }, { deep: true });

usePrefill();
const inbox = ref<Inbox | null>(null);
const loading = ref(false);
const error = ref('');
const tab = ref<'people' | 'questions'>('people');
const busy = ref(false);
const thanked = reactive(new Set<number>());
const log = ref<{ id: number; ok: boolean; text: string; title: string; revid: number | null }[]>([]);
let logId = 1;

const NOTE: Record<string, string> = {
  noGrowth: 'This wiki has no mentorship feature; showing new accounts instead.',
  menteesUnavailable: 'The mentee list could not be read; showing new accounts instead.',
  noMentor: 'Give a mentor name or log in to see mentees; showing new accounts instead.',
  noMentees: 'This mentor has no mentees yet.',
  pageFailed: 'One of the watched pages could not be read.',
  mentionsFailed: 'Your mentions could not be read.',
};
const KIND: Record<Kind, { cls: string; icon: string; label: string }> = {
  topic: { cls: 'bg-blue-lt', icon: 'message-plus', label: 'New topic' },
  reply: { cls: 'bg-secondary-lt', icon: 'message-reply', label: 'Reply' },
  mention: { cls: 'bg-purple-lt', icon: 'at', label: 'Mention' },
};
const SOURCE_LABEL: Record<Source, string> = { mentees: 'My mentees', log: 'New accounts', recent: 'Recent editors' };

const num = (key: 'days' | 'limit' | 'edits', min: number, max: number) => computed({
  get: () => String(s[key]),
  set: (v: string) => { s[key] = Math.max(min, Math.min(max, Math.floor(Number(v) || 0))); },
});
const days = num('days', 1, 90);
const limit = num('limit', 1, 200);
const edits = num('edits', 1, 20);

const people = computed(() => inbox.value?.newcomers || []);
const questions = computed(() => (inbox.value?.questions || []).filter((q) => !s.onlyNewcomers || q.newcomer));
const counts = computed(() => ({
  people: people.value.length,
  reverted: people.value.filter((u) => u.reverted).length,
  noTalk: people.value.filter((u) => !u.talkExists).length,
  questions: questions.value.length,
}));
const canThank = computed(() => !!boot.user && !!inbox.value?.features.thanks);
const mentorName = computed(() => w.mentor.trim() || boot.user?.username || '');

async function load() {
  const wiki = targetWiki.value;
  if (!wiki) return;
  error.value = '';
  loading.value = true;
  composer.open = false;
  try {
    inbox.value = await post<Inbox>('/api/mentor/inbox', {
      wiki: wiki.dbname, mentor: mentorName.value, source: s.source, days: s.days, limit: s.limit, edits: s.edits, pages: lines(w.pages), mentions: s.mentions,
    });
    if (!people.value.length && questions.value.length) tab.value = 'questions';
  } catch (e) {
    error.value = errText(e);
  } finally {
    loading.value = false;
  }
}

const composer = reactive({
  open: false, action: 'welcome' as Action, user: '', page: '', heading: '', section: '', text: '', summary: '',
  html: null as string | null, title: '', err: '', checked: false,
});
const ACTION_TITLE: Record<Action, string> = { welcome: 'Welcome {name}', topic: 'Message {name}', reply: 'Reply to {name}' };
const ACTION_ICON: Record<Action, string> = { welcome: 'hand-stop', topic: 'message-plus', reply: 'message-reply' };

function openComposer(action: Action, user: string, o: { page?: string; section?: string } = {}) {
  Object.assign(composer, {
    open: true, action, user, page: o.page || '', section: o.section || '', html: null, title: '', err: '', checked: false, summary: '',
    heading: action === 'welcome' ? w.welcomeHeading : action === 'topic' ? '' : o.section || '',
    text: action === 'welcome' ? w.welcome : action === 'topic' ? w.topic : w.reply,
  });
}
const onWelcome = (u: Newcomer) => openComposer('welcome', u.name);
const onMessage = (u: Newcomer) => openComposer('topic', u.name);
const onReply = (q: Question) => openComposer('reply', q.user, { page: q.page, section: q.section });
watch(() => [composer.text, composer.heading, composer.action, s.signature], () => { composer.checked = false; composer.html = null; });

const draftBody = () => ({
  wiki: targetWiki.value?.dbname, action: composer.action, user: composer.user, page: composer.page || undefined, heading: composer.heading,
  section: composer.section, template: composer.text, signature: s.signature, summary: composer.summary.trim(),
});
const canPreview = computed(() => !!composer.text.trim() && (composer.action !== 'topic' || !!composer.heading.trim()));

async function previewDraft() {
  if (!canPreview.value) return;
  composer.err = '';
  composer.html = null;
  composer.checked = false;
  busy.value = true;
  try {
    const r = await post<{ title: string; html: string }>('/api/mentor/preview', draftBody());
    composer.title = r.title;
    composer.html = r.html;
    composer.checked = true;
  } catch (e) {
    composer.err = errText(e);
  } finally {
    busy.value = false;
  }
}
function saveTemplate() {
  if (composer.action === 'welcome') { w.welcome = composer.text; w.welcomeHeading = composer.heading; }
  else if (composer.action === 'topic') w.topic = composer.text;
  else w.reply = composer.text;
}

const confirm = reactive({ open: false, kind: 'save' as 'save' | 'thank', text: '', edit: null as MentorEdit | null, user: '' });
function askSave() {
  if (!composer.checked) return;
  Object.assign(confirm, { open: true, kind: 'save', text: t('This posts the message on {title}.', { title: composer.title }), edit: null, user: composer.user });
}
function askThank(u: Newcomer, e: MentorEdit) {
  Object.assign(confirm, { open: true, kind: 'thank', text: t('Send {name} a public thank-you for the edit to {title}?', { name: u.name, title: e.title }), edit: e, user: u.name });
}
function note(ok: boolean, text: string, title: string, revid: number | null = null) {
  log.value.unshift({ id: logId++, ok, text, title, revid });
  if (log.value.length > 200) log.value.length = 200;
}

async function confirmed() {
  confirm.open = false;
  const wiki = targetWiki.value;
  if (!wiki) return;
  busy.value = true;
  try {
    if (confirm.kind === 'thank' && confirm.edit) {
      const e = confirm.edit;
      await post('/api/mentor/thank', { wiki: wiki.dbname, revid: e.revid });
      thanked.add(e.revid);
      note(true, t('Thanked {name}', { name: confirm.user }), e.title, e.revid);
    } else {
      const r = await post<{ title: string; revid: number | null; nochange: boolean; skipped?: boolean }>('/api/mentor/save', draftBody());
      saveTemplate();
      note(true, r.skipped ? t('Skipped') : r.nochange ? t('No change needed') : t('Posted'), r.title, r.revid);
      const u = people.value.find((x) => x.name === composer.user);
      if (u && composer.action === 'welcome') u.talkExists = true;
      composer.open = false;
    }
  } catch (e) {
    const msg = errText(e);
    if (confirm.kind === 'save') composer.err = msg;
    note(false, msg, confirm.edit?.title || composer.title);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wi-tool wi-mentor">
    <div class="row g-3">
      <div class="col-12 col-xl-4 wi-col">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-inbox me-1"></i>{{ t('Inbox') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Whom to show')">
              <select v-model="s.source" class="form-select">
                <option value="mentees">{{ t('My mentees') }}</option>
                <option value="log">{{ t('New accounts') }}</option>
                <option value="recent">{{ t('Recent editors') }}</option>
              </select>
            </ZField>
            <ZField :label="t('Mentor')" :help="t('Empty means you. Kept for this wiki.')">
              <input v-model="w.mentor" class="form-control" maxlength="255" :placeholder="boot.user?.username || ''" />
            </ZField>
            <div class="wi-two">
              <ZField :label="t('Last days')"><input v-model="days" type="number" min="1" max="90" class="form-control" /></ZField>
              <ZField :label="t('How many people')"><input v-model="limit" type="number" min="1" max="200" class="form-control" /></ZField>
            </div>
            <ZField :label="t('Edits per person')"><input v-model="edits" type="number" min="1" max="20" class="form-control" /></ZField>
            <ZField :label="t('Help pages to watch')" :help="t('One title per line, e.g. the help desk. The mentor\'s talk page is always watched. Kept for this wiki.')">
              <textarea v-model="w.pages" class="form-control" rows="2" spellcheck="false"></textarea>
            </ZField>
            <label class="form-check"><input v-model="s.mentions" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Include my mentions') }}</span></label>
            <div class="wi-actions">
              <button type="button" class="btn btn-primary" :disabled="loading || !targetWiki" @click="load"><i class="ti ti-refresh me-1"></i>{{ inbox ? t('Refresh') : t('Load inbox') }}</button>
            </div>
            <div v-if="loading" class="progress wi-progress progress-sm" role="progressbar" :aria-label="t('Progress')"><div class="progress-bar progress-bar-indeterminate"></div></div>
            <p v-if="error" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ error }}</span></p>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-template me-1"></i>{{ t('Message templates') }}</h3></div>
          <div class="card-body">
            <ZField :label="t('Welcome')" :help="t('Wikitext. $username is replaced by the name. Kept for this wiki.')">
              <textarea v-model="w.welcome" class="form-control wi-wikitext" rows="3" spellcheck="false" placeholder="{{subst:Welcome|$username}}"></textarea>
            </ZField>
            <ZField :label="t('Welcome heading (optional)')"><input v-model="w.welcomeHeading" class="form-control" maxlength="200" /></ZField>
            <ZField :label="t('Message')"><textarea v-model="w.topic" class="form-control wi-wikitext" rows="3" spellcheck="false"></textarea></ZField>
            <ZField :label="t('Reply')"><textarea v-model="w.reply" class="form-control wi-wikitext" rows="2" spellcheck="false"></textarea></ZField>
            <label class="form-check"><input v-model="s.signature" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Add my signature (~~~~) if the message has none') }}</span></label>
          </div>
        </div>
      </div>

      <div class="col-12 col-xl-8 wi-col">
        <p v-if="!targetWiki" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t('Choose a target wiki to start.') }}</span></p>

        <div v-if="composer.open && targetWiki" class="card wi-mt-compose">
          <div class="card-header">
            <h3 class="card-title wi-grow"><i :class="['ti', 'ti-' + ACTION_ICON[composer.action], 'me-1']"></i>{{ t(ACTION_TITLE[composer.action], { name: composer.user }) }}</h3>
            <button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" :aria-label="t('Close')" @click="composer.open = false"><i class="ti ti-x"></i></button>
          </div>
          <div class="card-body">
            <LoginCard v-if="!boot.user" :what="t('Log in to save changes.')" />
            <p v-if="composer.action === 'reply'" class="wi-hint"><i class="ti ti-corner-down-right me-1"></i>{{ composer.page }} · {{ composer.section }}</p>
            <ZField v-if="composer.action !== 'reply'" :label="composer.action === 'topic' ? t('Heading') : t('Heading (optional)')">
              <input v-model="composer.heading" class="form-control" maxlength="200" />
            </ZField>
            <ZField :label="t('Text')"><textarea v-model="composer.text" class="form-control wi-wikitext" rows="5" spellcheck="false"></textarea></ZField>
            <ZFold :title="t('Edit summary')" icon="pencil">
              <input v-model="composer.summary" class="form-control" maxlength="400" :placeholder="t('Automatic')" />
            </ZFold>
            <div class="wi-actions">
              <button type="button" class="btn" :class="{ 'btn-primary': !composer.checked }" :disabled="busy || !canPreview" @click="previewDraft"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button>
              <button type="button" class="btn" :class="{ 'btn-primary': composer.checked }" :disabled="busy || !composer.checked || !boot.user" @click="askSave"><i class="ti ti-send me-1"></i>{{ t('Post') }}</button>
            </div>
            <p v-if="composer.err" class="wi-msg is-error"><i class="ti ti-alert-circle"></i><span>{{ composer.err }}</span></p>
            <template v-if="composer.html !== null">
              <p class="wi-hint"><i class="ti ti-file-text me-1"></i>{{ composer.title }}</p>
              <div class="wi-preview" v-html="composer.html"></div>
            </template>
          </div>
        </div>

        <template v-if="inbox && targetWiki">
          <p v-for="n in inbox.notes" :key="n" class="wi-msg is-notice"><i class="ti ti-info-circle"></i><span>{{ t(NOTE[n] || n) }}</span></p>

          <div class="wi-mt-stats">
            <div class="wi-mt-stat wm-tint" data-wm="blue"><i class="ti ti-users"></i><b>{{ counts.people }}</b><span>{{ t(SOURCE_LABEL[inbox.source]) }}</span></div>
            <div class="wi-mt-stat wm-tint" data-wm="red"><i class="ti ti-arrow-back-up"></i><b>{{ counts.reverted }}</b><span>{{ t('With reverts') }}</span></div>
            <div class="wi-mt-stat wm-tint" data-wm="red"><i class="ti ti-message-off"></i><b>{{ counts.noTalk }}</b><span>{{ t('No talk page') }}</span></div>
            <div class="wi-mt-stat wm-tint" data-wm="green"><i class="ti ti-help-circle"></i><b>{{ counts.questions }}</b><span>{{ t('Questions') }}</span></div>
          </div>

          <div class="card">
            <div class="card-header">
              <ul class="nav nav-tabs card-header-tabs" role="tablist">
                <li class="nav-item"><button type="button" class="nav-link" :class="{ active: tab === 'people' }" role="tab" :aria-selected="tab === 'people'" @click="tab = 'people'"><i class="ti ti-users me-1"></i>{{ t('Newcomers') }} ({{ counts.people }})</button></li>
                <li class="nav-item"><button type="button" class="nav-link" :class="{ active: tab === 'questions' }" role="tab" :aria-selected="tab === 'questions'" @click="tab = 'questions'"><i class="ti ti-help-circle me-1"></i>{{ t('Questions') }} ({{ counts.questions }})</button></li>
              </ul>
            </div>
            <template v-if="tab === 'people'">
              <ZEmpty v-if="!people.length" icon="users" :title="t('Nobody here yet')" />
              <ul v-else class="list-group list-group-flush wi-mt-list">
                <NewcomerItem v-for="u in people" :key="u.name" :user="u" :wiki="targetWiki" :can-thank="canThank" :thanked="thanked" :busy="busy" @welcome="onWelcome" @message="onMessage" @thank="askThank" />
              </ul>
            </template>
            <template v-else>
              <div class="card-body wi-mt-bar">
                <label class="form-check m-0"><input v-model="s.onlyNewcomers" class="form-check-input" type="checkbox" /><span class="form-check-label">{{ t('Only from newcomers in the list') }}</span></label>
              </div>
              <ZEmpty v-if="!questions.length" icon="mood-smile" :title="t('No questions')" />
              <ul v-else class="list-group list-group-flush wi-mt-list">
                <li v-for="q in questions" :key="q.kind + q.revid + q.page + q.timestamp" class="list-group-item wi-mt-q">
                  <span class="badge" :class="KIND[q.kind].cls"><i :class="['ti', 'ti-' + KIND[q.kind].icon, 'me-1']"></i>{{ t(KIND[q.kind].label) }}</span>
                  <div class="wi-grow">
                    <a :href="pageUrl(targetWiki, q.section ? `${q.page}#${q.section}` : q.page)" target="_blank" rel="noopener" class="wi-mt-qtitle">{{ q.section || q.page }}</a>
                    <small class="wi-hint d-block">
                      {{ q.user }}<span v-if="q.newcomer" class="badge bg-green-lt ms-1">{{ t('Newcomer') }}</span>
                      · {{ q.section ? q.page + ' · ' : '' }}{{ formatDate(q.timestamp) }}
                    </small>
                  </div>
                  <a v-if="q.revid" :href="diffUrl(targetWiki, q.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
                  <button v-if="q.section" type="button" class="btn btn-sm" :disabled="busy" @click="onReply(q)"><i class="ti ti-message-reply me-1"></i>{{ t('Reply') }}</button>
                </li>
              </ul>
            </template>
          </div>
        </template>
        <ZEmpty v-else-if="targetWiki && !loading" icon="inbox" :title="t('Load the inbox to see newcomers and their questions.')" />

        <div v-if="log.length" class="card">
          <div class="card-header"><h3 class="card-title wi-grow"><i class="ti ti-list-details me-1"></i>{{ t('Log') }}</h3><button type="button" class="btn btn-sm" @click="log = []">{{ t('Clear') }}</button></div>
          <ul class="list-group list-group-flush wi-mt-log">
            <li v-for="e in log" :key="e.id" class="list-group-item">
              <i :class="['ti', e.ok ? 'ti-check text-green' : 'ti-alert-circle text-red']"></i>
              <a v-if="targetWiki && e.title" :href="pageUrl(targetWiki, e.title)" target="_blank" rel="noopener" class="wi-mt-qtitle">{{ e.title }}</a>
              <span class="wi-hint wi-grow">{{ e.text }}</span>
              <a v-if="targetWiki && e.revid" :href="diffUrl(targetWiki, e.revid)" target="_blank" rel="noopener" class="btn btn-sm">{{ t('diff') }}</a>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <ZModal :open="confirm.open" :title="confirm.kind === 'thank' ? t('Send thanks?') : t('Post this message?')" :primary="t('Continue')" :icon="confirm.kind === 'thank' ? 'heart' : 'send'" @primary="confirmed" @default="confirm.open = false" @update:open="(v: boolean) => { if (!v) confirm.open = false; }">
      <p class="m-0">{{ confirm.text }}</p>
    </ZModal>
  </div>
</template>

<style scoped>
.wi-mt-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: .75rem; margin-bottom: 1rem; }
.wi-mt-stat { display: grid; grid-template-columns: auto 1fr; column-gap: .5rem; align-items: center; padding: .75rem 1rem; border-radius: .75rem; }
.wi-mt-stat i { grid-row: span 2; font-size: 1.4rem; }
.wi-mt-stat b { font-size: 1.25rem; line-height: 1.2; }
.wi-mt-stat span { font-size: .85rem; }
.wi-mt-list { max-height: 70vh; overflow-y: auto; }
.wi-mt-bar { padding-top: .5rem; padding-bottom: .5rem; }
.wi-mt-q { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
.wi-mt-q .btn { min-height: 40px; }
.wi-mt-qtitle { overflow-wrap: anywhere; font-weight: 500; }
.wi-mt-log { max-height: 320px; overflow-y: auto; }
.wi-mt-log .list-group-item { display: flex; align-items: center; gap: .5rem; min-width: 0; padding: .4rem .75rem; }
.wi-grow { flex: 1 1 12rem; min-width: 0; overflow-wrap: anywhere; }
.nav-tabs .nav-link { min-height: 40px; }
</style>
